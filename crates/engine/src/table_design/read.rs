//! Una tabla que ya existe, como borrador: las consultas al catalogo y como
//! se leen sus filas. Lo que el formulario no sabe volver a escribir queda
//! marcado (`locked`) para no perderlo al cambiar otra cosa.

use super::{Catalog, DraftColumn, DraftDefault, DraftForeignKey, DraftIndex, TableDraft};
use crate::Dialect;
use crate::editing::{is_plain_number, quote_ident};

type Rows = Vec<Vec<Option<String>>>;

/// Separa los nombres que Postgres devuelve juntos en una celda.
const UNIT: char = '\u{1f}';

/// Las consultas que describen la tabla, en el orden que espera
/// [`read_table`].
pub fn table_queries(
    dialect: Dialect,
    schema: &str,
    table: &str,
    backslash_escapes: bool,
) -> Vec<String> {
    let text = |value: &str| dialect.string_literal_with(value, backslash_escapes);
    let qualified = format!(
        "{}.{}",
        quote_ident(dialect, schema),
        quote_ident(dialect, table)
    );
    match dialect.definition().tables.catalog {
        Catalog::ShowCreate => {
            let own = format!(
                "TABLE_SCHEMA = {} AND TABLE_NAME = {}",
                text(schema),
                text(table)
            );
            vec![
                format!(
                    "SELECT TABLE_COMMENT, ENGINE, TABLE_COLLATION FROM information_schema.TABLES WHERE {own}"
                ),
                format!(
                    "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, EXTRA, COLUMN_COMMENT, COLLATION_NAME \
                     FROM information_schema.COLUMNS WHERE {own} ORDER BY ORDINAL_POSITION"
                ),
                format!("SHOW CREATE TABLE {qualified}"),
                format!(
                    "SELECT k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_SCHEMA, \
                     k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.DELETE_RULE, r.UPDATE_RULE \
                     FROM information_schema.KEY_COLUMN_USAGE k \
                     JOIN information_schema.REFERENTIAL_CONSTRAINTS r \
                       ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA \
                      AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME \
                     WHERE k.TABLE_SCHEMA = {} AND k.TABLE_NAME = {} \
                       AND k.REFERENCED_TABLE_NAME IS NOT NULL \
                     ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION",
                    text(schema),
                    text(table)
                ),
            ]
        }
        Catalog::PgCatalog => {
            let oid = format!("{}::regclass", text(&qualified));
            let names = |relation: &str, numbers: &str| {
                format!(
                    "(SELECT string_agg(a.attname, chr(31) ORDER BY k.ord) \
                     FROM unnest({numbers}) WITH ORDINALITY k(n, ord) \
                     JOIN pg_attribute a ON a.attrelid = {relation} AND a.attnum = k.n)"
                )
            };
            vec![
                format!("SELECT obj_description({oid}, 'pg_class')"),
                format!(
                    "SELECT a.attname, format_type(a.atttypid, a.atttypmod), \
                     CASE WHEN a.attnotnull THEN '1' ELSE '' END, a.attidentity::text, \
                     a.attgenerated::text, pg_get_expr(d.adbin, d.adrelid), \
                     col_description(a.attrelid, a.attnum), \
                     CASE WHEN a.attcollation <> t.typcollation THEN \
                       CASE WHEN pg_collation_is_visible(c.oid) THEN c.collname::text \
                       ELSE '\"' || replace(cn.nspname, '\"', '\"\"') || '\".\"' || replace(c.collname, '\"', '\"\"') || '\"' END END \
                     FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid \
                     LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum \
                     LEFT JOIN pg_collation c ON c.oid = a.attcollation \
                     LEFT JOIN pg_namespace cn ON cn.oid = c.collnamespace \
                     WHERE a.attrelid = {oid} AND a.attnum > 0 AND NOT a.attisdropped \
                     ORDER BY a.attnum"
                ),
                format!(
                    "SELECT con.conname, con.contype::text, {}, n.nspname, f.relname, {}, \
                     con.confdeltype::text, con.confupdtype::text, \
                     CASE WHEN con.condeferrable OR NOT con.convalidated \
                       OR (con.contype = 'f' AND (con.confmatchtype <> 's' \
                           OR to_jsonb(con) ->> 'confdelsetcols' IS NOT NULL)) \
                     THEN '1' ELSE '' END \
                     FROM pg_constraint con \
                     LEFT JOIN pg_class f ON f.oid = con.confrelid \
                     LEFT JOIN pg_namespace n ON n.oid = f.relnamespace \
                     WHERE con.conrelid = {oid} AND con.contype IN ('p', 'f') \
                     AND NOT EXISTS (SELECT 1 FROM pg_constraint up \
                                     WHERE up.oid = con.conparentid AND up.conrelid = con.conrelid) \
                     ORDER BY con.conname",
                    names("con.conrelid", "con.conkey"),
                    names("con.confrelid", "con.confkey"),
                ),
                format!(
                    "SELECT i.relname, CASE WHEN x.indisunique THEN '1' ELSE '' END, {}, \
                     CASE WHEN x.indexprs IS NOT NULL OR x.indpred IS NOT NULL OR m.amname <> 'btree' \
                       OR x.indnatts <> x.indnkeyatts OR 0 <> ANY(x.indoption::int2[]) \
                       OR EXISTS (SELECT 1 FROM pg_constraint e WHERE e.conindid = x.indexrelid \
                                  AND (e.contype = 'x' OR e.condeferrable)) \
                       OR i.reloptions IS NOT NULL \
                       OR to_jsonb(x) ->> 'indnullsnotdistinct' = 'true' \
                       OR EXISTS (SELECT 1 FROM unnest(x.indclass::oid[]) k(o) \
                                  JOIN pg_opclass oc ON oc.oid = k.o WHERE NOT oc.opcdefault) \
                       OR EXISTS (SELECT 1 FROM unnest(x.indkey::int2[], x.indcollation::oid[]) k(n, o) \
                                  JOIN pg_attribute ka ON ka.attrelid = x.indrelid AND ka.attnum = k.n \
                                  WHERE k.o <> ka.attcollation) \
                     THEN '1' ELSE '' END, \
                     CASE WHEN EXISTS (SELECT 1 FROM pg_constraint u WHERE u.conindid = x.indexrelid \
                                       AND u.conrelid = x.indrelid AND u.contype IN ('u', 'x')) \
                     THEN '1' ELSE '' END \
                     FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid \
                     JOIN pg_am m ON m.oid = i.relam \
                     WHERE x.indrelid = {oid} AND NOT x.indisprimary ORDER BY i.relname",
                    names("x.indrelid", "x.indkey::int2[]"),
                ),
            ]
        }
    }
}

