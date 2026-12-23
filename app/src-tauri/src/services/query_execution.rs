//! El unico camino por el que corre SQL: clasificar, decidir si hace falta el
//! usuario, reescribir para la pagina, ejecutar. El origen cambia la politica,
//! no el camino: lo que escribe el usuario va a la sesion de su consola con el
//! guard de siempre; lo que propone el agente va a una conexion propia y todo
//! lo que no sea una lectura necesita una aprobacion de ese texto exacto.

use crate::engine_context::ConnectionEngineContext;
use crate::state::{AppState, ConsoleChange, RunningQuery, follow_console};
use khipu_driver_core::{
    DbConnector, IsolatedAccess, Message, OUTCOME_UNKNOWN, QueryCancel, QueryExecutionOptions,
    QueryExecutionResult,
};
use khipu_engine::execution_guard::{
    DestructiveClassification, DestructiveStatement, classify_sql_with,
};
use khipu_engine::pagination::ColumnFilter;
use khipu_engine::proposed_sql::{Access, access};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::sync::Arc;
use std::time::Duration;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

/// Page size when the frontend doesn't ask for one.
pub(crate) const DEFAULT_QUERY_ROW_LIMIT: usize = 500;
/// Upper bound for a requested page size ("Todas" included): the result grid
/// mounts every row it receives, so this keeps a single page from freezing
/// the WebView. Whatever the WebView asks for is clamped to this.
pub(crate) const MAX_QUERY_ROW_LIMIT: usize = 10_000;

/// Page requested by the frontend (row offset + page size).
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PageRequest {
    pub(crate) offset: u64,
    pub(crate) page_size: usize,
    /// Orden pedido desde los encabezados del grid (vacio = el de la
    /// consulta).
    #[serde(default)]
    pub(crate) sort: Vec<khipu_engine::pagination::SortKey>,
    /// Filtros del embudo de las columnas (vacio = sin filtro). Se aplican
    /// antes de ordenar y paginar; si no se pueden escribir, `PageInfo`
    /// lo dice y la UI filtra lo cargado.
    #[serde(default)]
    pub(crate) filters: Vec<ColumnFilter>,
    /// Vuelve a leer algo que no corrio en la sesion de la consola (un
    /// resultado del agente): tampoco ahora.
    #[serde(default)]
    pub(crate) isolated: bool,
}

/// How the returned rows map onto the full result. `pageable: false` means
/// the statement couldn't be rewritten with LIMIT/OFFSET (SHOW, FOR
/// UPDATE, ...): only the first page is available.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PageInfo {
    pub(crate) offset: u64,
    pub(crate) page_size: usize,
    pub(crate) pageable: bool,
    /// La sentencia se puede ordenar desde el grid (se puede reescribir su
    /// ORDER BY). Si no, los encabezados no ofrecen ordenar.
    pub(crate) sortable: bool,
    /// Los filtros pedidos se aplicaron en la base: las filas, la pagina y
    /// el total ya son los filtrados.
    pub(crate) filtered: bool,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum ExecuteQueryResponse {
    ConfirmationRequired {
        statement: DestructiveStatement,
    },
    Completed {
        result: QueryExecutionResult,
        #[serde(skip_serializing_if = "Option::is_none")]
        page: Option<PageInfo>,
        /// La sentencia cambio el modo de la sesion: el contexto nuevo, con
        /// otra generacion (state::follow_console).
        #[serde(skip_serializing_if = "Option::is_none")]
        context: Option<Box<ConnectionEngineContext>>,
        /// La sesion de la consola se perdio y la que sigue empieza limpia.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        session_reset: bool,
    },
}

impl ExecuteQueryResponse {
    /// Un resultado sin pagina ni cambios en la sesion.
    pub(crate) fn completed(result: QueryExecutionResult) -> Self {
        Self::Completed {
            result,
            page: None,
            context: None,
            session_reset: false,
        }
    }
}

/// Los limites de lo que pide el agente, en un solo lugar. Medidos en
/// docs/specs/idw/13: con 30 s cabe un informe pesado y nadie espera mas sin
/// mirar; 500 filas son la pagina de siempre; 4 MB los pinta el grid al
/// instante.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Limits {
    pub(crate) timeout: Duration,
    pub(crate) rows: QueryLimit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct QueryLimit {
    pub(crate) max_rows: usize,
    pub(crate) max_bytes: usize,
}

pub(crate) const AGENT_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(30),
    rows: QueryLimit {
        max_rows: DEFAULT_QUERY_ROW_LIMIT,
        max_bytes: 4 * 1024 * 1024,
    },
};

