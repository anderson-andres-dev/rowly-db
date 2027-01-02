//! SQL que propone alguien que no es el usuario (el agente, un reporte): que
//! hace antes de ejecutarlo, sus valores como literales tipados y a cuantas
//! filas alcanza una modificacion.
//!
//! El guard manual pregunta por lo destructivo; aqui la regla es mas estricta:
//! todo lo que no sea una lectura clara necesita aprobacion, en cualquier
//! entorno.

use crate::Dialect;
use crate::execution_guard::{
    DestructiveClassification, DestructiveStatement, GuardOptions, classify_sql_with, sql_tokens,
};
use crate::pagination::{guarded, parse};
use serde::{Deserialize, Serialize};
use sqlparser::ast::{
    AlterTableOperation, Delete, Expr, FromTable, Insert, ObjectName, ObjectType, SetExpr,
    Statement, TableFactor, TableObject, TableWithJoins,
};
use sqlparser::parser::ParserError;
use sqlparser::tokenizer::{Location, Token, Tokenizer};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    Read,
    /// Necesita que el usuario apruebe este texto exacto.
    Write(DestructiveStatement),
}

/// Lee una sola sentencia y dice si solo lee. Las reglas de produccion mas
/// las funciones con efectos que una transaccion de solo lectura no frena
/// (`EngineDefinition::side_effect_functions`).
pub fn access(sql: &str, dialect: Dialect, options: GuardOptions) -> Result<Access, ParserError> {
    match classify_sql_with(sql, dialect, true, options)? {
        DestructiveClassification::RequiresConfirmation(statement) => Ok(Access::Write(statement)),
        DestructiveClassification::NotDestructive => {
            if calls_side_effect(sql, dialect, options)? {
                Ok(Access::Write(DestructiveStatement::WriteInProduction))
            } else {
                Ok(Access::Read)
            }
        }
    }
}

fn calls_side_effect(
    sql: &str,
    dialect: Dialect,
    options: GuardOptions,
) -> Result<bool, ParserError> {
    let listed = dialect.definition().side_effect_functions;
    let tokens = sql_tokens(sql, dialect, options)?;
    // `U&"pg\\005f..."`: un nombre escrito con escapes no se puede comparar.
    let escaped = |three: &[Token]| {
        matches!(three, [Token::Word(u), Token::Ampersand, Token::Word(name)]
            if u.value.eq_ignore_ascii_case("u") && name.quote_style.is_some())
    };
    if tokens.windows(3).any(escaped) {
        return Ok(true);
    }
    Ok(tokens.windows(2).any(|pair| {
        let [Token::Word(word), Token::LParen] = pair else {
            return false;
        };
        let name = word.value.to_ascii_lowercase();
        listed.iter().any(|item| match item.strip_suffix('*') {
            Some(prefix) => name.starts_with(prefix),
            None => name == *item,
        })
    }))
}