/// La tabla, con las filas de [`table_queries`]. `None` si no esta.
pub fn read_table(
    dialect: Dialect,
    schema: &str,
    table: &str,
    results: &[Rows],
) -> Option<TableDraft> {
    if results.len() != 4 || results[1].is_empty() {
        return None;
    }
    let mut draft = TableDraft {
        schema: schema.into(),
        name: table.into(),
        origin: table.into(),
        ..TableDraft::default()
    };
    match dialect.definition().tables.catalog {
        Catalog::ShowCreate => read_show_create(&mut draft, results)?,
        Catalog::PgCatalog => read_pg(&mut draft, results),
    }
    Some(draft)
}

fn cell(row: &[Option<String>], at: usize) -> String {
    row.get(at).cloned().flatten().unwrap_or_default()
}

/// Un trozo de una linea de `SHOW CREATE TABLE`, con donde empieza y termina.
struct Token<'a> {
    text: &'a str,
    start: usize,
    end: usize,
}

/// Palabras, cadenas, nombres entre comillas, grupos entre parentesis y
/// comentarios. La coma que cierra la linea no cuenta.
fn tokens(line: &str) -> Vec<Token<'_>> {
    let bytes = line.as_bytes();
    let mut out = Vec::new();
    let mut at = 0;
    // El final de la cadena o nombre que abre en `from`.
    let quoted = |from: usize| {
        let quote = bytes[from];
        let mut at = from + 1;
        while at < bytes.len() {
            if bytes[at] == b'\\' && quote == b'\'' {
                at += 2;
            } else if bytes[at] == quote {
                if bytes.get(at + 1) == Some(&quote) {
                    at += 2;
                } else {
                    return at + 1;
                }
            } else {
                at += 1;
            }
        }
        bytes.len()
    };
    while at < bytes.len() {
        let start = at;
        match bytes[at] {
            b' ' | b',' => {
                at += 1;
                continue;
            }
            b'\'' | b'`' => at = quoted(at),
            b'(' => {
                let mut depth = 0;
                while at < bytes.len() {
                    match bytes[at] {
                        b'\'' | b'`' => {
                            at = quoted(at);
                            continue;
                        }
                        b'(' => depth += 1,
                        b')' => depth -= 1,
                        _ => {}
                    }
                    at += 1;
                    if depth == 0 {
                        break;
                    }
                }
            }
            b'/' if bytes.get(at + 1) == Some(&b'*') => {
                at = line[at..]
                    .find("*/")
                    .map_or(bytes.len(), |end| at + end + 2);
            }
            _ => {
                while at < bytes.len() && !matches!(bytes[at], b' ' | b',' | b'\'' | b'(' | b'`') {
                    at += 1;
                }
            }
        }
        let at_end = at.min(bytes.len());
        out.push(Token {
            text: &line[start..at_end],
            start,
            end: at_end,
        });
    }
    out
}

