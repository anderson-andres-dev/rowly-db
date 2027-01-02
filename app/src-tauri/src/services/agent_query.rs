//! `run_query`: el SQL que propone el agente, de punta a punta. Lee sin
//! preguntar y sin abrir nada, pregunta antes de modificar, muestra en la
//! ventana lo aprobado y al agente le contesta metadatos; las filas, solo con permiso.

use crate::services::agent_audit::{self, Entry};
use crate::services::agent_bridge::{
    AgentError, AgentEvent, Host, Send_, ask_window, connection_changed, generations,
    session_closed,
};
use crate::services::agent_launch::Agent;
use crate::services::agent_privacy::{Destination, Permission, permitted};
use crate::services::query_execution::{
    AGENT_LIMITS, Approval, CANCELLED, CONNECTION_CHANGED, DEFAULT_QUERY_ROW_LIMIT,
    ExecuteQueryResponse, Origin, PageRequest, TIMED_OUT, TOO_LARGE, UNREADABLE, execute, isolated,
};
use crate::state::{ActiveConnection, AppState, NoTarget, Wanted, connection_of};
use khipu_driver_core::{
    IsolatedAccess, Message, OUTCOME_UNKNOWN, QueryCancel, QueryColumn, QueryExecutionOptions,
    QueryExecutionResult, QueryRow,
};
use khipu_engine::Dialect;
use khipu_engine::execution_guard::{DestructiveStatement, GuardOptions};
use khipu_engine::proposed_sql::{
    Action, BindError, EffectRows, TypedValue, bind, effect, ordinary_change,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

/// Lo mas que sale hacia el agente de una vez, aunque haya permiso. Una
/// muestra de 100 filas basta para razonar; para totales, que agrupe en SQL.
const MAX_SHARED_ROWS: usize = 100;
const MAX_SHARED_BYTES: usize = 64 * 1024;

/// Lo que dura una confirmacion a la vista.
const APPROVAL_LIFETIME: Duration = Duration::from_secs(120);
/// Tras vencer, lo que el dialogo sigue abierto para pedirla otra vez.
const EXPIRED_GRACE: Duration = Duration::from_secs(60);
/// Con esto y la ejecucion, la llamada termina antes que el plazo del CLI
/// (`agent_launch::TOOL_TIMEOUT_SECS`).
const APPROVALS_BUDGET: Duration = Duration::from_secs(480);
/// Contar a cuantas filas alcanza no puede tardar mas que leer el dialogo.
const EFFECT_TIMEOUT: Duration = Duration::from_secs(5);
/// Pintar un resultado es inmediato: mas que esto es una ventana colgada.
const SHOW_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RunQuery {
    sql: String,
    /// El perfil de la conexion donde corre.
    #[serde(default)]
    connection: Option<String>,
    #[serde(default)]
    params: BTreeMap<String, TypedValue>,
    /// El agente quiere las filas, no solo ver que corrio.
    #[serde(default)]
    include_rows: bool,
    /// Ya no se puede (o el usuario no quiere) ver el cambio en la grilla.
    #[serde(default)]
    skip_preview: bool,
}

/// Una lectura mas en una pestaña de datos.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ShowData {
    sql: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    connection: Option<String>,
    #[serde(default)]
    params: BTreeMap<String, TypedValue>,
    /// Como se llama este paso para el usuario.
    label: String,
    /// La pestaña que sigue; sin ella, la grilla que se ve.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tab_id: Option<String>,
    /// Aparte, sin tocar la grilla que se ve.
    #[serde(default)]
    new_tab: bool,
    /// El paso del que parte; sin el, el que se ve.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    after: Option<u32>,
    /// La columna de la que se habla, para que quede a la vista.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    focus: Option<String>,
}

/// La conexion de la ventana al empezar: si cambia, nada de lo pedido sigue
/// valiendo.
struct Target {
    window: String,
    agent: Agent,
    generation: u64,
    dialect: Dialect,
    options: GuardOptions,
    default_schema: String,
    production: bool,
    destination: Destination,
}

fn no_connection() -> AgentError {
    AgentError::new(
        "no_connection",
        "This window is not connected to a database.",
        true,
    )
}

fn unnamed() -> AgentError {
    AgentError::new(
        "which_connection",
        "This workspace has several connections. Pass `connection` with an id from \
get_workspace_context. If the request does not say which one, ask the user: never pick one.",
        true,
    )
}

fn closed() -> AgentError {
    AgentError::new(
        "not_connected",
        "That connection is not open in this window. Ask the user to expand it in the explorer.",
        true,
    )
}

fn target(
    state: &AppState,
    window: String,
    agent: Agent,
    connection: Option<&str>,
) -> Result<Target, AgentError> {
    let connections = state
        .connections
        .lock()
        .expect("connections mutex poisoned");
    let active: &ActiveConnection =
        connections
            .target(&window, connection)
            .map_err(|reason| match reason {
                NoTarget::NotConnected => no_connection(),
                NoTarget::Unnamed => unnamed(),
                NoTarget::Closed => closed(),
            })?;
    Ok(Target {
        agent,
        generation: active.context.generation,
        dialect: active.dialect,
        options: active.pool_options(),
        default_schema: active.default_schema.clone(),
        production: active.production,
        destination: active.destination.clone(),
        window,
    })
}

/// Lo que la ventana leyo con SQL del agente, y si se pudo. Sin SQL ni valores.
pub(crate) fn audit_window(
    host: &dyn Host,
    session: u64,
    event: &str,
    connection: Option<&str>,
    answer: &Result<Value, AgentError>,
) {
    let Some((window, agent, _)) = host.app().agents.owner(session) else {
        return;
    };
    let target = target(host.app(), window, agent, connection).ok();
    let outcome = match answer {
        Ok(_) => "ok",
        Err(error) => error.code.as_str(),
    };
    agent_audit::record(
        host.data_dir().as_deref(),
        &Entry {
            session,
            agent,
            connection: target
                .as_ref()
                .and_then(|target| target.destination.profile.as_deref()),
            event,
            details: json!({ "outcome": outcome }),
        },
    );
}

struct Run<'a> {
    host: &'a dyn Host,
    session: u64,
    target: Target,
    cancel: &'a CancellationToken,
    include_rows: bool,
    skip_preview: bool,
}