/// Lo que se espera, tras pedir la cancelacion, a que el servidor termine.
const CANCEL_GRACE: Duration = Duration::from_secs(5);

/// Los codigos propios de una ejecucion del agente que no termino.
pub(crate) const TIMED_OUT: &str = "timed_out";
pub(crate) const CANCELLED: &str = "cancelled";
pub(crate) const CONNECTION_CHANGED: &str = "connection_changed";
/// Ni una fila cabe en el limite de bytes.
pub(crate) const TOO_LARGE: &str = "too_large";
/// El motor no pudo leer la sentencia: no llego al servidor.
pub(crate) const UNREADABLE: &str = "unreadable";

/// Una modificacion que espera al usuario. Es el ticket: nace en Rust al
/// pedir la confirmacion, no sale de aqui (ni el agente ni la ventana lo ven),
/// y `redeem` lo consume. Sirve para este texto, esta ventana, esta conexion y
/// estos limites, hasta que vence.
#[derive(Debug)]
pub(crate) struct Approval {
    sql: [u8; 32],
    statement: DestructiveStatement,
    window: String,
    generation: u64,
    limits: Limits,
    expires: Instant,
}

impl Approval {
    pub(crate) fn new(
        sql: &str,
        statement: DestructiveStatement,
        window: &str,
        generation: u64,
        limits: Limits,
        lifetime: Duration,
    ) -> Self {
        Self {
            sql: Sha256::digest(sql.as_bytes()).into(),
            statement,
            window: window.into(),
            generation,
            limits,
            expires: Instant::now() + lifetime,
        }
    }

    pub(crate) fn expired(&self) -> bool {
        Instant::now() >= self.expires
    }

    /// Se gasta al canjearlo, valga o no.
    fn redeem(
        self,
        sql: &str,
        statement: DestructiveStatement,
        window: &str,
        generation: u64,
        limits: Limits,
    ) -> bool {
        !self.expired()
            && self.sql == <[u8; 32]>::from(Sha256::digest(sql.as_bytes()))
            && self.statement == statement
            && self.window == window
            && self.generation == generation
            && self.limits == limits
    }
}

/// Quien pide ejecutar.
pub(crate) enum Origin<'a> {
    /// El usuario, desde la app.
    Manual {
        confirmed: Option<DestructiveStatement>,
        execution_id: Option<String>,
    },
    /// Una lectura fuera de la consola: otra pagina u orden de un resultado
    /// del agente, o un reporte. Lo que modifica se ejecuta desde una consola.
    Read {
        /// La conexion para la que se pidio, si solo vale con esa.
        generation: Option<u64>,
        limits: Limits,
        execution_id: Option<String>,
    },
    /// Lo pide el agente.
    Agent {
        /// La conexion para la que se pidio: con otra no corre.
        generation: u64,
        approval: Option<Approval>,
        /// El servidor rechazo este mismo texto como lectura: por dentro
        /// modifica, aunque no lo parezca.
        modifies: bool,
        limits: Limits,
        cancel: &'a CancellationToken,
    },
}

fn failure(message: impl Into<Message>, code: Option<&str>) -> QueryExecutionResult {
    QueryExecutionResult::Error {
        message: message.into(),
        code: code.map(Into::into),
        position: None,
    }
}

