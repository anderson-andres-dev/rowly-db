//! El filtro y el orden de la cuadricula, escritos en la sentencia que la
//! produjo: el texto que ve el usuario en su editor. Lo que se ejecuta lo arma
//! `pagination`; aqui solo se cambia el texto, sin tocar el resto (formato,
//! comentarios, `;`).
//!
//! Solo en un `SELECT` de una tabla, sin agrupar ni limitar: ahi un `WHERE`
//! dice lo mismo que filtrar sus filas. En lo demas, `None`: la cuadricula se
//! filtra y el texto queda como esta.

use crate::Dialect;
use crate::editing::{EditableQuery, analyze_editable_query};
use crate::execution_guard::GuardOptions;
use crate::pagination::{
    ColumnFilter, SortKey, filter_operand, guarded, parse, parse_pageable_query,
};
use crate::proposed_sql::offsets;
use serde::Deserialize;
use sqlparser::ast::{BinaryOperator, Expr, Query, SelectItem, SetExpr, Statement};
use sqlparser::keywords::Keyword;
use sqlparser::tokenizer::{Token, Tokenizer};

/// Una columna del resultado y como la escribe la interfaz: con comillas solo
/// si le hacen falta en la version conectada.
#[derive(Debug, Clone, Deserialize)]
pub struct OutputColumn {
    pub name: String,
    pub written: String,
}

/// `sql` con las condiciones de `filters` sumadas a su `WHERE` y con `sort`
/// como su `ORDER BY`. `columns` son las del resultado, en orden.
/// `None` si no hay nada que escribir o no se puede decir lo mismo.
pub fn rewrite_select(
    sql: &str,
    dialect: Dialect,
    options: GuardOptions,
    filters: &[ColumnFilter],
    sort: &[SortKey],
    columns: &[OutputColumn],
) -> Option<String> {
    let filters: Vec<&ColumnFilter> = filters.iter().filter(|filter| filter.is_active()).collect();
    if filters.is_empty() && sort.is_empty() {
        return None;
    }
    let query = parse_pageable_query(sql, dialect, options)?;
    if query.limit_clause.is_some() {
        return None;
    }
    let source = analyze_editable_query(sql, dialect).ok()?;
    let SetExpr::Select(select) = query.body.as_ref() else {
        return None;
    };
    // Una funcion puede ser de agregado o de ventana: con menos filas daria
    // otro valor.
    if !filters.is_empty() && !select.projection.iter().all(is_row_wise) {
        return None;
    }

    let tokens = Tokenizer::new(&*dialect.as_sqlparser_dialect(), sql)
        .tokenize_with_location()
        .ok()?;
    let at = offsets(sql);
    let mut depth = 0usize;
    let mut end = 0;
    let mut selection_from = None;
    let mut where_end = None;
    let mut order_from = None;
    let mut bare = Vec::new();
    for token in &tokens {
        match &token.token {
            Token::Whitespace(_) | Token::SemiColon | Token::EOF => continue,
            Token::LParen => depth += 1,
            Token::RParen => depth = depth.saturating_sub(1),
            Token::Word(word) if word.quote_style.is_none() => {
                bare.push(word.value.as_str());
                match word.keyword {
                    Keyword::WHERE if depth == 0 => selection_from = Some(at(token.span.end)),
                    Keyword::ORDER if depth == 0 => {
                        where_end = Some(end);
                        order_from = Some(at(token.span.start));
                    }
                    _ => {}
                }
            }
            _ => {}
        }
        end = at(token.span.end);
    }
    let where_end = where_end.unwrap_or(end);
    if select.selection.is_some() != selection_from.is_some()
        || query.order_by.is_some() != order_from.is_some()
    {
        return None;
    }

    let names = Names {
        source: &source,
        columns,
        bare: &bare,
        dialect,
    };
    let backslash_escapes = dialect.backslash_escapes() && !options.no_backslash_escapes;
    let conditions = filters
        .iter()
        .map(|filter| {
            condition(
                filter,
                &names.column(&filter.name)?,
                dialect,
                backslash_escapes,
            )
        })
        .collect::<Option<Vec<_>>>()?;
    let order = sort
        .iter()
        .map(|key| {
            let name = names.output(&columns.get(key.column)?.name)?;
            Some(if key.descending {
                format!("{name} DESC")
            } else {
                name
            })
        })
        .collect::<Option<Vec<_>>>()?
        .join(", ");

    let mut text = String::with_capacity(sql.len() + 64);
    if conditions.is_empty() {
        text.push_str(&sql[..where_end]);
    } else {
        match (selection_from, &select.selection) {
            (Some(from), Some(selection)) if loose(selection) => {
                let start = from + sql[from..].len() - sql[from..].trim_start().len();
                text.push_str(&sql[..start]);
                text.push('(');
                text.push_str(&sql[start..where_end]);
                text.push_str(")\n  AND ");
            }
            (Some(_), _) => {
                text.push_str(&sql[..where_end]);
                text.push_str("\n  AND ");
            }
            (None, _) => {
                text.push_str(&sql[..where_end]);
                text.push_str("\nWHERE ");
            }
        }
        text.push_str(&conditions.join("\n  AND "));
    }
    if order.is_empty() {
        text.push_str(&sql[where_end..]);
    } else {
        text.push_str("\nORDER BY ");
        text.push_str(&order);
        text.push_str(&sql[end..]);
    }

    let text = guarded(text, dialect, options)?;
    says_the_same(&query, &text, dialect, conditions.len(), !order.is_empty()).then_some(text)
}