/// `` `a``b` `` -> `` a`b ``.
fn unquote_name(text: &str) -> String {
    text.strip_prefix('`')
        .and_then(|inner| inner.strip_suffix('`'))
        .unwrap_or(text)
        .replace("``", "`")
}

/// El valor de una cadena como la escribe `SHOW CREATE TABLE`.
fn unquote_text(text: &str) -> Option<String> {
    let inner = text.strip_prefix('\'')?.strip_suffix('\'')?;
    let mut out = String::new();
    let mut characters = inner.chars();
    while let Some(character) = characters.next() {
        match character {
            '\\' => out.push(match characters.next()? {
                'n' => '\n',
                'r' => '\r',
                't' => '\t',
                '0' => '\0',
                other => other,
            }),
            '\'' => {
                characters.next();
                out.push('\'');
            }
            other => out.push(other),
        }
    }
    Some(out)
}

/// Lo que el formulario muestra de un `DEFAULT` escrito por el servidor.
fn shown_default(sql: &str) -> DraftDefault {
    if sql.eq_ignore_ascii_case("NULL") {
        DraftDefault::Null
    } else if let Some(value) = unquote_text(sql) {
        DraftDefault::Literal(value)
    } else if is_plain_number(sql) {
        DraftDefault::Literal(sql.into())
    } else {
        DraftDefault::Expression(sql.into())
    }
}

/// Lo que dice la linea de una columna despues del nombre: su `DEFAULT`, y si
/// trae algo que no se sabe volver a escribir.
fn column_clauses(line: &str) -> (String, bool) {
    let tokens = tokens(line);
    let word = |at: usize| {
        tokens
            .get(at)
            .map(|token| token.text.to_ascii_uppercase())
            .unwrap_or_default()
    };
    // Nombre, tipo y su tamaño o valores.
    let mut at = 2;
    if tokens
        .get(at)
        .is_some_and(|token| token.text.starts_with('('))
    {
        at += 1;
    }
    // El final de un valor: lo pegado a el (`b'0'`, `CURRENT_TIMESTAMP(6)`).
    let value_end = |from: usize| {
        let mut end = from + 1;
        while end < tokens.len() && tokens[end].start == tokens[end - 1].end {
            end += 1;
        }
        end
    };
    let mut default = String::new();
    while at < tokens.len() {
        at = match word(at).as_str() {
            "UNSIGNED" | "NULL" | "AUTO_INCREMENT" => at + 1,
            "NOT" if word(at + 1) == "NULL" => at + 2,
            "CHARACTER" if word(at + 1) == "SET" => at + 3,
            "COLLATE" | "COMMENT" => at + 2,
            "ON" if word(at + 1) == "UPDATE" => value_end(at + 2),
            "DEFAULT" if at + 1 < tokens.len() => {
                let end = value_end(at + 1);
                default = line[tokens[at + 1].start..tokens[end - 1].end].to_string();
                end
            }
            _ => return (default, true),
        };
    }
    (default, false)
}