pub(crate) async fn execute(
    state: &AppState,
    window: &str,
    sql: &str,
    page: Option<PageRequest>,
    origin: Origin<'_>,
) -> ExecuteQueryResponse {
    let sql = sql.trim();
    if sql.is_empty() {
        return ExecuteQueryResponse::completed(failure(Message::key("query.empty"), None));
    }

    let (connector, dialect, production, guard_options, generation) = {
        let guard = state
            .connections
            .lock()
            .expect("connections mutex poisoned");
        let Some(active) = guard.get(window) else {
            return ExecuteQueryResponse::completed(failure(
                Message::key("noActiveConnection"),
                None,
            ));
        };
        let expected = match origin {
            Origin::Manual { .. } => None,
            Origin::Read { generation, .. } => generation,
            Origin::Agent { generation, .. } => Some(generation),
        };
        if expected.is_some_and(|expected| expected != active.context.generation) {
            return ExecuteQueryResponse::completed(failure(
                Message::key("query.connectionChanged"),
                Some(CONNECTION_CHANGED),
            ));
        }
        (
            Arc::clone(&active.connector),
            active.dialect,
            active.production,
            match origin {
                Origin::Manual { .. } => active.guard_options(),
                // Corre en una conexion nueva, con el modo del pool.
                Origin::Agent { .. } | Origin::Read { .. } => active.pool_options(),
            },
            active.context.generation,
        )
    };

    let run = match origin {
        Origin::Manual {
            confirmed,
            execution_id,
        } => {
            let classification = match classify_sql_with(sql, dialect, production, guard_options) {
                Ok(classification) => classification,
                Err(error) => {
                    return ExecuteQueryResponse::completed(failure(error.to_string(), None));
                }
            };
            match (classification, confirmed) {
                (DestructiveClassification::NotDestructive, None) => {}
                (DestructiveClassification::RequiresConfirmation(statement), Some(confirmed))
                    if confirmed == statement => {}
                (DestructiveClassification::RequiresConfirmation(statement), _) => {
                    return ExecuteQueryResponse::ConfirmationRequired { statement };
                }
                (DestructiveClassification::NotDestructive, Some(_)) => {
                    return ExecuteQueryResponse::completed(failure(
                        Message::key("query.staleConfirmation"),
                        None,
                    ));
                }
            }
            Run::Console { execution_id }
        }
        Origin::Read {
            generation: _,
            limits,
            execution_id,
        } => match access(sql, dialect, guard_options) {
            Ok(Access::Read) => Run::Isolated {
                access: IsolatedAccess::ReadOnly,
                limits,
                cancel: None,
                execution_id,
            },
            Ok(Access::Write(_)) => {
                return ExecuteQueryResponse::completed(failure(
                    Message::key("query.rereadOnly"),
                    None,
                ));
            }
            Err(error) => {
                return ExecuteQueryResponse::completed(failure(
                    error.to_string(),
                    Some(UNREADABLE),
                ));
            }
        },
        Origin::Agent {
            generation: _,
            approval,
            modifies,
            limits,
            cancel,
        } => {
            let decided = match access(sql, dialect, guard_options) {
                Ok(Access::Read) if modifies => {
                    Access::Write(DestructiveStatement::WriteInProduction)
                }
                Ok(access) => access,
                Err(error) => {
                    return ExecuteQueryResponse::completed(failure(
                        error.to_string(),
                        Some(UNREADABLE),
                    ));
                }
            };
            let access = match (decided, approval) {
                (Access::Read, _) => IsolatedAccess::ReadOnly,
                (Access::Write(statement), None) => {
                    return ExecuteQueryResponse::ConfirmationRequired { statement };
                }
                (Access::Write(statement), Some(approval)) => {
                    if !approval.redeem(sql, statement, window, generation, limits) {
                        return ExecuteQueryResponse::completed(failure(
                            Message::key("query.staleConfirmation"),
                            None,
                        ));
                    }
                    IsolatedAccess::ReadWrite
                }
            };
            Run::Isolated {
                access,
                limits,
                cancel: Some(cancel),
                execution_id: None,
            }
        }
    };

    let offset = page.as_ref().map_or(0, |page| page.offset);
    let page_size = page
        .as_ref()
        .map_or(DEFAULT_QUERY_ROW_LIMIT, |page| page.page_size)
        .clamp(1, MAX_QUERY_ROW_LIMIT);
    // Se piden page_size + 1 filas: si llega la extra, hay pagina siguiente
    // (el driver la descarta y marca `truncated`).
    //
    // Primero el filtro, despues el orden (sobre todas las filas que pasan)
    // y por ultimo la pagina.
    let sort = page
        .as_ref()
        .map(|page| page.sort.clone())
        .unwrap_or_default();
    let filtered_sql = page.as_ref().and_then(|page| {
        khipu_engine::pagination::filter_sql(sql, dialect, guard_options, &page.filters)
    });
    let filtered = filtered_sql.is_some();
    let source_sql = filtered_sql.as_deref().unwrap_or(sql);
    let sortable = khipu_engine::pagination::sort_sql(
        sql,
        dialect,
        guard_options,
        &[khipu_engine::pagination::SortKey {
            column: 0,
            descending: false,
        }],
    )
    .is_some();
    let sorted_sql = khipu_engine::pagination::sort_sql(source_sql, dialect, guard_options, &sort);
    let base_sql = sorted_sql.as_deref().unwrap_or(source_sql);
    let paged_sql = khipu_engine::pagination::paginate_sql(
        base_sql,
        dialect,
        guard_options,
        offset,
        page_size as u64 + 1,
    );
    let pageable = paged_sql.is_some();
    let final_sql = paged_sql.as_deref().unwrap_or(base_sql);
    // Con id, `cancel_query` la encuentra mientras corre.
    let query = Arc::new(QueryCancel::default());
    let _running = match &run {
        Run::Console { execution_id } | Run::Isolated { execution_id, .. } => {
            execution_id.as_ref().map(|id| {
                state
                    .running
                    .lock()
                    .expect("running queries mutex poisoned")
                    .insert(id.clone(), Arc::clone(&query));
                RunningQuery {
                    state,
                    id: id.clone(),
                }
            })
        }
    };
    let result = match &run {
        Run::Console { execution_id } => {
            let options = QueryExecutionOptions::rows(page_size);
            if execution_id.is_some() {
                connector
                    .execute_query_cancellable(final_sql, options, &query)
                    .await
            } else {
                connector.execute_query(final_sql, options).await
            }
        }
        Run::Isolated {
            access,
            limits,
            cancel,
            ..
        } => {
            let options = QueryExecutionOptions {
                max_rows: page_size.min(limits.rows.max_rows),
                max_bytes: limits.rows.max_bytes,
            };
            let never = CancellationToken::new();
            let cancel = cancel.unwrap_or(&never);
            isolated(
                &*connector,
                final_sql,
                *access,
                options,
                limits.timeout,
                (cancel, &query),
            )
            .await
        }
    };

    // La posicion del error, referida al SQL del usuario y no al reescrito
    // para ordenar o paginar (error_position.rs).
    let result = match result {
        QueryExecutionResult::Error {
            message,
            code,
            position: Some(position),
        } => QueryExecutionResult::Error {
            message,
            code,
            position: khipu_engine::error_position::map_error_position(sql, final_sql, position),
        },
        other => other,
    };
    // Lo que corto el limite de bytes: la pagina siguiente empieza donde
    // termino esta, no donde habria terminado.
    let (result, page_size) = match (&run, result) {
        (
            Run::Isolated { access, .. },
            QueryExecutionResult::ResultSet {
                ref rows,
                truncated: true,
                ..
            },
        ) if rows.is_empty() && *access == IsolatedAccess::ReadOnly => (
            failure(Message::key("query.rowTooLarge"), Some(TOO_LARGE)),
            page_size,
        ),
        (Run::Isolated { .. }, result) => {
            let size = match &result {
                QueryExecutionResult::ResultSet {
                    rows,
                    truncated: true,
                    ..
                } => rows.len().clamp(1, page_size),
                _ => page_size,
            };
            (result, size)
        }
        (Run::Console { .. }, result) => (result, page_size),
    };
    let page = matches!(result, QueryExecutionResult::ResultSet { .. }).then_some(PageInfo {
        offset: if pageable { offset } else { 0 },
        page_size,
        pageable,
        sortable,
        filtered,
    });
    // Lo aislado no toca la sesion de la consola.
    let change = match run {
        Run::Console { .. } => follow_console(window, state, &connector, dialect, sql).await,
        Run::Isolated { .. } => ConsoleChange::default(),
    };
    ExecuteQueryResponse::Completed {
        result,
        page,
        context: change.context.map(Box::new),
        session_reset: change.reset,
    }
}