/// Lo escrito se lee de vuelta como la misma consulta, con tantas condiciones
/// mas y, si se ordeno, otro orden. Nada mas cambio.
fn says_the_same(query: &Query, text: &str, dialect: Dialect, added: usize, ordered: bool) -> bool {
    let Some(mut statements) = parse(text, dialect) else {
        return false;
    };
    let (Some(Statement::Query(mut now)), true) = (statements.pop(), statements.is_empty()) else {
        return false;
    };
    if ordered {
        now.order_by.clone_from(&query.order_by);
    }
    let (SetExpr::Select(before), SetExpr::Select(after)) =
        (query.body.as_ref(), now.body.as_mut())
    else {
        return false;
    };
    let own = usize::from(before.selection.is_some());
    for _ in 0..(added + own).saturating_sub(1).min(added) {
        let Some(Expr::BinaryOp {
            left,
            op: BinaryOperator::And,
            ..
        }) = after.selection.take()
        else {
            return false;
        };
        after.selection = Some(*left);
    }
    if own == 0 {
        after.selection = None;
    } else if let (Some(Expr::Nested(inner)), Some(selection)) =
        (after.selection.clone(), &before.selection)
        && *inner == *selection
    {
        after.selection = Some(*inner);
    }
    *now == *query
}

/// Con `AND` detras, su ultima parte quedaria atada a lo agregado.
fn loose(selection: &Expr) -> bool {
    !matches!(
        selection,
        Expr::BinaryOp {
            op: BinaryOperator::And
                | BinaryOperator::Eq
                | BinaryOperator::NotEq
                | BinaryOperator::Gt
                | BinaryOperator::GtEq
                | BinaryOperator::Lt
                | BinaryOperator::LtEq,
            ..
        } | Expr::Nested(_)
            | Expr::IsNull(_)
            | Expr::IsNotNull(_)
            | Expr::InList { .. }
            | Expr::Like { .. }
            | Expr::Between { .. }
            | Expr::Identifier(_)
            | Expr::CompoundIdentifier(_)
    )
}

fn is_row_wise(item: &SelectItem) -> bool {
    fn plain(expr: &Expr) -> bool {
        match expr {
            Expr::Identifier(_) | Expr::CompoundIdentifier(_) | Expr::Value(_) => true,
            Expr::Nested(expr) | Expr::Cast { expr, .. } | Expr::UnaryOp { expr, .. } => {
                plain(expr)
            }
            Expr::BinaryOp { left, right, .. } => plain(left) && plain(right),
            _ => false,
        }
    }
    match item {
        SelectItem::UnnamedExpr(expr) | SelectItem::ExprWithAlias { expr, .. } => plain(expr),
        SelectItem::Wildcard(_) | SelectItem::QualifiedWildcard(..) => true,
    }
}

struct Names<'a> {
    source: &'a EditableQuery,
    columns: &'a [OutputColumn],
    /// Las palabras sin comillas de la sentencia: asi las escribe el usuario.
    bare: &'a [&'a str],
    dialect: Dialect,
}

