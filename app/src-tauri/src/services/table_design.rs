//! El diseñador de tablas: lo que el formulario puede ofrecer, lo que el
//! servidor rechazaria y el SQL. Las reglas son del motor
//! (`khipu_engine::table_design`); aqui se les da lo cargado del catalogo y
//! los avisos pasan a claves de la interfaz.

use khipu_driver_core::{
    DbConnector, Message, QueryExecutionOptions, QueryExecutionResult, SchemaObjects,
    TransactionStatement,
};
use khipu_engine::Dialect;
use khipu_engine::table_design::{
    ColumnOptions, KeyColumn, Problem, ProblemKind, ReferenceKey, TableDraft, alter_problems,
    alter_statements, column_options, create_statements, problems, read_table, table_queries,
};
use serde::Serialize;
use std::collections::BTreeMap;

/// Lo que el formulario ofrece con este motor, sin mirar el borrador.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DesignRules {
    types: &'static [&'static str],
    /// La palabra del motor: `AUTO_INCREMENT` o `IDENTITY`.
    auto_number: &'static str,
    actions: &'static [&'static str],
    collations: &'static [&'static str],
    storage_engines: &'static [&'static str],
    /// Las columnas que ya existen se pueden cambiar de sitio.
    reorder: bool,
    /// Si no, un fallo a mitad deja aplicado lo anterior.
    transactional: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DesignProblem {
    message: Message,
    column: Option<usize>,
    foreign_key: Option<usize>,
    index: Option<usize>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Design {
    rules: DesignRules,
    keys: Vec<ReferenceKey>,
    columns: Vec<ColumnOptions>,
    problems: Vec<DesignProblem>,
    statements: Vec<String>,
}

/// Las `PRIMARY KEY` y `UNIQUE` de las tablas cargadas.
pub(crate) fn reference_keys(schemas: &BTreeMap<String, SchemaObjects>) -> Vec<ReferenceKey> {
    schemas
        .values()
        .flat_map(|objects| &objects.tables)
        .flat_map(|table| {
            table.keys.iter().filter_map(|key| {
                let columns = key
                    .columns
                    .iter()
                    .map(|name| {
                        table
                            .columns
                            .iter()
                            .find(|c| c.name == *name)
                            .map(|c| KeyColumn {
                                name: c.name.clone(),
                                data_type: c.data_type.clone(),
                            })
                    })
                    .collect::<Option<Vec<_>>>()?;
                Some(ReferenceKey {
                    schema: table.schema.clone(),
                    table: table.name.clone(),
                    columns,
                })
            })
        })
        .collect()
}

fn message(problem: &Problem) -> Message {
    use ProblemKind as Kind;
    let message = match problem.kind {
        Kind::TableUnnamed => Message::key("design.tableUnnamed"),
        Kind::NoColumns => Message::key("design.noColumns"),
        Kind::Semicolon => Message::key("design.semicolon"),
        Kind::ForeignKeyNeedsIndex => Message::key("design.foreignKeyNeedsIndex"),
        Kind::LockedColumnMoved => Message::key("design.lockedColumnMoved"),
        Kind::ColumnUnnamed => Message::key("design.columnUnnamed"),
        Kind::ColumnRepeated => Message::key("design.columnRepeated"),
        Kind::ColumnUntyped => Message::key("design.columnUntyped"),
        Kind::TypeNeedsLength => Message::key("design.typeNeedsLength"),
        Kind::AutoNumberNeedsKey => Message::key("design.autoNumberNeedsKey"),
        Kind::AutoNumberRepeated => Message::key("design.autoNumberRepeated"),
        Kind::TypeNotKeyable => Message::key("design.typeNotKeyable"),
        Kind::DefaultNotNumeric => Message::key("design.defaultNotNumeric"),
        Kind::DefaultNullNotNull => Message::key("design.defaultNullNotNull"),
        Kind::ForeignKeyIncomplete => Message::key("design.foreignKeyIncomplete"),
        Kind::ForeignKeyIgnored => Message::key("design.foreignKeyIgnored"),
        Kind::ForeignKeyNotUnique => Message::key("design.foreignKeyNotUnique"),
        Kind::ForeignKeyTypes => Message::key("design.foreignKeyTypes"),
        Kind::ForeignKeySetNull => Message::key("design.foreignKeySetNull"),
        Kind::ForeignKeyRepeated => Message::key("design.foreignKeyRepeated"),
        Kind::IndexEmpty => Message::key("design.indexEmpty"),
        Kind::IndexUnnamed => Message::key("design.indexUnnamed"),
        Kind::IndexRepeated => Message::key("design.indexRepeated"),
        Kind::TypeNotIndexable => Message::key("design.typeNotIndexable"),
    };
    problem
        .params
        .iter()
        .fold(message, |message, (name, value)| message.with(name, value))
}

/// La tabla como esta en el servidor ahora mismo.
pub(crate) async fn load(
    connector: &dyn DbConnector,
    dialect: Dialect,
    backslash_escapes: bool,
    schema: &str,
    table: &str,
) -> Result<TableDraft, Message> {
    let mut results = Vec::new();
    for sql in table_queries(dialect, schema, table, backslash_escapes) {
        match connector
            .execute_query(&sql, QueryExecutionOptions::rows(10_000))
            .await
        {
            QueryExecutionResult::ResultSet { rows, .. } => results.push(rows),
            QueryExecutionResult::Error { message, .. } => return Err(message),
            _ => break,
        }
    }
    read_table(dialect, schema, table, &results)
        .ok_or_else(|| Message::key("design.tableGone").with("table", table))
}

fn found(
    dialect: Dialect,
    original: Option<&TableDraft>,
    draft: &TableDraft,
    keys: &[ReferenceKey],
) -> Vec<Problem> {
    match original {
        Some(original) => alter_problems(dialect, original, draft, keys),
        None => problems(dialect, draft, keys),
    }
}

fn written(
    dialect: Dialect,
    original: Option<&TableDraft>,
    draft: &TableDraft,
    backslash_escapes: bool,
) -> Vec<String> {
    match original {
        Some(original) => alter_statements(dialect, original, draft, backslash_escapes),
        None => create_statements(dialect, draft, backslash_escapes),
    }
}

pub(crate) fn design(
    dialect: Dialect,
    backslash_escapes: bool,
    schemas: &BTreeMap<String, SchemaObjects>,
    draft: &TableDraft,
    original: Option<&TableDraft>,
) -> Design {
    let rules = &dialect.definition().tables;
    let keys = reference_keys(schemas);
    Design {
        rules: DesignRules {
            types: rules.types,
            auto_number: rules.auto_number.keyword(),
            actions: rules.actions,
            collations: rules.collations,
            storage_engines: rules.storage_engines,
            reorder: rules.redefines_columns,
            transactional: rules.transactional_ddl,
        },
        columns: column_options(dialect, draft, &keys),
        problems: found(dialect, original, draft, &keys)
            .iter()
            .map(|problem| DesignProblem {
                message: message(problem),
                column: problem.at.column,
                foreign_key: problem.at.foreign_key,
                index: problem.at.index,
            })
            .collect(),
        statements: written(dialect, original, draft, backslash_escapes),
        keys,
    }
}

/// Las sentencias que se van a ejecutar: se arman de nuevo aqui, y un borrador
/// con avisos no llega al servidor.
pub(crate) fn statements_to_apply(
    dialect: Dialect,
    backslash_escapes: bool,
    schemas: &BTreeMap<String, SchemaObjects>,
    draft: &TableDraft,
    original: Option<&TableDraft>,
) -> Result<Vec<TransactionStatement>, Message> {
    let keys = reference_keys(schemas);
    if let Some(problem) = found(dialect, original, draft, &keys).first() {
        return Err(message(problem));
    }
    Ok(written(dialect, original, draft, backslash_escapes)
        .into_iter()
        .map(|sql| TransactionStatement {
            sql,
            expect_one_row: false,
        })
        .collect())
}