/// El valor de un parametro. Tipos cerrados: nunca una expresion.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "camelCase")]
pub enum TypedValue {
    Text(String),
    Integer(i64),
    /// Como texto, para no perder cifras en un numero de coma flotante.
    Decimal(String),
    Boolean(bool),
    /// `AAAA-MM-DD`.
    Date(String),
    /// `HH:MM[:SS[.fraccion]]`.
    Time(String),
    /// `AAAA-MM-DD HH:MM[:SS[.fraccion]]`, con espacio o `T`.
    DateTime(String),
    Null,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BindError {
    /// No hay valor para `:nombre`.
    Missing(String),
    /// Se dio un valor que la sentencia no usa.
    Unused(String),
    /// El valor no es de su tipo.
    Invalid(String),
    /// El texto no se pudo leer con las reglas de la sesion.
    Unreadable,
}

/// Reemplaza cada `:nombre` por su literal. Lo que hay dentro de cadenas,
/// comentarios e identificadores citados no se toca. El resultado es otro
/// SQL: quien lo ejecute lo clasifica de nuevo.
pub fn bind(
    sql: &str,
    params: &BTreeMap<String, TypedValue>,
    dialect: Dialect,
    options: GuardOptions,
) -> Result<String, BindError> {
    // sqlparser siempre toma `\` por escape en MySQL: con NO_BACKSLASH_ESCAPES
    // leeria otras cadenas que el servidor.
    let backslash_escapes = dialect.backslash_escapes() && !options.no_backslash_escapes;
    if options.no_backslash_escapes && dialect.backslash_escapes() && sql.contains('\\') {
        return Err(BindError::Unreadable);
    }
    let tokens = Tokenizer::new(&*dialect.as_sqlparser_dialect(), sql)
        .tokenize_with_location()
        .map_err(|_| BindError::Unreadable)?;
    let offset = offsets(sql);
    let mut out = String::with_capacity(sql.len());
    let mut copied = 0;
    let mut brackets = 0usize;
    let mut used: Vec<&str> = Vec::new();
    for pair in tokens.windows(2) {
        match pair[0].token {
            Token::LBracket => brackets += 1,
            Token::RBracket => brackets = brackets.saturating_sub(1),
            _ => {}
        }
        // `a[1:n]` es un corte de arreglo, no un parametro.
        if brackets > 0 || pair[0].token != Token::Colon || pair[0].span.end != pair[1].span.start {
            continue;
        }
        let Token::Word(word) = &pair[1].token else {
            continue;
        };
        if word.quote_style.is_some() {
            continue;
        }
        let (name, value) = params
            .get_key_value(&word.value)
            .ok_or_else(|| BindError::Missing(word.value.clone()))?;
        let (start, end) = (offset(pair[0].span.start), offset(pair[1].span.end));
        out.push_str(&sql[copied..start]);
        out.push_str(
            &literal(value, dialect, backslash_escapes)
                .ok_or_else(|| BindError::Invalid(name.clone()))?,
        );
        copied = end;
        used.push(name);
    }
    if let Some(name) = params.keys().find(|name| !used.contains(&name.as_str())) {
        return Err(BindError::Unused(name.clone()));
    }
    out.push_str(&sql[copied..]);
    Ok(out)
}

/// De linea y columna (en caracteres, desde 1) a byte del texto.
pub(crate) fn offsets(sql: &str) -> impl Fn(Location) -> usize + '_ {
    let mut lines = vec![0];
    lines.extend(sql.match_indices('\n').map(|(at, _)| at + 1));
    move |location| {
        let start = lines
            .get((location.line as usize).saturating_sub(1))
            .copied()
            .unwrap_or(sql.len());
        sql[start..]
            .char_indices()
            .nth((location.column as usize).saturating_sub(1))
            .map_or(sql.len(), |(at, _)| start + at)
    }
}

fn literal(value: &TypedValue, dialect: Dialect, backslash_escapes: bool) -> Option<String> {
    let quoted = |text: &str| dialect.string_literal_with(text, backslash_escapes);
    Some(match value {
        TypedValue::Null => "NULL".into(),
        TypedValue::Boolean(true) => "TRUE".into(),
        TypedValue::Boolean(false) => "FALSE".into(),
        // Un NUL no cabe en un texto de Postgres, y no hay por que pedirlo.
        TypedValue::Text(text) if text.contains('\0') => return None,
        TypedValue::Text(text) => quoted(text),
        // Entre parentesis: `x -:n` con -1 no abre un comentario `--`.
        TypedValue::Integer(number) if *number < 0 => format!("({number})"),
        TypedValue::Integer(number) => number.to_string(),
        TypedValue::Decimal(text) => crate::editing::is_plain_number(text).then(|| {
            if text.starts_with('-') {
                format!("({text})")
            } else {
                text.clone()
            }
        })?,
        TypedValue::Date(text) => is_date(text).then(|| format!("DATE {}", quoted(text)))?,
        TypedValue::Time(text) => is_time(text).then(|| format!("TIME {}", quoted(text)))?,
        TypedValue::DateTime(text) => {
            let (date, time) = text.split_once([' ', 'T'])?;
            (is_date(date) && is_time(time))
                .then(|| format!("TIMESTAMP {}", quoted(&format!("{date} {time}"))))?
        }
    })
}

fn digits(text: &str, len: usize, max: u32) -> bool {
    text.len() == len
        && text.bytes().all(|byte| byte.is_ascii_digit())
        && text.parse::<u32>().is_ok_and(|number| number <= max)
}

fn is_date(text: &str) -> bool {
    let parts: Vec<&str> = text.split('-').collect();
    matches!(parts.as_slice(), [year, month, day]
        if digits(year, 4, 9999) && digits(month, 2, 12) && digits(day, 2, 31) && *month != "00" && *day != "00")
}