impl Names<'_> {
    /// La columna de la tabla que sale con ese nombre, para el `WHERE`: un
    /// alias no vale ahi.
    fn column(&self, output: &str) -> Option<String> {
        let mut named = self
            .source
            .columns
            .iter()
            .filter(|(name, _)| name.eq_ignore_ascii_case(output));
        match (named.next(), named.next()) {
            (Some((name, column)), None) if !self.source.wildcard => {
                let column = column.as_deref()?;
                if column == name {
                    return self.output(output);
                }
                // Se deja como esta en la sentencia.
                Some(if self.bare.contains(&column) {
                    column.to_string()
                } else {
                    self.dialect.quote_identifier(column)
                })
            }
            (None, _) if self.source.wildcard => self.output(output),
            _ => None,
        }
    }

    /// El nombre con que sale una columna: sin otra igual ni una expresion sin
    /// nombre propio.
    fn output(&self, name: &str) -> Option<String> {
        let known = self.source.wildcard
            || self
                .source
                .columns
                .iter()
                .any(|(column, _)| column.eq_ignore_ascii_case(name));
        let mut same = self
            .columns
            .iter()
            .filter(|column| column.name.eq_ignore_ascii_case(name));
        let (Some(column), None, true) = (same.next(), same.next(), known) else {
            return None;
        };
        let quoted = self.dialect.quote_identifier(&column.name);
        [&column.name, &quoted]
            .contains(&&column.written)
            .then(|| column.written.clone())
    }
}

/// Los tipos que se comparan con lo que muestra la cuadricula tal cual, y si
/// son numeros. El resto (coma flotante, JSON, bytes...) no: su texto no es su
/// valor. Un texto se compara con la intercalacion de su columna, como al
/// escribirlo a mano.
fn plain_type(data_type: &str) -> Option<bool> {
    let name = data_type.to_ascii_lowercase();
    if name.contains("[]") {
        return None;
    }
    let word = name.split(|c: char| !c.is_ascii_alphanumeric()).next()?;
    match word {
        "int" | "integer" | "tinyint" | "smallint" | "mediumint" | "bigint" | "int2" | "int4"
        | "int8" | "decimal" | "numeric" => Some(true),
        "char" | "bpchar" | "varchar" | "character" | "text" | "tinytext" | "mediumtext"
        | "longtext" | "enum" | "uuid" | "date" | "datetime" | "timestamp" | "time" | "name" => {
            Some(false)
        }
        _ => None,
    }
}

/// Una condicion como se escribiria a mano. Un NULL nunca cumple `=`, `<>` ni
/// `IN`: solo hace falta nombrarlo cuando tiene que pasar.
fn condition(
    filter: &ColumnFilter,
    name: &str,
    dialect: Dialect,
    backslash_escapes: bool,
) -> Option<String> {
    let only = filter.included.is_some();
    let with_null = filter.values().iter().any(Option::is_none);
    let mut values: Vec<&str> = Vec::new();
    for value in filter.values().iter().flatten() {
        if !values.contains(&value.as_str()) {
            values.push(value);
        }
    }
    let plain = plain_type(&filter.data_type);
    let operand = match plain {
        Some(_) => name.to_string(),
        None => filter_operand(dialect, filter, name),
    };
    let literals: Vec<String> = values
        .iter()
        .map(|value| match plain {
            Some(true) if is_number(value) => (*value).to_string(),
            _ => dialect.string_literal_with(value, backslash_escapes),
        })
        .collect();
    let compared = match (literals.as_slice(), only) {
        ([], true) if with_null => return Some(format!("{name} IS NULL")),
        ([], true) => return Some("1 = 0".to_string()),
        ([], false) => return Some(format!("{name} IS NOT NULL")),
        ([one], true) => format!("{operand} = {one}"),
        ([one], false) => format!("{operand} <> {one}"),
        (many, true) => format!("{operand} IN ({})", many.join(", ")),
        (many, false) => format!("{operand} NOT IN ({})", many.join(", ")),
    };
    Some(if only == with_null {
        format!("({name} IS NULL OR {compared})")
    } else {
        compared
    })
}

