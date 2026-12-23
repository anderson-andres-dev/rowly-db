//! Las lecturas de un reporte: cada dataset es una consulta con parametros con
//! tipo, que se vuelve a leer al cambiarlos sin pasar por el agente. Corre por
//! el servicio unico (query_execution.rs), siempre como lectura aislada.

use crate::services::agent_bridge::AgentError;
use crate::services::agent_query::{database_error, unbound};
use crate::services::query_execution::{
    AGENT_LIMITS, CONNECTION_CHANGED, DEFAULT_QUERY_ROW_LIMIT, ExecuteQueryResponse, Origin,
    PageRequest, execute, isolated,
};
use crate::state::AppState;
use khipu_driver_core::{
    IsolatedAccess, Message, QueryCancel, QueryColumn, QueryExecutionOptions, QueryExecutionResult,
    QueryRow,
};
use khipu_engine::proposed_sql::{TypedValue, bind};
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
        truncated: bool,
        /// Cuantas filas hay si no llegaron todas y se pudo contar.
        total: Option<u64>,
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

pub(crate) async fn run(state: &AppState, window: &str, request: DatasetRequest) -> DatasetRun {
    let found = {
        let connections = state
            .connections
            .lock()
            .expect("connections mutex poisoned");
        connections
            .get(window)
            .map(|active| (active.dialect, active.pool_options()))
    };
    let Some((dialect, options)) = found else {
        return DatasetRun::Failed {
            message: Message::key("noActiveConnection"),
            offline: true,
            agent: AgentError::new(
                "no_connection",
                "This window is not connected to a database.",
                true,
            ),
        };
    };
    let sql = match bind(&request.sql, &request.params, dialect, options) {
        Ok(sql) => sql,
        Err(error) => {
            let agent = unbound(error);
            return DatasetRun::Failed {
                message: agent.message.as_str().into(),
                offline: false,
                agent,
            };
        }
    };
    let page = PageRequest {
        offset: 0,
        page_size: DEFAULT_QUERY_ROW_LIMIT,
        sort: Vec::new(),
        filters: Vec::new(),
        isolated: true,
    };
    let origin = Origin::Read {
        generation: Some(request.generation),
        limits: AGENT_LIMITS,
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
        } => {
            let total = if truncated {
                count(state, window, &sql).await
            } else {
                None
            };
            DatasetRun::Rows {
                columns,
                rows,
                truncated,
                total,
            }
        }
        QueryExecutionResult::Command { .. } => only_reads(),
        QueryExecutionResult::Error {
            message,
            code,
            position,
        } => {
            let offline = code.is_none() || code.as_deref() == Some(CONNECTION_CHANGED);
            let agent = match &message {
                Message::Key { key, .. } if key == "query.rereadOnly" => return only_reads(),
                _ => database_error(dialect, &sql, &message, code, position),
            };
            DatasetRun::Failed {
                message,
                offline,
                agent,
            }
        }
    }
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

async fn count(state: &AppState, window: &str, sql: &str) -> Option<u64> {
    let (connector, sql) = {
        let connections = state
            .connections
            .lock()
            .expect("connections mutex poisoned");
        let active = connections.get(window)?;
        let sql = khipu_engine::pagination::count_sql(sql, active.dialect, active.pool_options())?;
        (Arc::clone(&active.connector), sql)
    };
    let counted = isolated(
        &*connector,
        &sql,
        IsolatedAccess::ReadOnly,
        QueryExecutionOptions::rows(1),
        COUNT_TIMEOUT,
        (&CancellationToken::new(), &QueryCancel::default()),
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

    #[test]
    fn rows_travel_with_what_is_missing() {
        let run = DatasetRun::Rows {
            columns: Vec::new(),
            rows: vec![vec![None]],
            truncated: true,
            total: Some(1240),
        };
        assert_eq!(
            serde_json::to_value(run).unwrap(),
            serde_json::json!({ "type": "rows", "columns": [], "rows": [[null]], "truncated": true, "total": 1240 })
        );
    }
}