/// Donde corre, una vez decidido que puede.
enum Run<'a> {
    Console {
        execution_id: Option<String>,
    },
    Isolated {
        access: IsolatedAccess,
        limits: Limits,
        cancel: Option<&'a CancellationToken>,
        execution_id: Option<String>,
    },
}

/// Ejecuta con plazo. Al vencer o al cancelar se le pide al servidor que
/// pare, y se espera su respuesta: si la sentencia termino antes, ese es el
/// resultado, y si no contesta se dice que no se sabe.
pub(crate) async fn isolated(
    connector: &dyn DbConnector,
    sql: &str,
    access: IsolatedAccess,
    options: QueryExecutionOptions,
    timeout: Duration,
    (cancel, query): (&CancellationToken, &QueryCancel),
) -> QueryExecutionResult {
    let mut running = connector.execute_isolated(sql, access, options, query);
    let stopped = tokio::select! {
        result = &mut running => return result,
        () = tokio::time::sleep(timeout) => TIMED_OUT,
        () = cancel.cancelled() => CANCELLED,
    };
    let finished = tokio::time::timeout(CANCEL_GRACE, async {
        let (_, result) = tokio::join!(connector.cancel_query(query), &mut running);
        result
    })
    .await;
    let message = Message::key(if stopped == TIMED_OUT {
        "query.timedOut"
    } else {
        "query.cancelled"
    });
    match finished {
        Ok(QueryExecutionResult::Error { code, .. })
            if code.as_deref() != Some(OUTCOME_UNKNOWN) =>
        {
            failure(message, Some(stopped))
        }
        Ok(result) => result,
        // Una lectura no deja nada a medias.
        Err(_) if access == IsolatedAccess::ReadOnly => failure(message, Some(stopped)),
        Err(_) => failure(Message::key("query.outcomeUnknown"), Some(OUTCOME_UNKNOWN)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// La forma que lee el frontend (queryExecution.ts): no cambia al mover
    /// los comandos de sitio.
    #[test]
    fn execute_query_answers_keep_their_shape() {
        let confirmation = ExecuteQueryResponse::ConfirmationRequired {
            statement: DestructiveStatement::DeleteWithoutWhere,
        };
        assert_eq!(
            serde_json::to_value(&confirmation).unwrap(),
            serde_json::json!({ "type": "confirmationRequired", "statement": "deleteWithoutWhere" })
        );
        let completed = ExecuteQueryResponse::Completed {
            result: QueryExecutionResult::Command {
                affected_rows: 2,
                execution_time_ms: 3,
            },
            page: Some(PageInfo {
                offset: 0,
                page_size: 500,
                pageable: true,
                sortable: false,
                filtered: false,
            }),
            context: None,
            session_reset: true,
        };
        let value = serde_json::to_value(&completed).unwrap();
        assert_eq!(value["type"], "completed");
        assert_eq!(
            value["page"],
            serde_json::json!({ "offset": 0, "pageSize": 500, "pageable": true, "sortable": false, "filtered": false })
        );
        assert_eq!(value["sessionReset"], true);
        // La pagina que pide el frontend, con los filtros del embudo (NULL
        // como null) y sin ellos.
        let request: PageRequest = serde_json::from_value(serde_json::json!({
            "offset": 0,
            "pageSize": 100,
            "filters": [{ "name": "estado", "dataType": "VARCHAR", "excluded": ["baja", null] }]
        }))
        .unwrap();
        assert_eq!(
            request.filters,
            [ColumnFilter {
                name: "estado".into(),
                data_type: "VARCHAR".into(),
                excluded: vec![Some("baja".into()), None],
            }]
        );
        let request: PageRequest =
            serde_json::from_value(serde_json::json!({ "offset": 0, "pageSize": 100 })).unwrap();
        assert!(request.filters.is_empty());
        let without_page = ExecuteQueryResponse::completed(QueryExecutionResult::Command {
            affected_rows: 0,
            execution_time_ms: 0,
        });
        let value = serde_json::to_value(&without_page).unwrap();
        assert!(value.get("page").is_none());
        assert!(value.get("context").is_none());
        assert!(value.get("sessionReset").is_none());
        let page: PageRequest =
            serde_json::from_value(serde_json::json!({ "offset": 100, "pageSize": 50 })).unwrap();
        assert_eq!((page.offset, page.page_size, page.sort.len()), (100, 50, 0));
    }

    #[test]
    fn an_approval_is_good_once_for_exactly_what_was_shown() {
        const WRITE: DestructiveStatement = DestructiveStatement::WriteInProduction;
        const SQL: &str = "UPDATE t SET a = 1 WHERE id = 1";
        let approval = |lifetime| {
            Approval::new(
                SQL,
                WRITE,
                "main",
                7,
                AGENT_LIMITS,
                Duration::from_secs(lifetime),
            )
        };
        assert!(approval(60).redeem(SQL, WRITE, "main", 7, AGENT_LIMITS));
        let other = Limits {
            timeout: Duration::from_secs(31),
            ..AGENT_LIMITS
        };
        assert!(!approval(60).redeem(
            "UPDATE t SET a = 1 WHERE id = 2",
            WRITE,
            "main",
            7,
            AGENT_LIMITS
        ));
        assert!(!approval(60).redeem(
            SQL,
            DestructiveStatement::DropTable,
            "main",
            7,
            AGENT_LIMITS
        ));
        assert!(!approval(60).redeem(SQL, WRITE, "otra", 7, AGENT_LIMITS));
        assert!(!approval(60).redeem(SQL, WRITE, "main", 8, AGENT_LIMITS));
        assert!(!approval(60).redeem(SQL, WRITE, "main", 7, other));
        assert!(!approval(0).redeem(SQL, WRITE, "main", 7, AGENT_LIMITS));
    }
}