fn is_number(value: &str) -> bool {
    let digits = value.strip_prefix('-').unwrap_or(value);
    let (whole, fraction) = digits.split_once('.').unwrap_or((digits, "0"));
    [whole, fraction]
        .iter()
        .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const COLUMNS: [&str; 3] = ["id", "city", "total"];

    fn only(name: &str, data_type: &str, values: &[Option<&str>]) -> ColumnFilter {
        ColumnFilter {
            name: name.into(),
            data_type: data_type.into(),
            excluded: vec![],
            included: Some(values.iter().map(|value| value.map(Into::into)).collect()),
        }
    }

    fn but(name: &str, data_type: &str, values: &[Option<&str>]) -> ColumnFilter {
        let ColumnFilter { included, .. } = only(name, data_type, values);
        ColumnFilter {
            name: name.into(),
            data_type: data_type.into(),
            excluded: included.unwrap(),
            included: None,
        }
    }

    fn rewrite(sql: &str, filters: &[ColumnFilter], sort: &[(usize, bool)]) -> Option<String> {
        let sort: Vec<SortKey> = sort
            .iter()
            .map(|&(column, descending)| SortKey { column, descending })
            .collect();
        let columns = COLUMNS.map(|name| OutputColumn {
            name: name.into(),
            written: name.into(),
        });
        rewrite_select(
            sql,
            Dialect::Postgres,
            GuardOptions::default(),
            filters,
            &sort,
            &columns,
        )
    }

    fn cuenca() -> ColumnFilter {
        only("city", "varchar", &[Some("Cuenca")])
    }

    #[test]
    fn adds_what_is_missing_and_keeps_the_rest_as_written() {
        assert_eq!(
            rewrite("SELECT * FROM t;", &[cuenca()], &[(2, true)]).unwrap(),
            "SELECT * FROM t\nWHERE city = 'Cuenca'\nORDER BY total DESC;"
        );
        assert_eq!(
            rewrite(
                "select *\nfrom t -- todas\n where id > 1 order by id",
                &[cuenca()],
                &[]
            )
            .unwrap(),
            "select *\nfrom t -- todas\n where id > 1\n  AND city = 'Cuenca' order by id"
        );
        assert_eq!(
            rewrite(
                "SELECT * FROM t ORDER BY id, city;",
                &[],
                &[(1, false), (0, true)]
            )
            .unwrap(),
            "SELECT * FROM t\nORDER BY city, id DESC;"
        );
    }

    #[test]
    fn what_was_an_or_stays_together() {
        assert_eq!(
            rewrite("SELECT * FROM t WHERE id = 1 OR id = 2", &[cuenca()], &[]).unwrap(),
            "SELECT * FROM t WHERE (id = 1 OR id = 2)\n  AND city = 'Cuenca'"
        );
    }

    #[test]
    fn conditions_read_as_written_by_hand() {
        let of = |filter| {
            rewrite("SELECT * FROM t", &[filter], &[])
                .unwrap()
                .split_once("WHERE ")
                .unwrap()
                .1
                .to_string()
        };
        assert_eq!(
            of(only("id", "int4", &[Some("1"), Some("2")])),
            "id IN (1, 2)"
        );
        assert_eq!(
            of(only("id", "int4", &[Some("1 OR 1=1")])),
            "id = '1 OR 1=1'"
        );
        assert_eq!(of(only("city", "text", &[None])), "city IS NULL");
        assert_eq!(
            of(only("city", "text", &[None, Some("it's")])),
            "(city IS NULL OR city = 'it''s')"
        );
        assert_eq!(
            of(but("city", "text", &[Some("a")])),
            "(city IS NULL OR city <> 'a')"
        );
        assert_eq!(of(but("city", "text", &[Some("a"), None])), "city <> 'a'");
        assert_eq!(of(but("city", "text", &[None])), "city IS NOT NULL");
        assert!(of(only("total", "float8", &[Some("0.1")])).contains("CAST(total AS TEXT)"));
    }

    #[test]
    fn an_alias_is_filtered_by_its_column_and_sorted_by_its_name() {
        assert_eq!(
            rewrite(
                "SELECT x.id, x.town AS city FROM t x",
                &[cuenca()],
                &[(1, false)]
            )
            .unwrap(),
            "SELECT x.id, x.town AS city FROM t x\nWHERE town = 'Cuenca'\nORDER BY city"
        );
    }

    #[test]
    fn what_would_say_something_else_is_left_alone() {
        for sql in [
            "SELECT * FROM t JOIN u ON u.id = t.id",
            "SELECT * FROM t LIMIT 10",
            "SELECT DISTINCT city FROM t",
            "SELECT city, count(*) AS total FROM t GROUP BY city",
            "SELECT city, count(*) OVER () AS total FROM t",
            "SELECT id, upper(city) AS city FROM t",
            "SELECT * FROM (SELECT * FROM t) s",
            "WITH s AS (SELECT * FROM t) SELECT * FROM s",
            "SELECT * FROM t UNION SELECT * FROM u",
            "SELECT * FROM t; SELECT 1",
            "DELETE FROM t",
        ] {
            assert_eq!(rewrite(sql, &[cuenca()], &[]), None, "{sql}");
        }
        assert_eq!(rewrite("SELECT * FROM t", &[], &[]), None);
    }

    #[test]
    fn a_subquery_in_the_conditions_does_not_confuse_the_place() {
        assert_eq!(
            rewrite(
                "SELECT * FROM t WHERE id = (SELECT id FROM u WHERE a ORDER BY b)",
                &[cuenca()],
                &[(0, false)]
            )
            .unwrap(),
            "SELECT * FROM t WHERE id = (SELECT id FROM u WHERE a ORDER BY b)\n  AND city = 'Cuenca'\nORDER BY id"
        );
    }
}
