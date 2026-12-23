//! MySQL. MariaDB parte de estas mismas listas (dialects/mariadb.rs).

use super::{CliClient, DoBlocks, EngineDefinition, ExactText, InsertDefaults, RoutineBodies};

pub const DEFINITION: EngineDefinition = EngineDefinition {
    id: "mysql",
    parser: || Box::new(sqlparser::dialect::MySqlDialect {}),
    statement_starters: STARTERS,
    unparsed_syntax: &[UNPARSED],
    unparsed_writes: UNPARSED_WRITES,
    side_effect_functions: SIDE_EFFECT_FUNCTIONS,
    read_only_error: "1792",
    statement_errors: STATEMENT_ERRORS,
    system_tables: &["DUAL"],
    system_table_prefixes: &[],
    folds_unquoted_to_lowercase: false,
    backslash_escapes: true,
    identifier_quote: '`',
    insert_defaults: InsertDefaults::EmptyValues,
    executable_comments: &["/*!"],
    routine_kinds: ROUTINE_KINDS,
    routine_bodies: RoutineBodies::Block,
    do_blocks: DoBlocks::Expression,
    select_into_variable_lists: true,
    sql_mode_query: Some(SQL_MODE_QUERY),
    exact_text: EXACT_TEXT,
    lines: include_str!("../../../../support/mysql.json"),
    cli_client: CliClient {
        programs: &["mysql"],
        args: CLI_ARGS,
        password_env: "MYSQL_PWD",
    },
};

// Base, tabla, columna, alias, funcion o agrupacion que no estan bien, y
// permisos sobre ellas.
pub(super) const STATEMENT_ERRORS: &[&str] = &[
    "1046", "1049", "1051", "1052", "1054", "1055", "1056", "1060", "1064", "1066", "1109", "1111",
    "1140", "1142", "1143", "1146", "1222", "1241", "1247", "1248", "1305", "1318", "1582", "3065",
];

// `sys_*`: las de lib_mysqludf_sys. Los candados con nombre los suelta la
// conexion al cerrarse, pero mientras tanto frenan a otros.
pub(super) const SIDE_EFFECT_FUNCTIONS: &[&str] = &[
    "load_file",
    "sys_*",
    "get_lock",
    "release_lock",
    "release_all_locks",
    "master_pos_wait",
    "source_pos_wait",
    "wait_for_executed_gtid_set",
    "group_replication_*",
    "asynchronous_connection_failover_*",
];

// Por TCP, como la app: con `localhost` el cliente usaria el socket, que
// puede ser otro servidor (uno en Docker publica solo el puerto).
pub(super) const CLI_ARGS: &[&[&str]] = &[
    &["--protocol=TCP"],
    &["-h", "{host}"],
    &["-P", "{port}"],
    &["-u", "{user}"],
    &["{database}"],
];

pub(super) const ROUTINE_KINDS: &[&str] = &["PROCEDURE", "FUNCTION", "TRIGGER", "EVENT"];
pub(super) const SQL_MODE_QUERY: &str = "SELECT @@SESSION.sql_mode";
/// En utf8mb4 (lo que lee el driver) y como binario: la intercalacion de la
/// columna juntaria 'abc' con 'ABC' o 'ñu' con 'Ñu'.
pub(super) const EXACT_TEXT: ExactText = ExactText {
    template: "CAST(CONVERT({} USING utf8mb4) AS BINARY)",
    as_is: &[],
};

pub(super) const UNPARSED_WRITES: &[&[&str]] = &[
    &["DROP", "EVENT"],
    &["ALTER", "EVENT"],
    &["ALTER", "PROCEDURE"],
    &["ALTER", "FUNCTION"],
    &["GRANT", "EXECUTE"],
    &["REVOKE", "EXECUTE"],
    &["OPTIMIZE", "TABLE"],
    &["CHECK", "TABLE"],
    &["REPAIR", "TABLE"],
    &["DO"],
    &["HELP"],
];