/// `KEY nombre (columnas)` de `SHOW CREATE TABLE`. `locked` si lleva prefijo,
/// expresion, orden descendente u opciones que no se reescriben.
fn key_line(line: &str) -> Option<(bool, DraftIndex)> {
    let tokens = tokens(line);
    let word = |at: usize| {
        tokens
            .get(at)
            .map(|token| token.text.to_ascii_uppercase())
            .unwrap_or_default()
    };
    let (primary, unique, special, mut at) = match word(0).as_str() {
        "PRIMARY" => (true, true, false, 2),
        "UNIQUE" => (false, true, false, 2),
        "KEY" => (false, false, false, 1),
        "FULLTEXT" | "SPATIAL" => (false, false, true, 2),
        _ => return None,
    };
    let name = if primary {
        "PRIMARY".to_string()
    } else {
        at += 1;
        unquote_name(tokens.get(at - 1)?.text)
    };
    let group = tokens.get(at)?.text.strip_prefix('(')?.strip_suffix(')')?;
    let mut columns = Vec::new();
    let mut locked = special;
    for part in self::tokens(group) {
        if part.text.starts_with('`') {
            columns.push(unquote_name(part.text));
        } else {
            locked = true;
        }
    }
    // Despues de las columnas solo se admite `USING BTREE`.
    let rest: Vec<String> = (at + 1..tokens.len()).map(word).collect();
    locked |= !(rest.is_empty() || rest == ["USING", "BTREE"]);
    Some((
        primary,
        DraftIndex {
            origin: name.clone(),
            name,
            columns,
            unique,
            locked,
            constraint: false,
        },
    ))
}

fn read_show_create(draft: &mut TableDraft, results: &[Rows]) -> Option<()> {
    let [tables, columns, create, foreign_keys] = results else {
        return None;
    };
    let table = tables.first()?;
    let table_collation = cell(table, 2);
    draft.comment = cell(table, 0);
    draft.storage_engine = cell(table, 1);
    draft.collation = table_collation.clone();
    let ddl = cell(create.first()?, 1);
    let lines: Vec<&str> = ddl.lines().map(str::trim).collect();

    for row in columns {
        let name = cell(row, 0);
        let column_type = cell(row, 1);
        let extra = cell(row, 3).to_ascii_lowercase();
        let line = lines.iter().find(|line| {
            line.starts_with('`')
                && tokens(line).first().map(|t| unquote_name(t.text)) == Some(name.clone())
        })?;
        let (default_sql, unknown) = column_clauses(line);
        // Solo despues del tipo: un valor de ENUM puede decir «unsigned».
        let split = column_type.rfind(')').map_or(0, |at| at + 1);
        let (kind, attributes) = column_type.split_at(split);
        let unsigned = attributes.contains(" unsigned");
        let collation = cell(row, 5);
        draft.columns.push(DraftColumn {
            origin: name.clone(),
            name,
            data_type: format!("{kind}{}", attributes.replace(" unsigned", "")),
            unsigned,
            not_null: cell(row, 2) == "NO",
            auto_number: extra.contains("auto_increment"),
            default: if default_sql.is_empty() {
                DraftDefault::None
            } else {
                shown_default(&default_sql)
            },
            default_sql,
            comment: cell(row, 4),
            collation: if collation == table_collation {
                String::new()
            } else {
                collation
            },
            on_update_timestamp: extra.contains("on update"),
            primary_key: false,
            locked: unknown || attributes.contains("zerofill"),
        });
    }

    for (primary, index) in lines.iter().filter_map(|line| key_line(line)) {
        if primary {
            for column in &mut draft.columns {
                column.primary_key = index.columns.contains(&column.name);
            }
            draft.primary_key_name = index.name;
        } else {
            draft.indexes.push(index);
        }
    }

    for row in foreign_keys {
        let name = cell(row, 0);
        match draft.foreign_keys.last_mut().filter(|key| key.name == name) {
            Some(key) => {
                key.columns.push(cell(row, 1));
                key.ref_columns.push(cell(row, 4));
            }
            None => draft.foreign_keys.push(DraftForeignKey {
                origin: name.clone(),
                name,
                columns: vec![cell(row, 1)],
                ref_schema: cell(row, 2),
                ref_table: cell(row, 3),
                ref_columns: vec![cell(row, 4)],
                on_delete: cell(row, 5),
                on_update: cell(row, 6),
                locked: false,
            }),
        }
    }
    Some(())
}

/// Un `DEFAULT` de Postgres: `'a'::character varying` es el literal `a`.
fn pg_default(sql: &str) -> DraftDefault {
    let quoted = sql.rsplit_once("::").and_then(|(value, kind)| {
        let plain = kind
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || " _(),".contains(c));
        let inner = value.strip_prefix('\'')?.strip_suffix('\'')?;
        (plain && !inner.replace("''", "").contains('\'')).then(|| inner.replace("''", "'"))
    });
    match quoted {
        Some(value) => DraftDefault::Literal(value),
        None => shown_default(sql),
    }
}

