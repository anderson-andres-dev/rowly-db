//! MySQL. MariaDB parte de estas mismas listas (dialects/mariadb.rs).

use super::{CliClient, DoBlocks, EngineDefinition, ExactText, InsertDefaults, RoutineBodies};
use crate::object_source::SourceRules;
use crate::table_design::{AutoNumber, Catalog, TableRules};

pub const DEFINITION: EngineDefinition = EngineDefinition {
    id: "mysql",
    parser: || Box::new(sqlparser::dialect::MySqlDialect {}),
    statement_starters: STARTERS,
    unparsed_syntax: &[UNPARSED],
    unparsed_writes: UNPARSED_WRITES,
    side_effect_functions: SIDE_EFFECT_FUNCTIONS,
    read_only_error: "1792",
    denied_errors: DENIED_ERRORS,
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
    tables: TABLES,
    sources: SourceRules {
        replaces: false,
        routine_privilege: "SHOW_ROUTINE",
        routine_privilege_since: &[8, 0, 20],
        older_routine_privilege: "SELECT ON mysql.proc",
        renames_routines: false,
        cuts_names_at: None,
    },
    lines: include_str!("../../../../support/mysql.json"),
    cli_client: CliClient {
        programs: &["mysql"],
        args: CLI_ARGS,
        password_env: "MYSQL_PWD",
        ask_password: &["-p"],
    },
};

/// Sobre una tabla, una columna, una base, un privilegio global o una rutina.
pub(super) const DENIED_ERRORS: &[&str] = &["1142", "1143", "1044", "1227", "1370"];

pub(super) const STATEMENT_ERRORS: &[(&str, &str)] = &[
    ("1064", "There is a syntax error."),
    ("1146", "That table does not exist."),
    ("1051", "That table does not exist."),
    ("1109", "That table is not in the statement."),
    ("1049", "That database does not exist."),
    ("1046", "Qualify the table with its database."),
    ("1054", "That column does not exist."),
    ("1052", "A column name is ambiguous. Qualify it."),
    ("1066", "A table alias is repeated."),
    ("1248", "A derived table needs an alias."),
    (
        "1055",
        "A column must be in GROUP BY or inside an aggregate.",
    ),
    (
        "1140",
        "A column must be in GROUP BY or inside an aggregate.",
    ),
    ("1111", "An aggregate is used where it is not allowed."),
    (
        "1222",
        "The SELECTs of a UNION have different column counts.",
    ),
    ("1241", "A subquery returns more than one column."),
    ("1305", "That function does not exist."),
    ("1582", "A function has the wrong number of arguments."),
    (
        "3065",
        "ORDER BY refers to something not in the DISTINCT list.",
    ),
    ("1142", "The database user has no permission for that."),
    ("1143", "The database user has no permission for that."),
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

/// Comprobado contra MySQL 8.4 (`crates/server-tests`, `table_design`).
pub(super) const TABLES: TableRules = TableRules {
    types: &[
        "int",
        "bigint",
        "smallint",
        "tinyint(1)",
        "varchar(100)",
        "char(10)",
        "text",
        "longtext",
        "decimal(12,2)",
        "double",
        "date",
        "datetime",
        "timestamp",
        "time",
        "json",
        "blob",
        "enum('a','b')",
    ],
    synonyms: SYNONYMS,
    auto_number: AutoNumber::Increment,
    unsigned: true,
    on_update_timestamp: true,
    actions: &["RESTRICT", "CASCADE", "SET NULL", "NO ACTION"],
    collations: &[
        "utf8mb4_general_ci",
        "utf8mb4_unicode_ci",
        "utf8mb4_bin",
        "latin1_swedish_ci",
    ],
    collatable: &[
        "char",
        "varchar",
        "tinytext",
        "text",
        "mediumtext",
        "longtext",
        "enum",
        "set",
    ],
    storage_engines: &["InnoDB", "MyISAM"],
    ignore_foreign_keys: &["MyISAM"],
    no_key: BLOBS_AND_JSON,
    no_index: BLOBS_AND_JSON,
    literal_default_as_expression: BLOBS_AND_JSON,
    parenthesize_expressions: true,
    strict_foreign_keys: true,
    foreign_key_names_per_schema: true,
    inline_definitions: true,
    columns_ignore_case: true,
    catalog: Catalog::ShowCreate,
    redefines_columns: true,
    transactional_ddl: false,
    uuid_expression: "uuid()",
};

pub(super) const BLOBS_AND_JSON: &[&str] = &[
    "tinytext",
    "text",
    "mediumtext",
    "longtext",
    "tinyblob",
    "blob",
    "mediumblob",
    "longblob",
    "json",
];

pub(super) const SYNONYMS: &[(&str, &str)] = &[
    ("integer", "int"),
    ("boolean", "tinyint"),
    ("bool", "tinyint"),
    ("numeric", "decimal"),
    ("character", "char"),
    ("character varying", "varchar"),
];