pub(super) const STARTERS: &[&str] = &[
    "SELECT",
    "WITH",
    "INSERT",
    "REPLACE",
    "UPDATE",
    "DELETE",
    "CREATE",
    "ALTER",
    "DROP",
    "TRUNCATE",
    "RENAME",
    "SET",
    "SHOW",
    "USE",
    "LOAD",
    "PREPARE",
    "EXECUTE",
    "DEALLOCATE",
    "GRANT",
    "REVOKE",
    "CALL",
    "DO",
    "LOCK",
    "UNLOCK",
    "FLUSH",
    "OPTIMIZE",
    "ANALYZE",
    "CHECK",
    "CHECKSUM",
    "REPAIR",
    "HELP",
    "EXPLAIN",
    "DESCRIBE",
    "DESC",
    "START",
    "BEGIN",
    "COMMIT",
    "ROLLBACK",
    "SAVEPOINT",
    "RELEASE",
    "XA",
    "KILL",
    "RESET",
    "PURGE",
    "TABLE",
    "VALUES",
    "HANDLER",
    "SIGNAL",
    "RESIGNAL",
    "INSTALL",
    "UNINSTALL",
    "CLONE",
    "IMPORT",
];

/// Tambien de MariaDB, que suma lo suyo.
pub(super) const UNPARSED: &[&[&str]] = &[
    // Operadores: `a MOD 2`, `a SOUNDS LIKE 'x'`.
    &["MOD"],
    &["SOUNDS", "LIKE"],
    // Modificadores del SELECT, que el parser toma por una columna.
    &["SQL_CALC_FOUND_ROWS"],
    &["SQL_NO_CACHE"],
    &["SQL_CACHE"],
    &["SQL_BUFFER_RESULT"],
    &["SQL_SMALL_RESULT"],
    &["SQL_BIG_RESULT"],
    &["HIGH_PRIORITY"],
    &["STRAIGHT_JOIN"],
    &["DISTINCTROW"],
    // `BINARY a`: tambien lo lee como una columna.
    &["BINARY"],
    &["WITH", "ROLLUP"],
    &["LOCK", "IN", "SHARE", "MODE"],
    &["INTO", "OUTFILE"],
    &["INTO", "DUMPFILE"],
    &["PREPARE"],
    &["LOAD", "DATA"],
    &["CREATE", "USER"],
    // DDL: modificadores numericos, particiones, opciones de tabla, indices.
    &["DECIMAL", "...", "UNSIGNED"],
    &["DEC", "...", "UNSIGNED"],
    &["NUMERIC", "...", "UNSIGNED"],
    &["FLOAT", "...", "UNSIGNED"],
    &["DOUBLE", "...", "UNSIGNED"],
    &["REAL", "...", "UNSIGNED"],
    &["ZEROFILL"],
    &["PARTITION", "BY", "RANGE"],
    &["PARTITION", "BY", "LIST"],
    &["PARTITION", "BY", "HASH"],
    &["PARTITION", "BY", "KEY"],
    &["PARTITION", "BY", "LINEAR"],
    &["ALTER", "TABLE", "...", "ENGINE"],
    &["ALTER", "TABLE", "...", "AUTO_INCREMENT"],
    &["ALTER", "TABLE", "...", "ROW_FORMAT"],
    &["ALTER", "TABLE", "...", "CHARSET"],
    &["DROP", "INDEX"],
    &["DROP", "KEY"],
    &["DROP", "FOREIGN", "KEY"],
    &["DROP", "PRIMARY", "KEY"],
    &["CREATE", "FULLTEXT"],
    &["CREATE", "SPATIAL"],
    &["CHECK", "OPTION"],
    // Sentencias de sesion y administracion.
    &["WITH", "CONSISTENT", "SNAPSHOT"],
    &["SET", "...", ":="],
    &["EXPLAIN", "FORMAT"],
    &["FULL", "PROCESSLIST"],
    &["LOCK", "TABLES"],
    &["UNLOCK", "TABLES"],
    // UPDATE de una tabla con ORDER BY o LIMIT.
    &["UPDATE", "...", "ORDER", "BY"],
    &["UPDATE", "...", "LIMIT"],
];