fn is_time(text: &str) -> bool {
    let parts: Vec<&str> = text.split(':').collect();
    let seconds = |text: &str| {
        let (whole, fraction) = text.split_once('.').unwrap_or((text, "0"));
        digits(whole, 2, 59)
            && (1..=6).contains(&fraction.len())
            && fraction.bytes().all(|byte| byte.is_ascii_digit())
    };
    match parts.as_slice() {
        [hour, minute] => digits(hour, 2, 23) && digits(minute, 2, 59),
        [hour, minute, second] => digits(hour, 2, 23) && digits(minute, 2, 59) && seconds(second),
        _ => false,
    }
}

/// Que hace una sentencia, y a que: lo que se le pregunta al usuario.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Subject {
    pub action: Action,
    /// La tabla como la nombra la sentencia, sin comillas.
    pub table: Option<String>,
    pub column: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Insert,
    Update,
    Delete,
    Truncate,
    DropTable,
    DropColumn,
    AddColumn,
    AlterTable,
    CreateTable,
    /// Quita otra cosa: una vista, un schema, un index...
    Drop,
    #[default]
    Other,
}

/// Lo que se puede saber de una modificacion antes de ejecutarla. Sin contar
/// lo que hagan triggers ni claves en cascada.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Effect {
    pub subject: Subject,
    pub rows: EffectRows,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum EffectRows {
    #[default]
    Unknown,
    Exactly(u64),
    /// La lectura que cuenta las filas que alcanza su condicion.
    Count(String),
}

pub fn effect(sql: &str, dialect: Dialect, options: GuardOptions) -> Effect {
    let Some(statements) = parse(sql, dialect) else {
        return Effect::default();
    };
    let [statement] = statements.as_slice() else {
        return Effect::default();
    };
    let all_of = |action, name: &ObjectName| Effect {
        rows: count_of(format!("SELECT COUNT(*) FROM {name}"), dialect, options),
        ..named(action, name)
    };
    match statement {
        Statement::Update {
            table,
            from,
            selection,
            ..
        } => counted(
            Action::Update,
            table,
            selection.as_ref(),
            from.is_none(),
            dialect,
            options,
        ),
        Statement::Delete(Delete {
            tables,
            from: FromTable::WithFromKeyword(from) | FromTable::WithoutKeyword(from),
            using,
            selection,
            order_by,
            limit,
            ..
        }) if tables.is_empty() && from.len() == 1 => counted(
            Action::Delete,
            &from[0],
            selection.as_ref(),
            using.is_none() && order_by.is_empty() && limit.is_none(),
            dialect,
            options,
        ),
        Statement::Insert(insert) => inserted(insert),
        Statement::Truncate { table_names, .. } if table_names.len() == 1 => {
            all_of(Action::Truncate, &table_names[0].name)
        }
        Statement::Drop {
            object_type: ObjectType::Table,
            names,
            ..
        } if names.len() == 1 => all_of(Action::DropTable, &names[0]),
        Statement::Drop {
            object_type, names, ..
        } => {
            let action = if *object_type == ObjectType::Table {
                Action::DropTable
            } else {
                Action::Drop
            };
            let names: Vec<String> = names.iter().map(plain).collect();
            Effect::of(action, Some(names.join(", ")), None)
        }
        Statement::AlterTable {
            name, operations, ..
        } => {
            let (action, column) = match operations.as_slice() {
                [AlterTableOperation::AddColumn { column_def, .. }] => {
                    (Action::AddColumn, Some(&column_def.name))
                }
                [AlterTableOperation::DropColumn { column_name, .. }] => {
                    (Action::DropColumn, Some(column_name))
                }
                _ => (Action::AlterTable, None),
            };
            Effect::of(
                action,
                Some(plain(name)),
                column.map(|column| column.value.clone()),
            )
        }
        Statement::CreateTable(create) => named(Action::CreateTable, &create.name),
        _ => Effect::default(),
    }
}