fn action(code: &str) -> String {
    match code {
        "r" => "RESTRICT",
        "c" => "CASCADE",
        "n" => "SET NULL",
        "d" => "SET DEFAULT",
        _ => "NO ACTION",
    }
    .into()
}

fn split(value: &str) -> Vec<String> {
    value.split(UNIT).map(String::from).collect()
}

fn read_pg(draft: &mut TableDraft, results: &[Rows]) {
    let [tables, columns, constraints, indexes] = results else {
        return;
    };
    draft.comment = tables.first().map(|row| cell(row, 0)).unwrap_or_default();
    for row in columns {
        let name = cell(row, 0);
        let generated = !cell(row, 4).is_empty();
        let identity = cell(row, 3);
        let default_sql = cell(row, 5);
        draft.columns.push(DraftColumn {
            origin: name.clone(),
            name,
            data_type: cell(row, 1),
            not_null: !cell(row, 2).is_empty(),
            auto_number: !identity.is_empty(),
            default: if default_sql.is_empty() {
                DraftDefault::None
            } else {
                pg_default(&default_sql)
            },
            default_sql,
            comment: cell(row, 6),
            collation: cell(row, 7),
            // `GENERATED ALWAYS` no se distingue en el formulario: se conserva.
            locked: generated || identity == "a",
            ..DraftColumn::default()
        });
    }
    for row in constraints {
        let name = cell(row, 0);
        let columns = split(&cell(row, 2));
        if cell(row, 1) == "p" {
            for column in &mut draft.columns {
                column.primary_key = columns.contains(&column.name);
            }
            draft.primary_key_name = name;
        } else {
            draft.foreign_keys.push(DraftForeignKey {
                origin: name.clone(),
                name,
                columns,
                ref_schema: cell(row, 3),
                ref_table: cell(row, 4),
                ref_columns: split(&cell(row, 5)),
                on_delete: action(&cell(row, 6)),
                on_update: action(&cell(row, 7)),
                locked: !cell(row, 8).is_empty(),
            });
        }
    }
    for row in indexes {
        let name = cell(row, 0);
        let columns = cell(row, 2);
        draft.indexes.push(DraftIndex {
            origin: name.clone(),
            name,
            unique: !cell(row, 1).is_empty(),
            // Un index de expresion no tiene nombres de columna.
            columns: if columns.is_empty() {
                Vec::new()
            } else {
                split(&columns)
            },
            locked: !cell(row, 3).is_empty() || columns.is_empty(),
            constraint: !cell(row, 4).is_empty(),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_column_line_gives_its_default_as_written() {
        for (line, default, locked) in [
            ("`a` int NOT NULL DEFAULT '0',", "'0'", false),
            (
                "`a` varchar(9) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT 'it''s, (x)' COMMENT 'DEFAULT 1',",
                "'it''s, (x)'",
                false,
            ),
            (
                "`a` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),",
                "CURRENT_TIMESTAMP(6)",
                false,
            ),
            ("`a` bit(1) DEFAULT b'0',", "b'0'", false),
            ("`a` char(36) DEFAULT (uuid()),", "(uuid())", false),
            ("`a` int GENERATED ALWAYS AS ((`b` + 1)) STORED,", "", true),
            ("`a` int DEFAULT NULL /*!80023 INVISIBLE */,", "NULL", true),
            ("`a` longtext CHECK (json_valid(`a`)),", "", true),
        ] {
            assert_eq!(
                column_clauses(line),
                (default.to_string(), locked),
                "{line}"
            );
        }
    }

    #[test]
    fn an_index_with_something_extra_is_locked() {
        let plain = key_line("UNIQUE KEY `ix` (`a`,`b`) USING BTREE,")
            .unwrap()
            .1;
        assert_eq!((plain.columns.len(), plain.locked), (2, false));
        for line in [
            "KEY `ix` (`a`(10)),",
            "KEY `ix` (`a` DESC),",
            "FULLTEXT KEY `ix` (`a`),",
            "KEY `ix` (`a`) COMMENT 'x',",
        ] {
            assert!(key_line(line).unwrap().1.locked, "{line}");
        }
    }

    #[test]
    fn a_postgres_default_with_a_cast_is_a_literal() {
        assert_eq!(
            pg_default("'it''s'::character varying"),
            DraftDefault::Literal("it's".into())
        );
        assert_eq!(
            pg_default("nextval('a_seq'::regclass)"),
            DraftDefault::Expression("nextval('a_seq'::regclass)".into())
        );
    }
}