pub(crate) async fn run_query(
    host: &dyn Host,
    session: u64,
    args: RunQuery,
    cancel: &CancellationToken,
) -> Result<Value, AgentError> {
    let (window, agent, closed) = host
        .app()
        .agents
        .owner(session)
        .ok_or_else(session_closed)?;
    // La para el CLI al cancelar o Rowly al cerrar la sesion. En los dos casos
    // se espera a que el servidor pare: soltarla dejaria la sentencia viva.
    let stop = cancel.child_token();
    until_closed(
        run(host, session, (window, agent), args, &stop),
        &stop,
        &closed,
    )
    .await
}

async fn until_closed(
    run: impl Future<Output = Result<Value, AgentError>>,
    stop: &CancellationToken,
    closed: &CancellationToken,
) -> Result<Value, AgentError> {
    tokio::pin!(run);
    tokio::select! {
        done = &mut run => return done,
        () = closed.cancelled() => stop.cancel(),
    }
    run.await
}

/// `show_data`: solo lee, y lo leido queda en la grilla de una pestaña de datos.
/// Si falla, la grilla sigue con lo que tenia.
pub(crate) async fn show_data(
    host: &dyn Host,
    session: u64,
    args: ShowData,
    cancel: &CancellationToken,
) -> Result<Value, AgentError> {
    let (window, agent, closed) = host
        .app()
        .agents
        .owner(session)
        .ok_or_else(session_closed)?;
    let stop = cancel.child_token();
    until_closed(
        show(host, session, (window, agent), args, &stop),
        &stop,
        &closed,
    )
    .await
}

/// La grilla sabe que hay una lectura en curso mientras esto viva: tambien se
/// entera si falla o la cancelan.
struct Reading(Send_);

impl Reading {
    fn start(host: &dyn Host, session: u64, args: &ShowData) -> Option<Self> {
        let send = host.app().agents.sender(session)?;
        send(AgentEvent::Reading {
            reading: json!({ "tabId": args.tab_id, "label": args.label }),
        });
        Some(Self(send))
    }
}

impl Drop for Reading {
    fn drop(&mut self) {
        (self.0)(AgentEvent::Reading {
            reading: Value::Null,
        });
    }
}

async fn show(
    host: &dyn Host,
    session: u64,
    (window, agent): (String, Agent),
    args: ShowData,
    cancel: &CancellationToken,
) -> Result<Value, AgentError> {
    let target = target(host.app(), window, agent, args.connection.as_deref())?;
    let sql = bind(&args.sql, &args.params, target.dialect, target.options).map_err(unbound)?;
    // Las lecturas que siguen (resaltar, proponer) la usan como subconsulta.
    let sql = sql.trim().trim_end_matches(';').trim_end().to_string();
    let run = Run {
        host,
        session,
        target,
        cancel,
        include_rows: false,
        skip_preview: false,
    };
    let _reading = (!args.new_tab)
        .then(|| Reading::start(host, session, &args))
        .flatten();
    let response = run.step(&sql, None, false).await?;
    let reads = match &response {
        ExecuteQueryResponse::ConfirmationRequired { .. } => false,
        ExecuteQueryResponse::Completed { result, .. } => match result {
            QueryExecutionResult::ResultSet { .. } => true,
            QueryExecutionResult::Command { .. } => false,
            QueryExecutionResult::Error { code, .. } => {
                code.as_deref() != Some(run.target.dialect.definition().read_only_error)
            }
        },
    };
    if !reads {
        run.audit("query", json!({ "outcome": "not_a_read" }));
        return Err(AgentError::new(
            "not_a_read",
            "show_data only reads: one SELECT that modifies nothing. To change rows use propose_changes.",
            true,
        ));
    }
    let failed = matches!(
        &response,
        ExecuteQueryResponse::Completed {
            result: QueryExecutionResult::Error { .. },
            ..
        }
    );
    let shown = if failed {
        Value::Null
    } else {
        let mut args = json!({ "sql": sql, "connection": run.target.destination.profile, "label": args.label, "tabId": args.tab_id, "newTab": args.new_tab, "after": args.after, "focus": args.focus });
        args["response"] = json!(response);
        run.ask("show_data", args, SHOW_TIMEOUT).await?
    };
    let mut answer = run.answer(&sql, response, false).await?;
    if let (Value::Object(answer), Value::Object(shown)) = (&mut answer, shown) {
        answer.remove("rowsShared");
        answer.insert("shownIn".into(), "the grid of that tab".into());
        answer.extend(shown);
    }
    Ok(answer)
}

async fn run(
    host: &dyn Host,
    session: u64,
    (window, agent): (String, Agent),
    args: RunQuery,
    cancel: &CancellationToken,
) -> Result<Value, AgentError> {
    let target = target(host.app(), window, agent, args.connection.as_deref())?;
    let sql = bind(&args.sql, &args.params, target.dialect, target.options).map_err(unbound)?;
    let sql = sql.trim().to_string();
    let run = Run {
        host,
        session,
        target,
        cancel,
        include_rows: args.include_rows,
        skip_preview: args.skip_preview,
    };
    // Antes de correr: despues la sesion puede no estar.
    let window = host
        .app()
        .agents
        .sender(session)
        .ok_or_else(session_closed)?;
    let (response, approved) = run.execute(&sql).await?;
    if matches!(response, ExecuteQueryResponse::Completed { .. }) {
        // Lo que el usuario aprobo se ve en la app, tenga o no permiso el
        // agente. Una lectura es para el agente: no abre nada; lo que el
        // usuario deba ver llega con show_data o en un reporte.
        if approved {
            window(AgentEvent::Finished {
                args: json!({ "sql": sql, "connection": run.target.destination.profile, "response": response }),
            });
        } else if !generations(host.app(), &run.target.window).contains(&run.target.generation) {
            // Es de una base que esta ventana ya no muestra.
            return Err(connection_changed());
        }
    }
    run.answer(&sql, response, approved).await
}

pub(crate) fn unbound(error: BindError) -> AgentError {
    let message = match error {
        BindError::Missing(name) => format!("There is no value in params for :{name}."),
        BindError::Unused(name) => format!("The statement does not use the parameter :{name}."),
        BindError::Invalid(name) => format!("The value of :{name} is not valid for its type."),
        BindError::Unreadable => "The statement could not be read.".into(),
    };
    AgentError::new("invalid_arguments", message, true)
}

