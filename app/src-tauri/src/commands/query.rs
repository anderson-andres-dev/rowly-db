//! Ejecutar SQL (el camino es services/query_execution.rs), analizar mientras
//! se escribe, cancelar y contar filas.

use crate::services::query_execution::{
    self, AGENT_LIMITS, ExecuteQueryResponse, Origin, PageRequest,
};
use crate::state::{AppState, Wanted, with_connection};
use khipu_driver_core::{
    DbConnector, IsolatedAccess, Message, QueryCancel, QueryExecutionOptions, QueryExecutionResult,
};
use khipu_engine::Dialect;
use khipu_engine::execution_guard::{
    DestructiveClassification, DestructiveStatement, GuardOptions, classify_sql_with,
};
use khipu_engine::pagination::{ColumnFilter, SortKey};
use khipu_engine::rewrite::OutputColumn;
use serde::Serialize;
use std::sync::Arc;
use tokio_util::sync::CancellationToken;
#[allow(clippy::too_many_arguments)] // Los argumentos del comando.
#[tauri::command]
pub async fn execute_query(
    connection: Option<u64>,
    sql: String,
    confirmed_statement: Option<DestructiveStatement>,
    page: Option<PageRequest>,
    execution_id: Option<String>,
    // La consola que la ejecuta: corre en su sesion.
    console: String,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<ExecuteQueryResponse, Message> {
    let origin = if page.as_ref().is_some_and(|page| page.isolated) {
        Origin::Read {
            wanted: Wanted::Connection(connection),
            limits: AGENT_LIMITS,
            execution_id,
        }
    } else {
        Origin::Manual {
            connection,
            console,
            confirmed: confirmed_statement,
            execution_id,
        }
    };
    Ok(query_execution::execute(&state, window.label(), &sql, page, origin).await)
}

/// Lo que se vuelve a leer del servidor sin que el usuario lo ejecute de nuevo
/// (contar filas, exportar): solo una lectura, y lo decide el guard con las
/// opciones de la sesion (NO_BACKSLASH_ESCAPES incluido), como en
/// execute_query. `Err`: el guard no lo pudo leer.
pub(crate) fn read_only(
    sql: &str,
    dialect: Dialect,
    production: bool,
    options: GuardOptions,
) -> Result<bool, Message> {
    match classify_sql_with(sql, dialect, production, options) {
        Ok(DestructiveClassification::NotDestructive) => {
            Ok(khipu_engine::pagination::is_read_only_query(sql, dialect))
        }
        Ok(DestructiveClassification::RequiresConfirmation(_)) => Ok(false),
        Err(error) => Err(error.to_string().into()),
    }
}

/// Una lectura derivada de un resultado, donde corrio el: la sesion de la
/// consola o, si es del agente (sin `session`), una conexion propia.
async fn read_again(
    connector: &dyn DbConnector,
    sql: &str,
    options: QueryExecutionOptions,
    session: Option<u64>,
) -> QueryExecutionResult {
    if let Some(session) = session {
        return connector
            .execute_query(sql, options.in_session(session))
            .await;
    }
    query_execution::isolated(
        connector,
        sql,
        IsolatedAccess::ReadOnly,
        options,
        AGENT_LIMITS.timeout,
        (&CancellationToken::new(), &QueryCancel::default()),
    )
    .await
}

/// What a script needs to know before running anything: for each
/// statement, whether it needs confirmation (same rules as `execute_query`)
/// or can't be analyzed at all. The frontend confirms them all at once and
/// then runs them one by one with `execute_query`, which checks each again.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StatementCheck {
    #[serde(skip_serializing_if = "Option::is_none")]
    confirmation: Option<DestructiveStatement>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[tauri::command(async)]
pub fn classify_statements(
    connection: Option<u64>,
    console: String,
    statements: Vec<String>,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<StatementCheck>, Message> {
    let (dialect, production, options) =
        with_connection(&window, &state, Wanted::Connection(connection), |active| {
            Ok((
                active.dialect,
                active.production,
                active.guard_options(Some(&console)),
            ))
        })?;
    Ok(statements
        .iter()
        .map(|statement| check_statement(statement, dialect, production, options))
        .collect())
}

pub(crate) fn check_statement(
    statement: &str,
    dialect: Dialect,
    production: bool,
    options: GuardOptions,
) -> StatementCheck {
    match classify_sql_with(statement.trim(), dialect, production, options) {
        Ok(DestructiveClassification::NotDestructive) => StatementCheck {
            confirmation: None,
            error: None,
        },
        Ok(DestructiveClassification::RequiresConfirmation(kind)) => StatementCheck {
            confirmation: Some(kind),
            error: None,
        },
        Err(error) => StatementCheck {
            confirmation: None,
            error: Some(error.to_string()),
        },
    }
}

/// Diagnostics while typing (khipu_engine::diagnostics): syntax, and names
/// checked against the loaded catalog. Never touches the database. One list
/// per statement, positions relative to it.
#[tauri::command(async)]
pub fn analyze_sql(
    statements: Vec<String>,
    // Lo que crea el documento (CREATE [TEMPORARY] TABLE/VIEW): ver
    // `CatalogView::created`.
    created: Option<Vec<String>>,
    // La generacion y el `schema_epoch` del contexto con que el editor arma
    // su cache (ConnectionEngineContext): si la conexion o sus schemas ya
    // cambiaron, el resultado se guardaria con la clave de otros.
    generation: u64,
    schema_epoch: u64,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<Vec<khipu_engine::diagnostics::Diagnostic>>, Message> {
    // Solo lo necesario bajo el candado (el catalogo es compartido: no se
    // copia); el analisis corre despues, sin bloquear execute_query.
    let (catalog, dialect, no_backslash_escapes, line, default_schema, loaded_schemas) =
        with_connection(&window, &state, Wanted::Generation(generation), |active| {
            let Some(context) = active
                .context_at(generation)
                .filter(|context| context.is_current(generation, schema_epoch))
            else {
                return Err(Message::key("analysisOutdated"));
            };
            Ok((
                Arc::clone(&active.catalog),
                active.dialect,
                context.session_mode.no_backslash_escapes,
                active.context.analysis_line(),
                active.default_schema.clone(),
                active.schemas.keys().cloned().collect::<Vec<_>>(),
            ))
        })?;
    // La linea con la instantanea de lineas que la conexion tomo al conectar.
    let line = line
        .as_ref()
        .and_then(|(lines, id)| lines.get(id).map(|line| (&**lines, line)));
    let view = khipu_engine::diagnostics::CatalogView {
        tables: &catalog.tables,
        loaded_schemas: loaded_schemas.iter().map(String::as_str).collect(),
        default_schema: &default_schema,
        created: created.iter().flatten().map(String::as_str).collect(),
    };
    Ok(statements
        .iter()
        .map(|statement| {
            khipu_engine::diagnostics::analyze_statement_with(
                statement,
                dialect,
                Some(&view),
                no_backslash_escapes,
                line,
            )
        })
        .collect())
}

/// Interrupts the query started with `execution_id` (see `execute_query`).
/// It then ends with the server's own error, which the frontend shows as
/// cancelled. Nothing to do if it already ended.
#[tauri::command]
pub async fn cancel_query(
    execution_id: String,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<(), Message> {
    let Some(running) = state.running_in(window.label(), &execution_id) else {
        return Ok(());
    };
    running
        .connector
        .cancel_query(&running.cancel)
        .await
        .map_err(|e| Message::from(e.to_string()))
}

/// Total rows `sql` would return, via `SELECT COUNT(*) FROM (...)`. Only
/// for statements `execute_query` can paginate. With `filters`, the rows
/// that pass them (the same rewrite `execute_query` pages).
#[allow(clippy::too_many_arguments)] // Los argumentos del comando.
#[tauri::command]
pub async fn count_query_rows(
    connection: Option<u64>,
    sql: String,
    filters: Option<Vec<ColumnFilter>>,
    isolated: Option<bool>,
    console: String,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<u64, Message> {
    let sql = sql.trim();
    let (connector, count_sql, session) =
        with_connection(&window, &state, Wanted::Connection(connection), |active| {
            let session =
                (isolated != Some(true)).then(|| active.session(&console, &state.generations));
            let options = active.guard_options(Some(&console));
            // El texto llega de la UI: el guard decide aqui, no la ejecucion
            // anterior que la UI recuerda.
            read_only(sql, active.dialect, active.production, options)?
                .then_some(())
                .ok_or_else(|| Message::key("count.unsupported"))?;
            let filters = filters.as_deref().unwrap_or_default();
            let filtered = if filters.iter().any(ColumnFilter::is_active) {
                Some(
                    khipu_engine::pagination::filter_sql(sql, active.dialect, options, filters)
                        .ok_or_else(|| Message::key("count.unsupported"))?,
                )
            } else {
                None
            };
            let count_sql = khipu_engine::pagination::count_sql(
                filtered.as_deref().unwrap_or(sql),
                active.dialect,
                options,
            )
            .ok_or_else(|| Message::key("count.unsupported"))?;
            Ok((Arc::clone(&active.connector), count_sql, session))
        })?;
    match read_again(
        &*connector,
        &count_sql,
        QueryExecutionOptions::rows(1),
        session,
    )
    .await
    {
        QueryExecutionResult::ResultSet { rows, .. } => rows
            .first()
            .and_then(|row| row.first().cloned().flatten())
            .and_then(|value| value.parse::<u64>().ok())
            .ok_or_else(|| Message::key("count.noTotal")),
        QueryExecutionResult::Error { message, .. } => Err(message),
        QueryExecutionResult::Command { .. } => Err(Message::key("count.noTotal")),
    }
}

/// Tope de valores distintos que muestra el embudo de una columna (los mas
/// frecuentes): el resto se acota buscando.
const MAX_COLUMN_VALUES: usize = 5_000;

/// Un valor distinto de la columna, con cuantas filas quedan con los
/// filtros de las otras columnas y cuantas lo tienen en total.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ColumnValue {
    value: Option<String>,
    remaining: u64,
    rows: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ColumnValues {
    values: Vec<ColumnValue>,
    /// Hay mas valores que los que vinieron.
    truncated: bool,
}

/// Los valores del embudo de `column` en todo el resultado de `sql`, no
/// solo en la pagina cargada (`pagination::column_values_sql`).
#[allow(clippy::too_many_arguments)] // Los argumentos del comando.
#[tauri::command]
pub async fn column_values(
    connection: Option<u64>,
    sql: String,
    filters: Vec<ColumnFilter>,
    column: ColumnFilter,
    isolated: Option<bool>,
    console: String,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<ColumnValues, Message> {
    let sql = sql.trim();
    let (connector, values_sql, session) =
        with_connection(&window, &state, Wanted::Connection(connection), |active| {
            let session =
                (isolated != Some(true)).then(|| active.session(&console, &state.generations));
            let options = active.guard_options(Some(&console));
            read_only(sql, active.dialect, active.production, options)?
                .then_some(())
                .ok_or_else(|| Message::key("filter.unsupported"))?;
            let values_sql = khipu_engine::pagination::column_values_sql(
                sql,
                active.dialect,
                options,
                &filters,
                &column,
                MAX_COLUMN_VALUES as u64 + 1,
            )
            .ok_or_else(|| Message::key("filter.unsupported"))?;
            Ok((Arc::clone(&active.connector), values_sql, session))
        })?;
    let count = |value: Option<&Option<String>>| {
        value
            .and_then(|value| value.as_deref())
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(0)
    };
    match read_again(
        &*connector,
        &values_sql,
        QueryExecutionOptions::rows(MAX_COLUMN_VALUES),
        session,
    )
    .await
    {
        QueryExecutionResult::ResultSet {
            rows, truncated, ..
        } => Ok(ColumnValues {
            values: rows
                .iter()
                .map(|row| ColumnValue {
                    value: row.first().cloned().flatten(),
                    remaining: count(row.get(1)),
                    rows: count(row.get(2)),
                })
                .collect(),
            truncated,
        }),
        QueryExecutionResult::Error { message, .. } => Err(message),
        QueryExecutionResult::Command { .. } => Err(Message::key("filter.unsupported")),
    }
}

/// El filtro y el orden de la cuadricula escritos en la sentencia del editor
/// (`rewrite::rewrite_select`). Solo arma texto: no ejecuta nada.
#[allow(clippy::too_many_arguments)] // Los argumentos del comando.
#[tauri::command(async)]
pub fn rewrite_select(
    connection: Option<u64>,
    sql: String,
    filters: Vec<ColumnFilter>,
    sort: Vec<SortKey>,
    columns: Vec<OutputColumn>,
    console: String,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<Option<String>, Message> {
    with_connection(&window, &state, Wanted::Connection(connection), |active| {
        Ok(khipu_engine::rewrite::rewrite_select(
            &sql,
            active.dialect,
            active.guard_options(Some(&console)),
            &filters,
            &sort,
            &columns,
        ))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_script_is_checked_statement_by_statement() {
        let checks: Vec<StatementCheck> = ["SELECT 1;", "DELETE FROM t;", "SELEC nada"]
            .iter()
            .map(|sql| check_statement(sql, Dialect::MySql, false, GuardOptions::default()))
            .collect();
        assert!(checks[0].confirmation.is_none() && checks[0].error.is_none());
        assert_eq!(
            checks[1].confirmation,
            Some(DestructiveStatement::DeleteWithoutWhere)
        );
        assert!(checks[2].error.is_some());
    }

    #[test]
    fn routine_is_checked_whole_and_is_not_rewritten_before_execution() {
        let sql = "CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END";
        assert!(
            check_statement(sql, Dialect::MySql, false, GuardOptions::default())
                .error
                .is_none()
        );
        assert!(
            khipu_engine::pagination::sort_sql(
                sql,
                Dialect::MySql,
                GuardOptions::default(),
                &[khipu_engine::pagination::SortKey {
                    column: 0,
                    descending: false,
                }]
            )
            .is_none()
        );
        assert!(
            khipu_engine::pagination::paginate_sql(
                sql,
                Dialect::MySql,
                GuardOptions::default(),
                0,
                501
            )
            .is_none()
        );
        let bad = "CREATE PROCEDURE p() BEGIN SELECT 1; END; DROP TABLE t";
        assert!(
            check_statement(bad, Dialect::MySql, false, GuardOptions::default())
                .error
                .is_some()
        );
    }

    #[test]
    fn only_what_the_guard_reads_as_a_single_read_is_counted_or_exported() {
        let plain = GuardOptions::default();
        let read = |sql: &str, options| read_only(sql, Dialect::MySql, false, options);
        assert_eq!(read("SELECT * FROM t", plain), Ok(true));
        assert_eq!(read("DELETE FROM t WHERE id = 1", plain), Ok(false));
        assert_eq!(read("UPDATE t SET a = 1 RETURNING a", plain), Ok(false));
        assert!(read("SELECT 1; DELETE FROM t", plain).is_err());
        // Con NO_BACKSLASH_ESCAPES la barra no escapa: lo que sigue a la
        // cadena es otra sentencia, y el guard lo ve.
        let sql = "SELECT '\\'; DELETE FROM t; -- '";
        let no_escapes = GuardOptions {
            no_backslash_escapes: true,
        };
        assert!(read(sql, no_escapes).is_err());
        // Con las reglas normales la barra escapa la comilla: es una sola
        // lectura. Sin las opciones de la sesion se habria contado.
        assert_eq!(read(sql, plain), Ok(true));
        // En produccion, leer no pide confirmacion: se puede contar.
        assert_eq!(
            read_only("SELECT 1", Dialect::Postgres, true, plain),
            Ok(true)
        );
    }

    #[test]
    fn in_production_every_write_needs_confirmation() {
        let insert = check_statement(
            "INSERT INTO t VALUES (1)",
            Dialect::Postgres,
            true,
            GuardOptions::default(),
        );
        assert_eq!(
            insert.confirmation,
            Some(DestructiveStatement::WriteInProduction)
        );
        let select = check_statement("SELECT 1", Dialect::Postgres, true, GuardOptions::default());
        assert!(select.confirmation.is_none());
    }

    /// La forma que lee el frontend (queryExecution.ts).
    #[test]
    fn a_check_keeps_its_shape() {
        let check = check_statement(
            "DELETE FROM t",
            Dialect::MySql,
            false,
            GuardOptions::default(),
        );
        assert_eq!(
            serde_json::to_value(&check).unwrap(),
            serde_json::json!({ "confirmation": "deleteWithoutWhere" })
        );
    }
}