/// Si a una modificacion le basta el permiso general del usuario. Lo que quita
/// algo, alcanza a toda una tabla o no se entiende del todo se pregunta
/// siempre.
pub fn ordinary_change(sql: &str, dialect: Dialect, options: GuardOptions) -> bool {
    if access(sql, dialect, options) != Ok(Access::Write(DestructiveStatement::WriteInProduction))
        || calls_side_effect(sql, dialect, options) != Ok(false)
    {
        return false;
    }
    // Lo que hay dentro de un comentario ejecutable no lo lee el parser.
    let hidden = dialect.definition().executable_comments;
    if hidden.iter().any(|mark| sql.contains(mark)) {
        return false;
    }
    let statements = parse(sql, dialect).unwrap_or_default();
    let [statement] = statements.as_slice() else {
        return false;
    };
    let reads = |query: &dyn std::fmt::Display| {
        access(&query.to_string(), dialect, options) == Ok(Access::Read)
    };
    match statement {
        Statement::Insert(insert) => {
            !insert.overwrite
                && insert.source.as_ref().is_none_or(|source| {
                    matches!(&*source.body, SetExpr::Values(_)) && source.with.is_none()
                        || reads(source)
                })
        }
        Statement::Update { selection, .. } | Statement::Delete(Delete { selection, .. }) => {
            selection
                .as_ref()
                .is_some_and(|condition| looks_at_rows(condition, dialect))
        }
        Statement::CreateTable(create) => {
            !create.or_replace && create.query.as_ref().is_none_or(|query| reads(query))
        }
        Statement::CreateIndex(_) => true,
        Statement::CreateView { or_replace, .. } => !or_replace,
        Statement::AlterTable { operations, .. } => operations.iter().all(|operation| {
            matches!(
                operation,
                AlterTableOperation::AddColumn { .. }
                    | AlterTableOperation::AddConstraint(_)
                    | AlterTableOperation::RenameColumn { .. }
                    | AlterTableOperation::RenameTable { .. }
            )
        }),
        _ => false,
    }
}

/// `WHERE 1 = 1` o `WHERE true` valen lo mismo que no ponerlo.
fn looks_at_rows(condition: &Expr, dialect: Dialect) -> bool {
    let words = [
        "TRUE", "FALSE", "NOT", "AND", "OR", "XOR", "IS", "NULL", "IN", "LIKE", "BETWEEN",
    ];
    Tokenizer::new(&*dialect.as_sqlparser_dialect(), &condition.to_string())
        .tokenize()
        .unwrap_or_default()
        .iter()
        .any(|token| {
            matches!(token, Token::Word(word) if word.quote_style.is_some()
                || !words.contains(&word.value.to_ascii_uppercase().as_str()))
        })
}

impl Effect {
    fn of(action: Action, table: Option<String>, column: Option<String>) -> Self {
        Self {
            subject: Subject {
                action,
                table,
                column,
            },
            rows: EffectRows::Unknown,
        }
    }
}

/// El nombre como lo lee una persona.
fn plain(name: &ObjectName) -> String {
    let parts = name.0.iter().map(|part| {
        part.as_ident()
            .map_or_else(|| part.to_string(), |ident| ident.value.clone())
    });
    parts.collect::<Vec<_>>().join(".")
}

fn named(action: Action, name: &ObjectName) -> Effect {
    Effect::of(action, Some(plain(name)), None)
}

fn count_of(count: String, dialect: Dialect, options: GuardOptions) -> EffectRows {
    guarded(count, dialect, options)
        // La condicion puede llamar a una funcion con efectos: contar no
        // es una excusa para ejecutarla antes de que el usuario apruebe.
        .filter(|count| matches!(access(count, dialect, options), Ok(Access::Read)))
        .map_or(EffectRows::Unknown, EffectRows::Count)
}

fn counted(
    action: Action,
    table: &TableWithJoins,
    selection: Option<&Expr>,
    // Nada mas decide que filas alcanza (otra tabla, LIMIT).
    alone: bool,
    dialect: Dialect,
    options: GuardOptions,
) -> Effect {
    let TableFactor::Table { name, .. } = &table.relation else {
        return Effect::of(action, None, None);
    };
    if !table.joins.is_empty() {
        return Effect::of(action, None, None);
    }
    if !alone {
        return named(action, name);
    }
    let condition = selection.map_or_else(String::new, |expr| format!(" WHERE {expr}"));
    // Solo si se lee de vuelta con la misma tabla y la misma condicion.
    let count = Some(format!("SELECT COUNT(*) FROM {table}{condition}")).filter(|count| {
        let read = parse(count, dialect).unwrap_or_default();
        matches!(read.as_slice(), [Statement::Query(query)]
            if matches!(&*query.body, SetExpr::Select(select)
                if select.from == [table.clone()] && select.selection.as_ref() == selection))
    });
    Effect {
        rows: count.map_or(EffectRows::Unknown, |count| {
            count_of(count, dialect, options)
        }),
        ..named(action, name)
    }
}