impl Run<'_> {
    async fn ask(
        &self,
        action: &'static str,
        args: Value,
        timeout: Duration,
    ) -> Result<Value, AgentError> {
        ask_window(
            self.host.app(),
            self.session,
            Some(self.target.generation),
            action,
            args,
            timeout,
            self.cancel,
        )
        .await
    }

    fn audit(&self, event: &str, details: Value) {
        agent_audit::record(
            self.host.data_dir().as_deref(),
            &Entry {
                session: self.session,
                agent: self.target.agent,
                connection: self.target.destination.profile.as_deref(),
                event,
                details,
            },
        );
    }

    async fn step(
        &self,
        sql: &str,
        approval: Option<Approval>,
        modifies: bool,
    ) -> Result<ExecuteQueryResponse, AgentError> {
        let page = PageRequest {
            offset: 0,
            page_size: DEFAULT_QUERY_ROW_LIMIT,
            sort: Vec::new(),
            filters: Vec::new(),
            isolated: false,
            watch: false,
        };
        let origin = Origin::Agent {
            generation: self.target.generation,
            approval,
            modifies,
            limits: AGENT_LIMITS,
            cancel: self.cancel,
        };
        Ok(execute(
            self.host.app(),
            &self.target.window,
            sql,
            Some(page),
            origin,
        )
        .await)
    }

    /// La respuesta, y si corrio como modificacion aprobada.
    async fn execute(&self, sql: &str) -> Result<(ExecuteQueryResponse, bool), AgentError> {
        let mut response = self.step(sql, None, false).await?;
        // Una lectura que por dentro modifica: el servidor no la dejo correr.
        let modifies = matches!(&response, ExecuteQueryResponse::Completed {
            result: QueryExecutionResult::Error { code: Some(code), .. }, ..
        } if code == self.target.dialect.definition().read_only_error);
        if modifies {
            response = self.step(sql, None, true).await?;
        }
        let ExecuteQueryResponse::ConfirmationRequired { statement, .. } = response else {
            return Ok((response, false));
        };
        let approval = self.approve(sql, statement).await?;
        Ok((self.step(sql, Some(approval), modifies).await?, true))
    }

    /// Muestra la modificacion y espera al usuario. Vencida, puede pedir otra:
    /// un ticket nuevo, con sus dos minutos.
    async fn approve(
        &self,
        sql: &str,
        statement: DestructiveStatement,
    ) -> Result<Approval, AgentError> {
        let Target {
            dialect, options, ..
        } = self.target;
        let new_approval = || {
            Approval::new(
                sql,
                statement,
                &self.target.window,
                self.target.generation,
                AGENT_LIMITS,
                APPROVAL_LIFETIME,
            )
        };
        let effect = effect(sql, dialect, options);
        let subject = &effect.subject;
        // Cambiar filas de una tabla se ve primero en la grilla. El usuario
        // confirma igual en los dos caminos.
        if !self.skip_preview
            && matches!(subject.action, Action::Update | Action::Delete)
            && matches!(effect.rows, EffectRows::Count(_))
        {
            return Err(AgentError::new(
                "preview_first",
                "Nothing was run. Show the rows with show_data and use propose_changes: the user sees each \
                 new value in the grid before deciding. Only if that cannot be (no primary key, over 500 rows, \
                 or the user wrote this exact SQL) call run_query again with skipPreview.",
                true,
            ));
        }
        if !self.target.production && ordinary_change(sql, dialect, options) {
            let allowed = self.permitted(Permission::Change).await?;
            let decision = if allowed { "allowed" } else { "cancel" };
            self.audit(
                "write",
                json!({ "decision": decision, "kind": statement, "table": subject.table }),
            );
            return if allowed {
                Ok(new_approval())
            } else {
                Err(denied())
            };
        }
        let started = Instant::now();
        // Un dialogo a la vez en cada ventana: el plazo corre a la vista.
        let turn = self.host.app().agents.dialog_turn(&self.target.window);
        let _turn = tokio::select! {
            turn = turn.lock() => turn,
            () = self.cancel.cancelled() => return Err(cancelled()),
        };
        while started.elapsed() < APPROVALS_BUDGET {
            let rows = self.count(&effect.rows).await;
            let approval = new_approval();
            let details = json!({
                "sql": sql,
                "connection": self.target.destination.profile,
                "schema": self.target.default_schema,
                "subject": subject,
                "rows": rows,
                // Con un segundo menos, el reloj de la ventana nunca promete
                // un plazo que aqui ya vencio.
                "expiresInMs": (APPROVAL_LIFETIME.as_millis() - 1000) as u64,
                "statement": statement,
            });
            let answer = self
                .ask("confirm_write", details, APPROVAL_LIFETIME + EXPIRED_GRACE)
                .await;
            let decision = match &answer {
                Ok(value) => value["decision"].as_str().unwrap_or("cancel"),
                Err(error) if error.code == "timed_out" => "expired",
                Err(error) => {
                    self.audit("write", json!({ "decision": error.code }));
                    return Err(error.clone());
                }
            };
            let decision = match decision {
                "approve" if approval.expired() => "expired",
                "cancel" if approval.expired() => "expired",
                other => other,
            };
            self.audit(
                "write",
                json!({ "decision": decision, "kind": statement, "table": subject.table }),
            );
            match decision {
                "approve" => return Ok(approval),
                "renew" => {}
                "expired" => {
                    return Err(AgentError::new(
                        "expired",
                        "The confirmation expired. Nothing was run. Ask the user before trying again.",
                        false,
                    ));
                }
                _ => return Err(denied()),
            }
        }
        Err(AgentError::new(
            "expired",
            "The confirmation expired. Nothing was run.",
            false,
        ))
    }

    async fn count(&self, rows: &EffectRows) -> Option<u64> {
        let sql = match rows {
            EffectRows::Unknown => return None,
            EffectRows::Exactly(rows) => return Some(*rows),
            EffectRows::Count(sql) => sql,
        };
        let connector = {
            let mut connections = self
                .host
                .app()
                .connections
                .lock()
                .expect("connections mutex poisoned");
            let wanted = Wanted::Generation(self.target.generation);
            let active = connection_of(&mut connections, &self.target.window, wanted).ok()?;
            Arc::clone(&active.connector)
        };
        let result = isolated(
            &*connector,
            sql,
            IsolatedAccess::ReadOnly,
            QueryExecutionOptions::rows(1),
            EFFECT_TIMEOUT,
            (self.cancel, &QueryCancel::default()),
        )
        .await;
        match result {
            QueryExecutionResult::ResultSet { rows, .. } => {
                rows.first()?.first()?.as_deref()?.parse().ok()
            }
            _ => None,
        }
    }

    /// Lo que sabe el agente de lo que paso.
    async fn answer(
        &self,
        sql: &str,
        response: ExecuteQueryResponse,
        approved: bool,
    ) -> Result<Value, AgentError> {
        let ExecuteQueryResponse::Completed { result, .. } = response else {
            // La sentencia ya no se clasifica igual que al aprobarla.
            return Err(AgentError::new(
                "denied",
                "The approval no longer matches the statement. Nothing was run.",
                true,
            ));
        };
        match result {
            QueryExecutionResult::Command {
                affected_rows,
                execution_time_ms,
            } => {
                self.audit(
                    "query",
                    json!({ "outcome": "command", "affectedRows": affected_rows }),
                );
                Ok(
                    json!({ "status": "done", "affectedRows": affected_rows, "ms": execution_time_ms }),
                )
            }
            QueryExecutionResult::Error {
                message,
                code,
                position,
            } => {
                self.audit("query", json!({ "outcome": "error", "code": code }));
                Err(database_error(
                    self.target.dialect,
                    sql,
                    &message,
                    code,
                    position,
                ))
            }
            QueryExecutionResult::ResultSet {
                columns,
                rows,
                row_count,
                execution_time_ms,
                truncated,
            } => {
                self.audit(
                    "query",
                    json!({ "outcome": "rows", "columns": names(&columns), "rows": row_count }),
                );
                let mut answer = json!({
                    "status": "done",
                    "columns": columns.iter().map(|column| json!({ "name": column.name, "type": column.data_type })).collect::<Vec<_>>(),
                    "rowCount": row_count,
                    "moreRows": truncated,
                    "ms": execution_time_ms,
                    "shownIn": if approved { "the results panel of a console" } else { "nowhere: the user does not see this read. To show rows use show_data" },
                    "rowsShared": false,
                });
                if self.include_rows && !rows.is_empty() {
                    let (sample, bytes) = shareable(&rows);
                    let shared = self.may_share(&columns, sample, bytes).await;
                    // Una modificacion ya ocurrio: que falle la pregunta por
                    // sus filas no la convierte en un error que se repite.
                    if if approved {
                        shared.unwrap_or(false)
                    } else {
                        shared?
                    } {
                        answer["rowsShared"] = json!(true);
                        answer["omittedRows"] = json!(rows.len() - sample.len());
                        answer["rows"] = json!(sample);
                    } else {
                        answer["reason"] =
                            json!("The user did not allow sending rows. Continue without them.");
                    }
                }
                Ok(answer)
            }
        }
    }

    async fn permitted(&self, permission: Permission) -> Result<bool, AgentError> {
        permitted(
            self.host,
            self.session,
            Some(self.target.generation),
            permission,
            self.cancel,
        )
        .await
    }

    async fn may_share(
        &self,
        columns: &[QueryColumn],
        sample: &[QueryRow],
        bytes: usize,
    ) -> Result<bool, AgentError> {
        let sizes = json!({ "columns": names(columns), "rows": sample.len(), "bytes": bytes });
        let shared = self.permitted(Permission::Share).await?;
        self.audit(
            "rows",
            json!({ "decision": if shared { "sent" } else { "denied" }, "sent": sizes }),
        );
        Ok(shared)
    }
}

