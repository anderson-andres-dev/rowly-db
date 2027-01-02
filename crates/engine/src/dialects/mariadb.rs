//! MariaDB: el SQL de MySQL mas lo propio. Comparte driver con MySQL, pero
//! es un motor con su identidad: donde difiere, lo dice aca.

use super::mysql;
use super::{CliClient, DoBlocks, EngineDefinition, InsertDefaults, RoutineBodies};
use crate::object_source::SourceRules;
use crate::table_design::TableRules;

pub const DEFINITION: EngineDefinition = EngineDefinition {
    id: "mariadb",
    parser: || Box::new(sqlparser::dialect::MySqlDialect {}),
    statement_starters: mysql::STARTERS,
    unparsed_syntax: &[mysql::UNPARSED, UNPARSED],
    unparsed_writes: mysql::UNPARSED_WRITES,
    side_effect_functions: mysql::SIDE_EFFECT_FUNCTIONS,
    read_only_error: "1792",
    denied_errors: mysql::DENIED_ERRORS,
    statement_errors: mysql::STATEMENT_ERRORS,
    system_tables: &["DUAL"],
    system_table_prefixes: &[],
    folds_unquoted_to_lowercase: false,
    backslash_escapes: true,
    identifier_quote: '`',
    insert_defaults: InsertDefaults::EmptyValues,
    // /*M! ... */ ejecuta solo en MariaDB.
    executable_comments: &["/*!", "/*M!"],
    routine_kinds: mysql::ROUTINE_KINDS,
    routine_bodies: RoutineBodies::Block,
    do_blocks: DoBlocks::Expression,
    select_into_variable_lists: true,
    sql_mode_query: Some(mysql::SQL_MODE_QUERY),
    exact_text: mysql::EXACT_TEXT,
    tables: TABLES,
    sources: SourceRules {
        replaces: true,
        routine_privilege: "SHOW CREATE ROUTINE",
        routine_privilege_since: &[11, 3],
        older_routine_privilege: "SELECT ON mysql.proc",
        renames_routines: false,
        cuts_names_at: None,
    },
    lines: include_str!("../../../../support/mariadb.json"),
    cli_client: CliClient {
        // MariaDB instala `mariadb` desde la 10.4; un cliente mas viejo, solo `mysql`.
        programs: &["mariadb", "mysql"],
        args: mysql::CLI_ARGS,
        password_env: "MYSQL_PWD",
        ask_password: &["-p"],
    },
};

const UNPARSED: &[&[&str]] = &[
    // ANALYZE SELECT ...: el plan con ejecucion de MariaDB (en MySQL es
    // EXPLAIN ANALYZE).
    &["ANALYZE", "SELECT"],
    &["ANALYZE", "FORMAT"],
    // Secuencias: SELECT NEXT VALUE FOR s (PREVIOUS VALUE igual).
    &["NEXT", "VALUE", "FOR"],
    &["PREVIOUS", "VALUE", "FOR"],
    // Tablas versionadas: FROM t FOR SYSTEM_TIME AS OF ...
    &["FOR", "SYSTEM_TIME"],
    // ALTER TABLE ... ADD/DROP COLUMN IF [NOT] EXISTS.
    &["COLUMN", "IF", "NOT", "EXISTS"],
    &["COLUMN", "IF", "EXISTS"],
];

/// Como MySQL, salvo lo que MariaDB 11.8 si admite.
const TABLES: TableRules = TableRules {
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
        "uuid",
        "blob",
        "enum('a','b')",
    ],
    // Indexa text y blob; la PRIMARY KEY, no.
    no_index: &[],
    literal_default_as_expression: &[],
    parenthesize_expressions: false,
    ..mysql::TABLES
};
