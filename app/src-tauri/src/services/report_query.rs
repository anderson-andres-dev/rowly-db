//! Las lecturas de un reporte: cada dataset es una consulta con parametros con
//! tipo, que se vuelve a leer al cambiarlos sin pasar por el agente. Corre por
//! el servicio unico (query_execution.rs), siempre como lectura aislada.

use crate::services::agent_bridge::AgentError;
use crate::services::agent_query::{database_error, unbound};
use crate::services::query_execution::{
    AGENT_LIMITS, CONNECTION_CHANGED, DEFAULT_QUERY_ROW_LIMIT, ExecuteQueryResponse,
    MAX_QUERY_ROW_LIMIT, Origin, PageRequest, UNREADABLE, execute, isolated, read_only,
};
use crate::state::{AppState, Running, RunningQuery, Unavailable, Wanted, connection_of};
use khipu_driver_core::{
    DbConnector, IsolatedAccess, Message, QueryCancel, QueryColumn, QueryExecutionOptions,
    QueryExecutionResult, QueryRow,
};
use khipu_engine::Dialect;
use khipu_engine::execution_guard::GuardOptions;
use khipu_engine::proposed_sql::{BindError, TypedValue, bind};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// Contar las filas de un resultado cortado no puede costar mas que leerlo.
const COUNT_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct DatasetRequest {
    sql: String,
    params: BTreeMap<String, TypedValue>,
    /// La conexion para la que se arma: con otra no corre.
    generation: u64,
    execution_id: String,
    /// Mas filas que las de un reporte: resaltar compara con las de la grilla.
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum DatasetRun {
    Rows {
        columns: Vec<QueryColumn>,
        rows: Vec<QueryRow>,
        /// Llegaron solo las primeras; cuantas hay se pide aparte (`count`).
        truncated: bool,
    },
    Failed {
        /// Para el usuario, con el texto de la base.
        message: Message,
        /// La base no contesto o la ventana ya no esta en ella.
        offline: bool,
        /// Para el agente, sin valores de las filas.
        agent: AgentError,
    },
}

/// La consulta lista para correr: con sus valores escritos y en la conexion
/// para la que se armo.
struct Prepared {
    sql: String,
    dialect: Dialect,
    production: bool,
    options: GuardOptions,
    connector: Arc<dyn DbConnector>,
}

fn prepare(
    state: &AppState,
    window: &str,
    sql: &str,
    params: BTreeMap<String, TypedValue>,
    generation: u64,
) -> Result<Prepared, Box<DatasetRun>> {
    let found = {
        let mut connections = state
            .connections
            .lock()
            .expect("connections mutex poisoned");
        connection_of(&mut connections, window, Wanted::Generation(generation)).map(|active| {
            (
                active.dialect,
                active.production,
                active.pool_options(),
                Arc::clone(&active.connector),
            )
        })
    };
    let (dialect, production, options, connector) = match found {
        Ok(found) => found,
        Err(reason) => {
            return Err(Box::new(DatasetRun::Failed {
                message: reason.into(),
                offline: true,
                agent: match reason {
                    Unavailable::NotConnected => AgentError::new(
                        "no_connection",
                        "This window is not connected to a database.",
                        true,
                    ),
                    Unavailable::Changed => crate::services::agent_bridge::connection_changed(),
                },
            }));
        }
    };
    match bind_used(sql, params, dialect, options) {
        Ok(sql) => Ok(Prepared {
            sql,
            dialect,
            production,
            options,
            connector,
        }),
        Err(error) => {
            let agent = unbound(error);
            Err(Box::new(DatasetRun::Failed {
                message: agent.message.as_str().into(),
                offline: false,
                agent,
            }))
        }
    }
}

pub(crate) async fn run(state: &AppState, window: &str, request: DatasetRequest) -> DatasetRun {
    let Prepared { sql, dialect, .. } = match prepare(
        state,
        window,
        &request.sql,
        request.params,
        request.generation,
    ) {
        Ok(prepared) => prepared,
        Err(failed) => return *failed,
    };
    let rows = request
        .limit
        .unwrap_or(DEFAULT_QUERY_ROW_LIMIT)
        .clamp(1, MAX_QUERY_ROW_LIMIT);
    let mut limits = AGENT_LIMITS;
    limits.rows.max_rows = rows;
    let page = PageRequest {
        offset: 0,
        page_size: rows,
        sort: Vec::new(),
        filters: Vec::new(),
        isolated: true,
        watch: false,
    };
    let origin = Origin::Read {
        wanted: Wanted::Generation(request.generation),
        limits,
        execution_id: Some(request.execution_id),
    };
    let response = execute(state, window, &sql, Some(page), origin).await;
    let ExecuteQueryResponse::Completed { result, .. } = response else {
        return only_reads();
    };
    match result {
        QueryExecutionResult::ResultSet {
            columns,
            rows,
            truncated,
            ..
        } => DatasetRun::Rows {
            columns,
            rows,
            truncated,
        },
        QueryExecutionResult::Command { .. } => only_reads(),
        QueryExecutionResult::Error {
            message,
            code,
            position: _,
        } => {
            let offline = code.is_none() || code.as_deref() == Some(CONNECTION_CHANGED);
            let agent = match &message {
                Message::Key { key, .. } if key == "query.rereadOnly" => return only_reads(),
                _ => dataset_error(dialect, &request.sql, &message, code),
            };
            DatasetRun::Failed {
                message,
                offline,
                agent,
            }
        }
    }
}

/// El error para el agente. Lo que corrio lleva escritos los valores que eligio
/// el usuario, y nadie permitio enviarlos: solo se habla del texto del agente.
fn dataset_error(
    dialect: Dialect,
    written: &str,
    message: &Message,
    code: Option<String>,
) -> AgentError {
    if code.as_deref() == Some(UNREADABLE) {
        return AgentError::new("database_error", "The statement could not be read.", true);
    }
    database_error(dialect, written, message, code, None)
}

fn only_reads() -> DatasetRun {
    DatasetRun::Failed {
        message: Message::key("query.reportReadOnly"),
        offline: false,
        agent: AgentError::new(
            "not_a_read",
            "A dataset must be one SELECT that modifies nothing.",
            true,
        ),
    }
}

/// La ventana manda los valores que ve en el texto; cual es parametro lo decide
/// el motor, y lo que el no lea como uno se ignora.
fn bind_used(
    sql: &str,
    mut params: BTreeMap<String, TypedValue>,
    dialect: Dialect,
    options: GuardOptions,
) -> Result<String, BindError> {
    loop {
        match bind(sql, &params, dialect, options) {
            Err(BindError::Unused(name)) if params.remove(&name).is_some() => {}
            bound => return bound,
        }
    }
}

/// Cuantas filas tiene un dataset que llego cortado; `None` si no se pudo o
/// tarda mas de `COUNT_TIMEOUT`. Va aparte para no retener las que ya llegaron.
pub(crate) async fn count(state: &AppState, window: &str, request: DatasetRequest) -> Option<u64> {
    let Prepared {
        sql,
        dialect,
        production,
        options,
        connector,
    } = prepare(
        state,
        window,
        &request.sql,
        request.params,
        request.generation,
    )
    .ok()?;
    // El texto llega de la ventana: el guard decide aqui tambien.
    if !read_only(&sql, dialect, production, options).ok()? {
        return None;
    }
    let sql = khipu_engine::pagination::count_sql(&sql, dialect, options)?;
    let query = Arc::new(QueryCancel::default());
    let running = Running {
        window: window.into(),
        connector: Arc::clone(&connector),
        cancel: Arc::clone(&query),
    };
    let _running = RunningQuery::start(state, &request.execution_id, running);
    let counted = isolated(
        &*connector,
        &sql,
        IsolatedAccess::ReadOnly,
        QueryExecutionOptions::rows(1),
        COUNT_TIMEOUT,
        (&CancellationToken::new(), &query),
    )
    .await;
    match counted {
        QueryExecutionResult::ResultSet { rows, .. } => {
            rows.first()?.first()?.as_deref()?.parse().ok()
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(sql: &str) -> DatasetRequest {
        serde_json::from_value(serde_json::json!({
            "sql": sql,
            "params": { "month_from": { "type": "date", "value": "2026-01-01" }, "city": { "type": "null" } },
            "generation": 1,
            "executionId": "a",
        }))
        .unwrap()
    }

    /// La forma que manda y lee la ventana (lib/report/reports.ts).
    #[tokio::test]
    async fn without_a_connection_it_says_it_is_offline() {
        let run = run(&AppState::default(), "main", request("SELECT 1")).await;
        let run = serde_json::to_value(run).unwrap();
        assert_eq!(run["type"], "failed");
        assert_eq!(run["offline"], true);
        assert_eq!(run["agent"]["code"], "no_connection");
        assert_eq!(run["message"]["key"], "noActiveConnection");
    }

    #[tokio::test]
    async fn a_report_does_not_read_from_another_connection() {
        let state = AppState::default();
        let ran = crate::services::agent_query::tests::connect(&state, 2);
        let run = run(&state, "main", request("SELECT 1")).await;
        let run = serde_json::to_value(run).unwrap();
        assert_eq!(run["message"]["key"], "query.connectionChanged");
        assert_eq!(run["offline"], true);
        assert!(ran.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn counting_reads_the_same_query_and_only_if_it_is_a_read() {
        let state = AppState::default();
        assert_eq!(count(&state, "main", request("SELECT 1")).await, None);
        let ran = crate::services::agent_query::tests::connect(&state, 1);
        let read = request("SELECT * FROM pay WHERE d >= :month_from");
        assert_eq!(count(&state, "main", read).await, Some(1));
        assert_eq!(
            count(&state, "main", request("DELETE FROM pay RETURNING id")).await,
            None
        );
        let ran = ran.lock().unwrap();
        let [(sql, IsolatedAccess::ReadOnly)] = ran.as_slice() else {
            panic!("only the count runs, as a read: {ran:?}");
        };
        assert!(sql.contains("COUNT(*)") && sql.contains("DATE '2026-01-01'"));
    }

    #[test]
    fn a_name_the_engine_does_not_read_as_a_parameter_is_ignored() {
        let params = request("").params;
        let sql = bind_used(
            "SELECT a[(1):city] FROM t WHERE d >= :month_from",
            params,
            Dialect::Postgres,
            GuardOptions::default(),
        );
        assert_eq!(
            sql.unwrap(),
            "SELECT a[(1):city] FROM t WHERE d >= DATE '2026-01-01'"
        );
    }

    /// Un valor elegido de la base no sale dentro de un error.
    #[test]
    fn an_error_does_not_tell_the_agent_a_chosen_value() {
        let written = "SELECT total FROM pay WHERE customer_id = :city";
        for code in ["22P02", UNREADABLE] {
            let message = Message::from("invalid input syntax for type integer: \"Quito\"");
            let error = dataset_error(Dialect::Postgres, written, &message, Some(code.into()));
            let sent = serde_json::to_string(&error).unwrap();
            assert!(!sent.contains("Quito"), "{sent}");
        }
    }

    #[test]
    fn rows_travel_with_what_is_missing() {
        let run = DatasetRun::Rows {
            columns: Vec::new(),
            rows: vec![vec![None]],
            truncated: true,
        };
        assert_eq!(
            serde_json::to_value(run).unwrap(),
            serde_json::json!({ "type": "rows", "columns": [], "rows": [[null]], "truncated": true })
        );
    }
}