fn denied() -> AgentError {
    AgentError::new(
        "denied",
        "The user did not approve it. Nothing was run. Do not retry unless asked.",
        false,
    )
}

fn cancelled() -> AgentError {
    AgentError::new("cancelled", "The action was cancelled.", false)
}

fn names(columns: &[QueryColumn]) -> Vec<&str> {
    columns.iter().map(|column| column.name.as_str()).collect()
}

/// Las primeras filas que caben, y cuanto ocupan ya escritas.
fn shareable(rows: &[QueryRow]) -> (&[QueryRow], usize) {
    let mut bytes = 0;
    let mut kept = 0;
    for row in rows.iter().take(MAX_SHARED_ROWS) {
        let size = serde_json::to_string(row).map_or(usize::MAX, |text| text.len());
        if bytes + size > MAX_SHARED_BYTES {
            break;
        }
        bytes += size;
        kept += 1;
    }
    (&rows[..kept], bytes)
}

/// El error que lee el agente. El texto del servidor puede llevar valores de
/// las filas (`Key (email)=(ana@...) already exists`, o lo que una rutina
/// quiera lanzar): se queda en Rowly. Sale el codigo, una explicacion propia y
/// los nombres citados que ya estaban en la sentencia del agente.
pub(crate) fn database_error(
    dialect: Dialect,
    sql: &str,
    message: &Message,
    code: Option<String>,
    position: Option<u64>,
) -> AgentError {
    let own = |code: &str, text: &str| AgentError::new(code, text, true);
    let text = match (message, code.as_deref()) {
        (_, Some(TIMED_OUT)) => {
            return own(
                TIMED_OUT,
                "The query took too long and was stopped. Make it cheaper.",
            );
        }
        (_, Some(CANCELLED)) => return cancelled(),
        (_, Some(CONNECTION_CHANGED)) => {
            return own(
                CONNECTION_CHANGED,
                "The database connection changed. Nothing was run. Read the context again.",
            );
        }
        (_, Some(OUTCOME_UNKNOWN)) => {
            return AgentError::new(
                OUTCOME_UNKNOWN,
                "The server did not say whether the change was applied. Tell the user; do not retry.",
                false,
            );
        }
        // Lo dice el motor de Rowly, sin la base: solo habla del texto.
        (_, Some(TOO_LARGE)) => {
            return own(
                TOO_LARGE,
                "A single row is over the size limit. Select fewer columns.",
            );
        }
        (Message::Raw(text), Some(UNREADABLE)) => {
            format!("The statement could not be read: {text}")
        }
        (_, None) => "The database did not answer. The user can see why in Rowly DB.".into(),
        (message, Some(code)) => {
            let mut known = dialect.definition().statement_errors.iter();
            match known.find(|(known, _)| *known == code) {
                Some((_, text)) => format!("{text}{}", mentioned(message, sql)),
                None => {
                    "The database rejected the statement. The user can see the message in Rowly DB."
                        .into()
                }
            }
        }
    };
    AgentError {
        details: Some(json!({ "databaseCode": code, "position": position })),
        ..own("database_error", &text)
    }
}

