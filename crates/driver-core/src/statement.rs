//! Que se sabe de una sentencia con solo mirar su texto, para no preguntarle
//! antes al servidor que devuelve: es un viaje mas en cada una.
//!
//! Preguntar (preparar) tambien impide que un texto con dos sentencias corra
//! entero. Por eso solo se salta sin ningun `;` dentro, ni en un texto ni en un
//! comentario: sin el no hay segunda sentencia posible en ningun servidor.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StatementShape {
    /// Una orden que no devuelve filas (`UPDATE`, `SET`, `BEGIN`, DDL).
    Command,
    /// Filas que describe el propio servidor (`SHOW`, `EXPLAIN`): pocas, y no
    /// hay que limitarlas.
    Listing,
    /// Hay que preguntarle al servidor.
    Unknown,
}

const COMMANDS: [&str; 20] = [
    "ALTER",
    "BEGIN",
    "COMMENT",
    "COMMIT",
    "CREATE",
    "DROP",
    "GRANT",
    "LOCK",
    "RELEASE",
    "RENAME",
    "RESET",
    "REVOKE",
    "ROLLBACK",
    "SAVEPOINT",
    "SET",
    "START",
    "TRUNCATE",
    "UNLOCK",
    "USE",
    "END",
];

/// Con `RETURNING` devuelven filas.
const CHANGES: [&str; 4] = ["DELETE", "INSERT", "REPLACE", "UPDATE"];

const LISTINGS: [&str; 4] = ["DESC", "DESCRIBE", "EXPLAIN", "SHOW"];

pub fn statement_shape(sql: &str) -> StatementShape {
    let sql = sql.trim();
    let sql = sql.strip_suffix(';').unwrap_or(sql);
    if sql.contains(';') {
        return StatementShape::Unknown;
    }
    let mut words = sql.split_ascii_whitespace();
    let first = words.next().unwrap_or_default();
    let second = words.next().unwrap_or_default();
    // Un comentario en medio, o pegado, puede tapar la palabra que decide.
    if ["/*", "--", "#"].iter().any(|mark| second.contains(mark)) {
        return StatementShape::Unknown;
    }
    let is = |list: &[&str]| list.iter().any(|word| first.eq_ignore_ascii_case(word));
    if is(&COMMANDS) {
        // MariaDB: `SET STATEMENT variable = valor FOR SELECT ...`.
        if first.eq_ignore_ascii_case("SET") && second.eq_ignore_ascii_case("STATEMENT") {
            return StatementShape::Unknown;
        }
        return StatementShape::Command;
    }
    if is(&CHANGES) && !contains_ignoring_case(sql, b"RETURNING") {
        return StatementShape::Command;
    }
    // Los registros binarios pueden ser enormes: con el limite de siempre.
    let logs = ["BINLOG", "RELAYLOG"]
        .iter()
        .any(|word| second.eq_ignore_ascii_case(word));
    if is(&LISTINGS) && !logs {
        return StatementShape::Listing;
    }
    StatementShape::Unknown
}

fn contains_ignoring_case(text: &str, word: &[u8]) -> bool {
    text.as_bytes()
        .windows(word.len())
        .any(|part| part.eq_ignore_ascii_case(word))
}

#[cfg(test)]
mod tests {
    use super::*;
    use StatementShape::*;

    #[test]
    fn commands_and_listings_are_known_by_their_text() {
        for sql in [
            "BEGIN",
            "  commit ;\n",
            "SET @a = 1",
            "UPDATE t SET a = 1 WHERE id = 2",
            "insert into t values (1)",
            "CREATE TABLE t (id INT)",
        ] {
            assert_eq!(statement_shape(sql), Command, "{sql}");
        }
        for sql in ["SHOW TABLES;", "explain select 1", "DESC t"] {
            assert_eq!(statement_shape(sql), Listing, "{sql}");
        }
    }

    #[test]
    fn whatever_may_return_rows_is_asked_to_the_server() {
        for sql in [
            "",
            "SELECT 1",
            "WITH x AS (SELECT 1) UPDATE t SET a = 1",
            "CALL p()",
            "/* nota */ UPDATE t SET a = 1",
            "DELETE FROM t RETURNING id",
            "DELETE FROM t returning(id)",
            "SET STATEMENT max_statement_time = 1 FOR SELECT 1",
            "SET /*nota*/ STATEMENT max_statement_time=1 FOR SELECT 1 AS n WHERE 0",
            "SET/*nota*/ STATEMENT max_statement_time=1 FOR SELECT 1",
            "SET -- nota\nSTATEMENT max_statement_time=1 FOR SELECT 1",
            "SHOW BINLOG EVENTS",
            "SHOW /*nota*/ BINLOG EVENTS",
            "SET STATEMENT/*nota*/ max_statement_time=1 FOR SELECT 1",
            "SHOW BINLOG/*nota*/ EVENTS",
        ] {
            assert_eq!(statement_shape(sql), Unknown, "{sql}");
        }
    }

    /// Dos sentencias en un texto nunca se saltan la preparacion, que es lo que
    /// impide que corran las dos.
    #[test]
    fn a_text_that_could_hold_two_statements_is_never_run_unasked() {
        for sql in [
            "BEGIN; DROP TABLE t",
            "UPDATE t SET a = 1;;",
            "SET a = ';'",
            "UPDATE t SET a = 1 -- ; DROP TABLE t",
            "SHOW TABLES; DROP TABLE t;",
        ] {
            assert_eq!(statement_shape(sql), Unknown, "{sql}");
        }
    }
}