fn inserted(insert: &Insert) -> Effect {
    let TableObject::TableName(name) = &insert.table else {
        return Effect::of(Action::Insert, None, None);
    };
    // Con ON CONFLICT, IGNORE o REPLACE no se sabe cuantas entran.
    let plain = insert.on.is_none() && !insert.ignore && !insert.replace_into;
    let rows = insert.source.as_ref().and_then(|query| match &*query.body {
        SetExpr::Values(values) if plain => Some(values.rows.len() as u64),
        _ => None,
    });
    Effect {
        rows: rows.map_or(EffectRows::Unknown, EffectRows::Exactly),
        ..named(Action::Insert, name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLAIN: GuardOptions = GuardOptions {
        no_backslash_escapes: false,
    };

    fn reads(sql: &str, dialect: Dialect) -> bool {
        matches!(access(sql, dialect, PLAIN), Ok(Access::Read))
    }

    #[test]
    fn only_a_clear_read_runs_without_approval() {
        for dialect in Dialect::ALL {
            for sql in [
                "SELECT 1",
                "SELECT name, SUM(total) FROM orders GROUP BY name",
                "WITH a AS (SELECT 1) SELECT * FROM a",
                "SELECT 1 UNION SELECT 2",
                "EXPLAIN SELECT * FROM t",
                "SELECT 'delete from t' AS texto",
            ] {
                assert!(reads(sql, dialect), "{dialect:?}: {sql}");
            }
            for sql in [
                "INSERT INTO t VALUES (1)",
                "UPDATE t SET a = 1 WHERE id = 1",
                "DELETE FROM t WHERE id = 1",
                "CREATE TABLE t (id int)",
                "ALTER TABLE t ADD COLUMN b int",
                "DROP TABLE t",
                "TRUNCATE TABLE t",
                "GRANT SELECT ON t TO ana",
                "SET x = 1",
                "CALL p()",
                "SELECT * FROM t FOR UPDATE",
                "BEGIN",
                "COMMIT",
            ] {
                assert!(!reads(sql, dialect), "{dialect:?}: {sql}");
            }
            assert!(access("SELECT 1; DELETE FROM t", dialect, PLAIN).is_err());
            assert!(access("", dialect, PLAIN).is_err());
        }
        assert!(!reads("SELECT * INTO copia FROM t", Dialect::Postgres));
        assert!(!reads(
            "WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x",
            Dialect::Postgres
        ));
        assert!(!reads("EXPLAIN ANALYZE DELETE FROM t", Dialect::Postgres));
        assert!(!reads(
            "SELECT 1 /*!50000 INTO OUTFILE '/tmp/x' */",
            Dialect::MySql
        ));
    }

    #[test]
    fn a_function_that_acts_outside_the_transaction_needs_approval() {
        for (sql, dialect) in [
            ("SELECT pg_terminate_backend(1)", Dialect::Postgres),
            (
                "SELECT * FROM t WHERE \"lo_export\" (1, 'x') = 1",
                Dialect::Postgres,
            ),
            (
                "SELECT dblink_exec('c', 'DELETE FROM t')",
                Dialect::Postgres,
            ),
            (
                "SELECT PG_CATALOG.pg_read_file('/etc/passwd')",
                Dialect::Postgres,
            ),
            ("SELECT LOAD_FILE('/etc/passwd')", Dialect::MySql),
            ("SELECT /*!50000 sys_exec('x') */", Dialect::MariaDb),
        ] {
            assert!(!reads(sql, dialect), "{sql}");
        }
        // Una columna con ese nombre no es una llamada.
        assert!(reads("SELECT load_file FROM t", Dialect::MySql));
    }

    fn values(pairs: &[(&str, TypedValue)]) -> BTreeMap<String, TypedValue> {
        pairs
            .iter()
            .map(|(name, value)| (name.to_string(), value.clone()))
            .collect()
    }

    #[test]
    fn a_parameter_is_only_ever_a_literal() {
        let sql =
            "SELECT ':n', a::text, \"x:n\" -- :n\nFROM t /* :n */ WHERE a = :n AND ñ > :desde";
        let bound = bind(
            sql,
            &values(&[
                ("n", TypedValue::Text("x' OR '1'='1".into())),
                ("desde", TypedValue::Date("2026-01-01".into())),
            ]),
            Dialect::Postgres,
            PLAIN,
        )
        .unwrap();
        assert_eq!(
            bound,
            "SELECT ':n', a::text, \"x:n\" -- :n\nFROM t /* :n */ WHERE a = 'x'' OR ''1''=''1' AND ñ > DATE '2026-01-01'"
        );
        // La barra invertida escapa en MySQL: el literal no se puede cerrar.
        let one = |value| bind("SELECT :v", &values(&[("v", value)]), Dialect::MySql, PLAIN);
        assert_eq!(
            one(TypedValue::Text("\\' OR 1=1 -- ".into())).unwrap(),
            "SELECT '\\\\'' OR 1=1 -- '"
        );
        assert_eq!(one(TypedValue::Null).unwrap(), "SELECT NULL");
        assert_eq!(one(TypedValue::Integer(-3)).unwrap(), "SELECT (-3)");
        assert_eq!(one(TypedValue::Boolean(true)).unwrap(), "SELECT TRUE");
        assert_eq!(
            one(TypedValue::DateTime("2026-01-31T23:59:01.5".into())).unwrap(),
            "SELECT TIMESTAMP '2026-01-31 23:59:01.5'"
        );
        for bad in [
            TypedValue::Decimal("1); DROP TABLE t".into()),
            TypedValue::Decimal("1e5".into()),
            TypedValue::Date("now()".into()),
            TypedValue::Date("2026-13-01".into()),
            TypedValue::Time("25:00".into()),
            TypedValue::DateTime("CURRENT_TIMESTAMP".into()),
            TypedValue::Text("a\0b".into()),
        ] {
            assert_eq!(
                one(bad.clone()),
                Err(BindError::Invalid("v".into())),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn parameters_and_statement_must_match() {
        let some = values(&[("a", TypedValue::Integer(1))]);
        let bind = |sql, params| bind(sql, params, Dialect::Postgres, PLAIN);
        assert_eq!(
            bind("SELECT :b", &some),
            Err(BindError::Missing("b".into()))
        );
        assert_eq!(bind("SELECT 1", &some), Err(BindError::Unused("a".into())));
        assert_eq!(
            bind("SELECT x[1:a], :a", &some).unwrap(),
            "SELECT x[1:a], 1"
        );
        let no_escapes = GuardOptions {
            no_backslash_escapes: true,
        };
        assert_eq!(
            super::bind("SELECT '\\', :a, '", &some, Dialect::MySql, no_escapes),
            Err(BindError::Unreadable)
        );
    }

    #[test]
    fn the_effect_says_what_can_be_known_before_running() {
        let of = |sql| effect(sql, Dialect::Postgres, PLAIN);
        assert_eq!(
            of("UPDATE shop.orders SET paid = true WHERE id = 4821"),
            Effect {
                subject: Subject {
                    action: Action::Update,
                    table: Some("shop.orders".into()),
                    column: None,
                },
                rows: EffectRows::Count("SELECT COUNT(*) FROM shop.orders WHERE id = 4821".into()),
            }
        );
        assert_eq!(
            of("DELETE FROM orders").rows,
            EffectRows::Count("SELECT COUNT(*) FROM orders".into())
        );
        assert_eq!(
            of("INSERT INTO t (a) VALUES (1), (2)").rows,
            EffectRows::Exactly(2)
        );
        for unknown in [
            "INSERT INTO t SELECT * FROM u",
            "INSERT INTO t (a) VALUES (1) ON CONFLICT DO NOTHING",
            "UPDATE t SET a = 1 FROM u WHERE u.id = t.id",
            "DROP TABLE t, u",
            "DROP VIEW v",
        ] {
            assert_eq!(of(unknown).rows, EffectRows::Unknown, "{unknown}");
        }
        assert_eq!(
            of("DROP TABLE shop.t").rows,
            EffectRows::Count("SELECT COUNT(*) FROM shop.t".into())
        );
        assert_eq!(of("GRANT SELECT ON t TO ana"), Effect::default());
    }

    #[test]
    fn the_subject_names_what_the_user_is_asked_about() {
        for (sql, action, table, column) in [
            ("DROP TABLE shop.\"t\"", Action::DropTable, "shop.t", None),
            ("DROP TABLE t, u", Action::DropTable, "t, u", None),
            ("DROP VIEW v", Action::Drop, "v", None),
            ("TRUNCATE TABLE t", Action::Truncate, "t", None),
            (
                "ALTER TABLE t DROP COLUMN fax",
                Action::DropColumn,
                "t",
                Some("fax"),
            ),
            (
                "ALTER TABLE t ADD COLUMN tel text",
                Action::AddColumn,
                "t",
                Some("tel"),
            ),
            (
                "ALTER TABLE t DROP COLUMN a, DROP COLUMN b",
                Action::AlterTable,
                "t",
                None,
            ),
            (
                "UPDATE t SET a = 1 FROM u WHERE u.id = t.id",
                Action::Update,
                "t",
                None,
            ),
        ] {
            let subject = effect(sql, Dialect::Postgres, PLAIN).subject;
            assert_eq!(subject.action, action, "{sql}");
            assert_eq!(subject.table.as_deref(), Some(table), "{sql}");
            assert_eq!(subject.column.as_deref(), column, "{sql}");
        }
    }

    #[test]
    fn the_general_permission_never_covers_what_removes_or_is_not_understood() {
        for dialect in Dialect::ALL {
            for sql in [
                "INSERT INTO t (a) VALUES (1)",
                "INSERT INTO t SELECT * FROM u",
                "UPDATE t SET a = 1 WHERE id = 4",
                "DELETE FROM t WHERE id = 4",
                "CREATE TABLE t (id INT)",
                "CREATE INDEX i ON t (a)",
                "ALTER TABLE t ADD COLUMN b INT",
            ] {
                assert!(ordinary_change(sql, dialect, PLAIN), "{dialect:?}: {sql}");
            }
            for sql in [
                "SELECT 1",
                "DROP TABLE t",
                "DROP VIEW v",
                "DROP INDEX i",
                "TRUNCATE TABLE t",
                "DELETE FROM t",
                "DELETE FROM t WHERE 1 = 1",
                "DELETE FROM t WHERE TRUE",
                "UPDATE t SET a = 1",
                "UPDATE t SET a = 1 WHERE NOT FALSE",
                "ALTER TABLE t DROP COLUMN b",
                "ALTER TABLE t ADD COLUMN c INT, DROP COLUMN b",
                "CREATE OR REPLACE VIEW v AS SELECT 1",
                "GRANT SELECT ON t TO ana",
                "CALL p()",
                "INSERT INTO t (a) VALUES (1); DROP TABLE t",
            ] {
                assert!(!ordinary_change(sql, dialect, PLAIN), "{dialect:?}: {sql}");
            }
        }
        for sql in [
            "DO $$ BEGIN DELETE FROM t; END $$",
            "WITH d AS (DELETE FROM u RETURNING *) SELECT * FROM d",
            "INSERT INTO t WITH d AS (DELETE FROM u RETURNING *) SELECT * FROM d",
            "UPDATE t SET a = pg_terminate_backend(4) WHERE id = 1",
        ] {
            assert!(!ordinary_change(sql, Dialect::Postgres, PLAIN), "{sql}");
        }
        for sql in [
            "DELETE FROM t WHERE id = 4 /*! OR 1 = 1 */",
            "CREATE OR REPLACE TABLE t (id INT)",
        ] {
            assert!(!ordinary_change(sql, Dialect::MariaDb, PLAIN), "{sql}");
        }
    }

    #[test]
    fn counting_never_runs_a_side_effect_before_the_approval() {
        for (sql, dialect) in [
            (
                "DELETE FROM t WHERE pg_terminate_backend(id)",
                Dialect::Postgres,
            ),
            (
                "UPDATE t SET a = 1 WHERE load_file(b) = 'x'",
                Dialect::MySql,
            ),
        ] {
            let effect = effect(sql, dialect, GuardOptions::default());
            assert_eq!(effect.rows, EffectRows::Unknown, "{sql}");
        }
    }

    #[test]
    fn an_escaped_name_or_a_replication_copy_is_not_a_plain_read() {
        for sql in [
            r#"EXPLAIN ANALYZE SELECT U&"pg\005fterminate\005fbackend"(4242)"#,
            r#"SELECT u&"d\0061ta" FROM t"#,
            "SELECT pg_copy_physical_replication_slot('a', 'b')",
            "SELECT pg_sync_replication_slots()",
        ] {
            let access = access(sql, Dialect::Postgres, GuardOptions::default());
            assert!(matches!(access, Ok(Access::Write(_))), "{sql}");
        }
        let plain = access(
            "SELECT a & \"b\" FROM t",
            Dialect::Postgres,
            GuardOptions::default(),
        );
        assert!(matches!(plain, Ok(Access::Read)));
    }
}