/// Los nombres entre comillas del mensaje que el agente ya habia escrito.
fn mentioned(message: &Message, sql: &str) -> String {
    let Message::Raw(text) = message else {
        return String::new();
    };
    let word = |c: char| c.is_alphanumeric() || c == '_';
    let written: Vec<&str> = sql.split(|c| !word(c)).collect();
    let mut names: Vec<&str> = text
        .split(['"', '\'', '`'])
        .skip(1)
        .step_by(2)
        .flat_map(|quoted| quoted.split(|c| !word(c)))
        .filter(|name| !name.is_empty() && written.contains(name))
        .collect();
    names.dedup();
    if names.is_empty() {
        return String::new();
    }
    format!(" Near: {}.", names.join(", "))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::engine_context::{ConnectionEngineContext, SessionMode};
    use crate::services::agent_bridge::Outcome;
    use crate::services::agent_bridge::tests::{TestHost, session};
    use khipu_driver_core::{
        ConnectionConfig, DbConnector, DriverError, NamedObject, RowSink, SchemaObjects,
        ServerIdentity, TlsStatus, TransactionError, TransactionStatement,
    };
    use std::pin::Pin;
    use std::sync::Mutex;
    use tokio::sync::mpsc::UnboundedReceiver;

    pub(crate) type Ran = Arc<Mutex<Vec<(String, IsolatedAccess)>>>;

    /// Un servidor que apunta lo que corre: una tabla de tres clientes.
    struct Fake(Ran);

    #[async_trait::async_trait]
    impl DbConnector for Fake {
        async fn connect(_: &ConnectionConfig) -> Result<Self, DriverError> {
            unimplemented!()
        }
        fn server(&self) -> ServerIdentity {
            unimplemented!()
        }
        fn tls_status(&self) -> TlsStatus {
            TlsStatus::default()
        }
        async fn list_schemas(&self) -> Result<Vec<String>, DriverError> {
            unimplemented!()
        }
        async fn current_schema(&self) -> Result<String, DriverError> {
            unimplemented!()
        }
        async fn list_names(&self) -> Result<Vec<NamedObject>, DriverError> {
            unimplemented!()
        }
        async fn introspect_schema(&self, _: &str) -> Result<SchemaObjects, DriverError> {
            unimplemented!()
        }
        async fn table_definition(&self, _: &str, _: &str) -> Result<String, DriverError> {
            unimplemented!()
        }
        /// Solo las pruebas del usuario: el agente nunca usa una sesion.
        fn execute_query<'a>(
            &'a self,
            sql: &'a str,
            options: QueryExecutionOptions,
        ) -> Pin<Box<dyn Future<Output = QueryExecutionResult> + Send + 'a>> {
            assert_ne!(
                options.session, 0,
                "el agente no usa la sesion de la consola"
            );
            self.0
                .lock()
                .unwrap()
                .push((sql.to_string(), IsolatedAccess::ReadWrite));
            Box::pin(async {
                QueryExecutionResult::Command {
                    affected_rows: 1,
                    execution_time_ms: 0,
                }
            })
        }
        fn execute_isolated<'a>(
            &'a self,
            sql: &'a str,
            access: IsolatedAccess,
            _: QueryExecutionOptions,
            cancel: &'a QueryCancel,
        ) -> Pin<Box<dyn Future<Output = QueryExecutionResult> + Send + 'a>> {
            Box::pin(async move {
                self.0.lock().unwrap().push((sql.to_string(), access));
                if sql.contains("lenta") {
                    while !cancel.is_requested() {
                        tokio::time::sleep(Duration::from_millis(20)).await;
                    }
                    return QueryExecutionResult::Error {
                        message: "canceling statement".into(),
                        code: Some("57014".into()),
                        position: None,
                    };
                }
                if sql.contains("sneaky") && access == IsolatedAccess::ReadOnly {
                    return QueryExecutionResult::Error {
                        message: "read-only transaction".into(),
                        code: Some("25006".into()),
                        position: None,
                    };
                }
                if access == IsolatedAccess::ReadWrite && !sql.contains("RETURNING") {
                    return QueryExecutionResult::Command {
                        affected_rows: 1,
                        execution_time_ms: 2,
                    };
                }
                let value = if sql.contains("COUNT(*)") {
                    "1"
                } else {
                    "Emilia"
                };
                QueryExecutionResult::ResultSet {
                    columns: vec![QueryColumn {
                        name: "name".into(),
                        data_type: "text".into(),
                        nullable: None,
                    }],
                    rows: vec![vec![Some(value.into())]],
                    row_count: 1,
                    execution_time_ms: 2,
                    truncated: false,
                }
            })
        }
        fn execute_in_transaction<'a>(
            &'a self,
            _: &'a [TransactionStatement],
        ) -> Pin<Box<dyn Future<Output = Result<u64, TransactionError>> + Send + 'a>> {
            unimplemented!()
        }
        fn execute_script<'a>(
            &'a self,
            _: &'a [String],
        ) -> Pin<Box<dyn Future<Output = Result<(), khipu_driver_core::ScriptError>> + Send + 'a>>
        {
            unimplemented!()
        }
        fn stream_query<'a>(
            &'a self,
            _: &'a str,
            _: Option<u64>,
            _: &'a mut dyn RowSink,
            _: &'a QueryCancel,
        ) -> Pin<Box<dyn Future<Output = Result<u64, Message>> + Send + 'a>> {
            unimplemented!()
        }
    }

    /// La ventana "main" queda en una conexion nueva a `shop`.
    /// Deja la ventana solo con la conexion `generation` del perfil "p1".
    pub(crate) fn connect(state: &AppState, generation: u64) -> Ran {
        state.connections.lock().unwrap().close_window("main");
        add(state, generation, "p1")
    }

    /// Una conexion mas en la ventana.
    pub(crate) fn add(state: &AppState, generation: u64, profile: &str) -> Ran {
        let ran = Ran::default();
        let server = ServerIdentity {
            engine: "postgres",
            version: vec![18, 6],
            label: "PostgreSQL 18.6".into(),
        };
        let mode = SessionMode::default();
        let connection = ActiveConnection {
            connector: Arc::new(Fake(Arc::clone(&ran))),
            tunnel: None,
            dialect: Dialect::Postgres,
            production: false,
            destination: Destination::new(Some(profile.into()), "postgres", "db", 5432, "shop"),
            context: ConnectionEngineContext::new(generation, Dialect::Postgres, server, mode),
            pool_mode: mode,
            sessions: Default::default(),
            profile: Some(profile.into()),
            tls: TlsStatus::default(),
            default_schema: "shop".into(),
            available_schemas: Vec::new(),
            database: None,
            available_databases: Vec::new(),
            schemas: BTreeMap::new(),
            catalog: crate::state::build_catalog(&BTreeMap::new()),
        };
        state
            .connections
            .lock()
            .unwrap()
            .open("main", connection, false);
        ran
    }

    /// Corre `sql` con una ventana que contesta con `answers`, y devuelve lo
    /// que recibio el agente, lo que vio la ventana y lo que corrio.
    async fn play(
        sql: &str,
        include_rows: bool,
        answers: impl Fn(&str, usize) -> Option<Value>,
    ) -> (Result<Value, AgentError>, Vec<(&'static str, Value)>, Ran) {
        let host = Arc::new(TestHost::default());
        let ran = connect(&host.0, 1);
        let (access, mut events) = session(&host, "main").await;
        let asked = Mutex::new(Vec::new());
        let cancel = CancellationToken::new();
        let args = RunQuery {
            sql: sql.into(),
            params: BTreeMap::new(),
            connection: None,
            include_rows,
            skip_preview: true,
        };
        let result = tokio::select! {
            result = run_query(&*host, access.session, args, &cancel) => result,
            () = window(&host, access.session, &mut events, &asked, answers) => unreachable!(),
        };
        (result, asked.into_inner().unwrap(), ran)
    }

    async fn window(
        host: &TestHost,
        session: u64,
        events: &mut UnboundedReceiver<AgentEvent>,
        asked: &Mutex<Vec<(&'static str, Value)>>,
        answers: impl Fn(&str, usize) -> Option<Value>,
    ) {
        while let Some(event) = events.recv().await {
            let (id, action, args, open) = match event {
                AgentEvent::Request {
                    id,
                    action,
                    args,
                    generations,
                } => (id, action, args, generations),
                AgentEvent::Finished { args } => {
                    asked.lock().unwrap().push(("finished", args));
                    continue;
                }
                AgentEvent::Reading { reading } => {
                    asked.lock().unwrap().push(("reading", reading));
                    continue;
                }
                _ => continue,
            };
            let times = asked
                .lock()
                .unwrap()
                .iter()
                .filter(|(a, _)| *a == action)
                .count();
            asked.lock().unwrap().push((action, args));
            if let Some(answer) = answers(action, times) {
                host.0
                    .agents
                    .complete("main", session, id, &open, Outcome::Ok(answer));
            }
        }
        std::future::pending::<()>().await;
    }

    const UPDATE: &str = "UPDATE shop.orders SET paid = true WHERE id = 4821";
    /// Se pregunta siempre, con cualquier permiso.
    const WIPE: &str = "DELETE FROM shop.orders";

    fn mark_production(state: &AppState) {
        let mut connections = state.connections.lock().unwrap();
        let active = connection_of(&mut connections, "main", Wanted::Generation(1)).unwrap();
        active.production = true;
    }

    fn written(ran: &Ran) -> Vec<String> {
        ran.lock()
            .unwrap()
            .iter()
            .filter(|(_, access)| *access == IsolatedAccess::ReadWrite)
            .map(|(sql, _)| sql.clone())
            .collect()
    }

    #[tokio::test]
    async fn a_read_opens_nothing_and_the_agent_gets_no_rows() {
        let (result, asked, _) = play("SELECT name FROM shop.customers", false, |_, _| {
            Some(json!({}))
        })
        .await;
        let result = result.unwrap();
        assert_eq!(result["rowsShared"], false);
        assert_eq!(result["columns"][0]["name"], "name");
        assert!(!result.to_string().contains("Emilia"));
        // La ventana no se entera: ni una pestaña ni una pregunta.
        assert!(asked.is_empty());
    }

    #[tokio::test]
    async fn rows_leave_only_when_the_user_says_so() {
        for (answer, shared) in [
            (json!({ "allow": true }), true),
            (json!({ "allow": false }), false),
            (json!({}), false),
        ] {
            let (result, asked, _) = play("SELECT name FROM shop.customers", true, |_, _| {
                Some(answer.clone())
            })
            .await;
            let result = result.unwrap();
            assert_eq!(result["rowsShared"], shared);
            assert_eq!(result.to_string().contains("Emilia"), shared);
            assert_eq!(
                asked,
                [("ask_permission", json!({ "permission": "share" }))]
            );
        }
    }

    #[tokio::test]
    async fn a_write_runs_once_and_only_after_approval() {
        let approve = |action: &str, _| {
            Some(if action == "confirm_write" {
                json!({ "decision": "approve" })
            } else {
                json!({})
            })
        };
        let (result, asked, ran) = play(WIPE, false, approve).await;
        assert_eq!(result.unwrap()["affectedRows"], 1);
        assert_eq!(written(&ran), [WIPE]);
        let (action, details) = &asked[0];
        assert_eq!(*action, "confirm_write");
        assert_eq!(details["sql"], WIPE);
        assert_eq!(details["rows"], 1);
        assert_eq!(details["schema"], "shop");

        // Una lectura que por dentro modifica tambien pregunta.
        let (result, asked, ran) = play("SELECT sneaky()", false, approve).await;
        assert!(result.is_ok());
        assert_eq!(asked[0].0, "confirm_write");
        assert!(asked[0].1["rows"].is_null());
        assert_eq!(written(&ran).len(), 1);
    }

    /// El permiso se pide una vez, sin preguntar despues por cada cambio.
    #[tokio::test]
    async fn an_ordinary_change_asks_for_the_permission_only_once() {
        let host = Arc::new(TestHost::default());
        let ran = connect(&host.0, 1);
        let (access, mut events) = session(&host, "main").await;
        let cancel = CancellationToken::new();
        let asked = Mutex::new(Vec::new());
        let args = |sql: &str| RunQuery {
            sql: sql.into(),
            params: BTreeMap::new(),
            connection: None,
            include_rows: false,
            skip_preview: true,
        };
        let allow = std::sync::atomic::AtomicBool::new(false);
        let all = async {
            let run = |sql| run_query(&*host, access.session, args(sql), &cancel);
            assert_eq!(run(UPDATE).await.unwrap_err().code, "denied");
            assert!(written(&ran).is_empty());
            allow.store(true, std::sync::atomic::Ordering::Relaxed);
            for _ in 0..3 {
                assert_eq!(run(UPDATE).await.unwrap()["affectedRows"], 1);
            }
            // Ni con permiso se vacia una tabla sin preguntar.
            assert_eq!(run(WIPE).await.unwrap_err().code, "denied");
        };
        tokio::select! {
            () = all => {}
            () = window(&host, access.session, &mut events, &asked, |_, _| {
                Some(json!({ "allow": allow.load(std::sync::atomic::Ordering::Relaxed) }))
            }) => unreachable!(),
        }
        assert_eq!(written(&ran), [UPDATE; 3]);
        let asked = asked.into_inner().unwrap();
        let questions: Vec<_> = asked
            .iter()
            .filter(|(action, _)| *action != "finished")
            .map(|(action, _)| *action)
            .collect();
        assert_eq!(
            questions,
            ["ask_permission", "ask_permission", "confirm_write"]
        );
    }

    #[tokio::test]
    async fn in_production_every_change_is_confirmed_whatever_the_permission() {
        let host = Arc::new(TestHost::default());
        let ran = connect(&host.0, 1);
        let _ = host
            .0
            .agents
            .permissions
            .set(None, Permission::Change, true);
        mark_production(&host.0);
        let (access, mut events) = session(&host, "main").await;
        let cancel = CancellationToken::new();
        let asked = Mutex::new(Vec::new());
        let args = RunQuery {
            sql: UPDATE.into(),
            params: BTreeMap::new(),
            connection: None,
            include_rows: false,
            skip_preview: true,
        };
        let result = tokio::select! {
            result = run_query(&*host, access.session, args, &cancel) => result,
            () = window(&host, access.session, &mut events, &asked, |_, _| {
                Some(json!({ "decision": "cancel" }))
            }) => unreachable!(),
        };
        assert_eq!(result.unwrap_err().code, "denied");
        assert_eq!(asked.into_inner().unwrap()[0].0, "confirm_write");
        assert!(written(&ran).is_empty());
    }

    #[tokio::test]
    async fn an_applied_change_is_always_told_even_without_session_or_connection() {
        // La conexion cambia mientras se pregunta por las filas.
        let host = Arc::new(TestHost::default());
        connect(&host.0, 1);
        let (access, mut events) = session(&host, "main").await;
        let cancel = CancellationToken::new();
        let args = |sql: &str| RunQuery {
            sql: sql.into(),
            connection: None,
            params: BTreeMap::new(),
            include_rows: true,
            skip_preview: true,
        };
        let returning = format!("{WIPE} RETURNING name");
        let asked = Mutex::new(Vec::new());
        let result = tokio::select! {
            result = run_query(&*host, access.session, args(&returning), &cancel) => result,
            () = window(&host, access.session, &mut events, &asked, |action, _| {
                if action == "ask_permission" {
                    connect(&host.0, 2);
                    host.0.agents.close(access.session);
                }
                Some(json!({ "decision": "approve" }))
            }) => unreachable!(),
        };
        let result = result.unwrap();
        assert_eq!(
            (&result["status"], &result["rowsShared"]),
            (&json!("done"), &json!(false))
        );
        assert!(!result.to_string().contains("Emilia"));
        // La ventana lo supo por un aviso que no depende de la sesion.
        let asked = asked.into_inner().unwrap();
        assert!(asked.iter().any(|(action, _)| *action == "finished"));
        assert!(asked.iter().all(|(action, _)| *action != "show_result"));
    }

    #[tokio::test]
    async fn a_refusal_or_an_unknown_answer_runs_nothing() {
        for answer in [
            json!({ "decision": "cancel" }),
            json!({ "decision": true }),
            json!(null),
        ] {
            let (result, _, ran) = play(WIPE, false, |_, _| Some(answer.clone())).await;
            assert_eq!(result.unwrap_err().code, "denied");
            assert!(written(&ran).is_empty());
        }
    }

    #[tokio::test(start_paused = true)]
    async fn an_expired_confirmation_runs_nothing_and_can_be_asked_again() {
        // Nadie contesta.
        let (result, _, ran) = play(WIPE, false, |_, _| None).await;
        assert_eq!(result.unwrap_err().code, "expired");
        assert!(written(&ran).is_empty());
        // La pide otra vez y ahora si.
        let (result, asked, ran) = play(WIPE, false, |action, times| {
            Some(match (action, times) {
                ("confirm_write", 0) => json!({ "decision": "renew" }),
                ("confirm_write", _) => json!({ "decision": "approve" }),
                _ => json!({}),
            })
        })
        .await;
        assert!(result.is_ok());
        assert_eq!(
            asked.iter().filter(|(a, _)| *a == "confirm_write").count(),
            2
        );
        assert_eq!(written(&ran).len(), 1);
    }

    #[tokio::test]
    async fn reconnecting_with_the_dialog_open_runs_nothing() {
        let host = Arc::new(TestHost::default());
        connect(&host.0, 1);
        let (access, mut events) = session(&host, "main").await;
        let cancel = CancellationToken::new();
        let args = RunQuery {
            sql: WIPE.into(),
            connection: None,
            params: BTreeMap::new(),
            include_rows: false,
            skip_preview: true,
        };
        let asked = Mutex::new(Vec::new());
        let other = Mutex::new(Ran::default());
        let result = tokio::select! {
            result = run_query(&*host, access.session, args, &cancel) => result,
            () = window(&host, access.session, &mut events, &asked, |_, _| {
                *other.lock().unwrap() = connect(&host.0, 2);
                Some(json!({ "decision": "approve" }))
            }) => unreachable!(),
        };
        assert_eq!(result.unwrap_err().code, "connection_changed");
        assert!(other.lock().unwrap().lock().unwrap().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn closing_the_session_or_running_out_of_time_stops_the_server() {
        let (result, _, _) = play("SELECT 'lenta'", false, |_, _| Some(json!({}))).await;
        assert_eq!(result.unwrap_err().code, "timed_out");

        let host = Arc::new(TestHost::default());
        connect(&host.0, 1);
        let (access, _events) = session(&host, "main").await;
        let cancel = CancellationToken::new();
        let args = RunQuery {
            sql: "SELECT 'lenta'".into(),
            connection: None,
            params: BTreeMap::new(),
            include_rows: false,
            skip_preview: true,
        };
        let (result, ()) = tokio::join!(run_query(&*host, access.session, args, &cancel), async {
            tokio::time::sleep(Duration::from_secs(1)).await;
            host.0.agents.close(access.session);
        });
        assert_eq!(result.unwrap_err().code, "cancelled");
    }

    /// Con la ventana contestando `answers`, lo que recibe el agente.
    async fn show_it(
        sql: &str,
        answer: Value,
    ) -> (Result<Value, AgentError>, Vec<(&'static str, Value)>, Ran) {
        let host = Arc::new(TestHost::default());
        let ran = connect(&host.0, 1);
        let (access, mut events) = session(&host, "main").await;
        let asked = Mutex::new(Vec::new());
        let cancel = CancellationToken::new();
        let args = serde_json::from_value(json!({ "sql": sql, "label": "clientes" })).unwrap();
        let result = tokio::select! {
            result = show_data(&*host, access.session, args, &cancel) => result,
            () = window(&host, access.session, &mut events, &asked, |_, _| Some(answer.clone())) => unreachable!(),
        };
        (result, asked.into_inner().unwrap(), ran)
    }

    #[tokio::test]
    async fn data_goes_to_the_grid_and_the_agent_gets_where_it_is() {
        let (result, asked, _) = show_it(
            "SELECT name FROM shop.customers;",
            json!({ "tabId": "d1", "step": 0 }),
        )
        .await;
        let result = result.unwrap();
        assert_eq!(
            (&result["tabId"], &result["rowCount"]),
            (&json!("d1"), &json!(1))
        );
        assert!(!result.to_string().contains("Emilia"));
        // La grilla se entera antes de que lleguen las filas.
        assert_eq!(
            asked[0],
            ("reading", json!({ "tabId": null, "label": "clientes" }))
        );
        assert_eq!(asked[1].0, "show_data");
        assert_eq!(asked[1].1["sql"], "SELECT name FROM shop.customers");
        assert!(asked[1].1["response"].to_string().contains("Emilia"));
    }

    /// Ni con aprobacion: esta herramienta no es para modificar.
    #[tokio::test]
    async fn showing_data_never_writes_nor_asks_to() {
        for sql in [UPDATE, "SELECT sneaky()"] {
            let (result, asked, ran) = show_it(sql, json!({ "decision": "approve" })).await;
            assert_eq!(result.unwrap_err().code, "not_a_read");
            assert!(asked.iter().all(|(action, _)| *action == "reading"));
            assert!(written(&ran).is_empty());
        }
    }

    #[tokio::test]
    async fn changing_rows_is_shown_in_the_grid_before_it_can_be_asked() {
        let host = Arc::new(TestHost::default());
        let ran = connect(&host.0, 1);
        let (access, mut events) = session(&host, "main").await;
        let asked = Mutex::new(Vec::new());
        let cancel = CancellationToken::new();
        let args = serde_json::from_value(json!({ "sql": UPDATE })).unwrap();
        let result = tokio::select! {
            result = run_query(&*host, access.session, args, &cancel) => result,
            () = window(&host, access.session, &mut events, &asked, |_, _| {
                Some(json!({ "decision": "approve" }))
            }) => unreachable!(),
        };
        assert_eq!(result.unwrap_err().code, "preview_first");
        assert!(asked.into_inner().unwrap().is_empty());
        assert!(written(&ran).is_empty());
    }

    fn row(size: usize) -> QueryRow {
        vec![Some("x".repeat(size)), None]
    }

    #[test]
    fn what_leaves_is_capped_by_rows_and_by_bytes() {
        let small: Vec<QueryRow> = (0..500).map(|_| row(1)).collect();
        assert_eq!(shareable(&small).0.len(), MAX_SHARED_ROWS);
        let large: Vec<QueryRow> = (0..50).map(|_| row(10_000)).collect();
        let (kept, bytes) = shareable(&large);
        assert_eq!(kept.len(), 6);
        assert!(bytes <= MAX_SHARED_BYTES);
        // Una sola fila enorme no sale a medias: no sale.
        assert!(shareable(&[row(100_000)]).0.is_empty());
    }

    #[test]
    fn a_database_error_never_carries_row_values() {
        let read = |dialect, sql, text: &str, code: Option<&str>| {
            database_error(
                dialect,
                sql,
                &Message::from(text),
                code.map(Into::into),
                Some(8),
            )
        };
        let text = "duplicate key: Key (email)=('ana@ejemplo.com') already exists";
        for (dialect, code) in [
            (Dialect::Postgres, "23505"),
            (Dialect::MySql, "1062"),
            // Una rutina puede lanzar el codigo de un error de sintaxis.
            (Dialect::Postgres, "42601"),
        ] {
            let error = read(dialect, "SELECT f(email) FROM t", text, Some(code));
            assert!(!error.message.contains("ana"), "{}", error.message);
            assert_eq!(error.details.unwrap()["databaseCode"], code);
        }
        let sql = "SELECT nada FROM shop.t";
        for (dialect, code, text) in [
            (Dialect::Postgres, "42703", "column \"nada\" does not exist"),
            (
                Dialect::MariaDb,
                "1054",
                "Unknown column 'nada' in 'field list'",
            ),
        ] {
            let error = read(dialect, sql, text, Some(code));
            assert_eq!(error.message, "That column does not exist. Near: nada.");
            assert_eq!(error.details.unwrap()["position"], 8);
        }
        // Un fallo de red trae servidor y puerto.
        let error = read(
            Dialect::Postgres,
            sql,
            "could not connect to db.interna:5432",
            None,
        );
        assert!(!error.message.contains("interna"));
    }

    #[tokio::test]
    async fn with_several_connections_each_call_names_its_own() {
        let host = Arc::new(TestHost::default());
        let first = connect(&host.0, 1);
        let second = add(&host.0, 2, "p2");
        let (access, _events) = session(&host, "main").await;
        let cancel = CancellationToken::new();
        let read = |connection: Option<&str>| RunQuery {
            sql: "SELECT 1".into(),
            connection: connection.map(str::to_string),
            params: BTreeMap::new(),
            include_rows: false,
            skip_preview: false,
        };
        let session = access.session;
        let unnamed = run_query(&*host, session, read(None), &cancel).await;
        assert_eq!(unnamed.unwrap_err().code, "which_connection");
        let closed = run_query(&*host, session, read(Some("p3")), &cancel).await;
        assert_eq!(closed.unwrap_err().code, "not_connected");
        assert!(written(&first).is_empty() && written(&second).is_empty());

        run_query(&*host, session, read(Some("p2")), &cancel)
            .await
            .unwrap();
        assert!(first.lock().unwrap().is_empty());
        assert!(!second.lock().unwrap().is_empty());

        // Con una sola abierta, pero mas en el espacio, tampoco se elige.
        connect(&host.0, 3);
        host.0.connections.lock().unwrap().set_shared("main", true);
        let unnamed = run_query(&*host, session, read(None), &cancel).await;
        assert_eq!(unnamed.unwrap_err().code, "which_connection");
    }
}
