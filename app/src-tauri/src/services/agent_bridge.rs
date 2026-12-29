//! El puente entre el CLI del agente y la ventana que lo abrio.
//!
//! Cada sesion tiene su servidor MCP en `127.0.0.1`, con puerto del sistema y
//! una capacidad aleatoria que solo viaja en el entorno del proceso. La ventana
//! y la generacion de la conexion las pone Rust: una herramienta no puede
//! elegirlas. Sin sesiones no hay listener, tareas ni canales.
//!
//! Una accion de interfaz sale por el canal de su ventana y espera una sola
//! respuesta (`complete`). Lo que llega tarde, repetido, de otra ventana o de
//! una conexion que ya cambio se descarta.

use crate::services::agent_launch::Agent;
use crate::services::agent_privacy::{Destination, RowConsent};
use crate::services::agent_tools::{self, Tool};
use crate::services::agent_usage::{self, Usage};
use crate::state::AppState;
use rmcp::handler::server::ServerHandler;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
    ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig,
};
use rmcp::service::{RequestContext, RoleServer};
use rmcp::transport::streamable_http_server::session::local::{LocalSessionManager, SessionConfig};
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

/// Lo mas grande que puede pedir el agente de una vez: una definicion de
/// reporte con sus consultas y un dibujo caben de sobra.
const MAX_REQUEST_BYTES: usize = 512 * 1024;
/// Acciones esperando a la ventana a la vez, por sesion.
const MAX_PENDING: usize = 16;
/// Conexiones abiertas a la vez, por sesion: un CLI usa dos o tres.
const MAX_CONNECTIONS: usize = 32;

/// El estado de la app visto desde una tarea del servidor MCP. En la app es el
/// `AppHandle`; en las pruebas, un `AppState` propio.
pub(crate) trait Host: Send + Sync + 'static {
    fn app(&self) -> &AppState;
    /// Donde guarda lo del agente: permisos y registro. `None`: no hay.
    fn data_dir(&self) -> Option<std::path::PathBuf>;
}

/// Lo que la ventana recibe por el canal de su sesion.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub(crate) enum AgentEvent {
    /// El CLI se conecto y pidio las herramientas.
    Ready,
    /// Una accion para el registro del frontend (lib/agent/actions.ts).
    Request {
        id: u64,
        action: &'static str,
        args: Value,
        /// Las conexiones para las que se pidio: la ventana no la atiende si
        /// alguna ya es otra.
        generations: Vec<u64>,
    },
    /// Como acabo una modificacion aprobada. Sin respuesta, y aunque la sesion
    /// ya se haya cerrado: el usuario la aprobo y tiene que saberlo.
    Finished { args: Value },
    /// Empezo una lectura para la grilla (`tabId` y `label`), que la espera a
    /// la vista. `null` cuando termina, como sea que termine.
    Reading { reading: Value },
    /// Lo que el CLI informa de su modelo, su contexto y su plan.
    Usage { usage: Usage },
    /// La accion ya no espera respuesta: la cancelo el CLI o vencio.
    Cancelled { id: u64 },
}

/// Un fallo que el agente puede leer: codigo estable, texto en ingles (lo lee
/// el modelo, no el usuario) y si tiene sentido repetir.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AgentError {
    pub(crate) code: String,
    pub(crate) message: String,
    pub(crate) retryable: bool,
    /// Alternativas de un destino ambiguo o la lista de errores de una
    /// definicion.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) details: Option<Value>,
}

impl AgentError {
    pub(crate) fn new(code: &str, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            retryable,
            details: None,
        }
    }
}

/// La respuesta de la ventana a una accion.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Outcome {
    Ok(Value),
    Error(AgentError),
}

pub(crate) type Send_ = Arc<dyn Fn(AgentEvent) -> bool + Send + Sync>;

struct Pending {
    reply: oneshot::Sender<Result<Value, AgentError>>,
    generations: Vec<u64>,
}

struct Session {
    window: String,
    agent: Agent,
    send: Send_,
    pending: HashMap<u64, Pending>,
    stop: CancellationToken,
    ready: bool,
}

/// Las sesiones de agente abiertas, por id.
#[derive(Default)]
pub(crate) struct AgentBroker {
    sessions: Mutex<HashMap<u64, Session>>,
    next: AtomicU64,
    /// Que filas puede recibir cada una.
    pub(crate) consent: RowConsent,
    /// El turno de los dialogos de cada ventana: de a uno.
    dialogs: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// La carpeta del espacio de cada ventana.
    folders: Mutex<HashMap<String, PathBuf>>,
    /// Las carpetas que cada sesion puede leer.
    files: Mutex<HashSet<(u64, PathBuf)>>,
}

/// Lo que necesita el proceso del CLI para llegar a su sesion. La capacidad no
/// se muestra ni con `Debug`.
pub(crate) struct Access {
    pub(crate) session: u64,
    pub(crate) port: u16,
    pub(crate) token: String,
}

impl std::fmt::Debug for Access {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Access")
            .field("session", &self.session)
            .field("port", &self.port)
            .finish_non_exhaustive()
    }
}

impl AgentBroker {
    fn lock(&self) -> MutexGuard<'_, HashMap<u64, Session>> {
        self.sessions.lock().expect("agent sessions mutex poisoned")
    }

    fn next_id(&self) -> u64 {
        self.next.fetch_add(1, Ordering::Relaxed) + 1
    }

    pub(crate) fn window_of(&self, session: u64) -> Option<String> {
        self.lock().get(&session).map(|s| s.window.clone())
    }

    /// La ventana y el agente de una sesion, y la señal de que termino.
    pub(crate) fn owner(&self, session: u64) -> Option<(String, Agent, CancellationToken)> {
        self.lock()
            .get(&session)
            .map(|s| (s.window.clone(), s.agent, s.stop.clone()))
    }

    /// Los agentes con permiso para recibir filas de `destination`.
    pub(crate) fn receiving(
        &self,
        dir: Option<&std::path::Path>,
        destination: &Destination,
    ) -> Vec<Agent> {
        let open: Vec<(u64, Agent)> = self.lock().iter().map(|(id, s)| (*id, s.agent)).collect();
        [Agent::Claude, Agent::Codex]
            .into_iter()
            .filter(|&agent| {
                // La sesion 0 no existe: solo mira lo recordado.
                std::iter::once(0)
                    .chain(open.iter().filter(|(_, a)| *a == agent).map(|(id, _)| *id))
                    .any(|session| self.consent.allowed(dir, session, agent, destination))
            })
            .collect()
    }

    /// El canal hacia la ventana de `session`, que la sobrevive.
    pub(crate) fn sender(&self, session: u64) -> Option<Send_> {
        self.lock().get(&session).map(|open| Arc::clone(&open.send))
    }

    pub(crate) fn dialog_turn(&self, window: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut dialogs = self.dialogs.lock().expect("agent dialogs mutex poisoned");
        Arc::clone(dialogs.entry(window.to_string()).or_default())
    }

    /// Lo dice la ventana: la carpeta abierta en su espacio.
    pub(crate) fn set_folder(&self, window: &str, folder: Option<PathBuf>) {
        let mut folders = self.folders.lock().expect("agent folders mutex poisoned");
        match folder.filter(|folder| folder.is_absolute()) {
            Some(folder) => folders.insert(window.to_string(), folder),
            None => folders.remove(window),
        };
    }

    pub(crate) fn folder(&self, window: &str) -> Option<PathBuf> {
        let folders = self.folders.lock().expect("agent folders mutex poisoned");
        folders.get(window).cloned()
    }

    pub(crate) fn may_use(&self, session: u64, folder: &Path) -> bool {
        let files = self.files.lock().expect("agent files mutex poisoned");
        files.contains(&(session, folder.to_path_buf()))
    }

    pub(crate) fn allow(&self, session: u64, folder: PathBuf) {
        let mut files = self.files.lock().expect("agent files mutex poisoned");
        files.insert((session, folder));
    }

    /// Invalida la capacidad, corta el listener y resuelve lo pendiente.
    pub(crate) fn close(&self, session: u64) {
        let Some(closed) = self.lock().remove(&session) else {
            return;
        };
        closed.stop.cancel();
        self.consent.forget(session);
        self.files
            .lock()
            .expect("agent files mutex poisoned")
            .retain(|(owner, _)| *owner != session);
        for (_, pending) in closed.pending {
            let _ = pending.reply.send(Err(session_closed()));
        }
    }

    pub(crate) fn close_window(&self, window: &str) {
        let ids: Vec<u64> = self
            .lock()
            .iter()
            .filter(|(_, session)| session.window == window)
            .map(|(id, _)| *id)
            .collect();
        for id in ids {
            self.close(id);
        }
        self.dialogs
            .lock()
            .expect("agent dialogs mutex poisoned")
            .remove(window);
    }

    pub(crate) fn close_all(&self) {
        let ids: Vec<u64> = self.lock().keys().copied().collect();
        for id in ids {
            self.close(id);
        }
    }

    /// La respuesta de `window` a la solicitud `request`. `false`: ya no
    /// esperaba nada, o no es suya.
    pub(crate) fn complete(
        &self,
        window: &str,
        session: u64,
        request: u64,
        open_now: &[u64],
        outcome: Outcome,
    ) -> bool {
        let pending = {
            let mut sessions = self.lock();
            match sessions.get_mut(&session) {
                Some(open) if open.window == window => open.pending.remove(&request),
                _ => None,
            }
        };
        let Some(pending) = pending else {
            return false;
        };
        let result = if !pending.generations.iter().all(|one| open_now.contains(one)) {
            Err(connection_changed())
        } else {
            match outcome {
                Outcome::Ok(value) => Ok(value),
                Outcome::Error(error) => Err(error),
            }
        };
        pending.reply.send(result).is_ok()
    }

    fn mark_ready(&self, session: u64) {
        let send = {
            let mut sessions = self.lock();
            match sessions.get_mut(&session) {
                Some(open) if !open.ready => {
                    open.ready = true;
                    Arc::clone(&open.send)
                }
                _ => return,
            }
        };
        send(AgentEvent::Ready);
    }
}

pub(crate) fn session_closed() -> AgentError {
    AgentError::new("session_closed", "The Rowly DB session ended.", false)
}

pub(crate) fn connection_changed() -> AgentError {
    AgentError::new(
        "connection_changed",
        "The database connection changed while the action was running. Read the context again.",
        true,
    )
}

/// Las generaciones de las conexiones abiertas en `window`.
pub(crate) fn generations(app: &AppState, window: &str) -> Vec<u64> {
    app.connections
        .lock()
        .expect("connections mutex poisoned")
        .generations(window)
}

/// Quita la solicitud si la espera termina antes que la respuesta (el CLI
/// cancelo o se fue) y avisa a la ventana.
struct Waiting<'a> {
    broker: &'a AgentBroker,
    session: u64,
    request: u64,
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        let send = {
            let mut sessions = self.broker.lock();
            let Some(session) = sessions.get_mut(&self.session) else {
                return;
            };
            if session.pending.remove(&self.request).is_none() {
                return;
            }
            Arc::clone(&session.send)
        };
        send(AgentEvent::Cancelled { id: self.request });
    }
}

/// Manda una accion a la ventana de la sesion y espera su respuesta.
/// `expected`: la conexion para la que se preparo; con otra no se manda.
pub(crate) async fn ask_window(
    app: &AppState,
    session: u64,
    expected: Option<u64>,
    action: &'static str,
    args: Value,
    timeout: std::time::Duration,
    cancel: &CancellationToken,
) -> Result<Value, AgentError> {
    let broker = &app.agents;
    let window = broker.window_of(session).ok_or_else(session_closed)?;
    let open_now = generations(app, &window);
    let generations = match expected {
        Some(expected) if !open_now.contains(&expected) => return Err(connection_changed()),
        Some(expected) => vec![expected],
        None => open_now,
    };
    let request = broker.next_id();
    let (reply, answer) = oneshot::channel();
    let send = {
        let mut sessions = broker.lock();
        let open = sessions.get_mut(&session).ok_or_else(session_closed)?;
        if open.pending.len() >= MAX_PENDING {
            return Err(AgentError::new(
                "busy",
                "Too many actions are waiting for Rowly DB. Wait for them to finish.",
                true,
            ));
        }
        open.pending.insert(
            request,
            Pending {
                reply,
                generations: generations.clone(),
            },
        );
        Arc::clone(&open.send)
    };
    let _waiting = Waiting {
        broker,
        session,
        request,
    };
    if !send(AgentEvent::Request {
        id: request,
        action,
        args,
        generations,
    }) {
        return Err(session_closed());
    }
    tokio::select! {
        answer = answer => answer.unwrap_or_else(|_| Err(session_closed())),
        () = cancel.cancelled() => Err(AgentError::new("cancelled", "The action was cancelled.", false)),
        () = tokio::time::sleep(timeout) => Err(AgentError::new(
            "timed_out",
            "Rowly DB did not answer in time. The action was discarded.",
            true,
        )),
    }
}

/// Registra una sesion de `window`, antes de buscar nada para ella: si la
/// ventana se cierra mientras el CLI arranca, `close_window` ya la encuentra.
pub(crate) fn register(
    app: &AppState,
    window: &str,
    agent: Agent,
    send: impl Fn(AgentEvent) -> bool + Send + Sync + 'static,
) -> u64 {
    let session = app.agents.next_id();
    app.agents.lock().insert(
        session,
        Session {
            window: window.to_string(),
            agent,
            send: Arc::new(send),
            pending: HashMap::new(),
            stop: CancellationToken::new(),
            ready: false,
        },
    );
    session
}

/// Abre la puerta de una sesion registrada: su listener y su capacidad.
pub(crate) async fn listen(host: Arc<dyn Host>, session: u64) -> std::io::Result<Access> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await?;
    let port = listener.local_addr()?.port();
    let token: String = rand::random::<[u8; 32]>()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let expected: [u8; 32] = Sha256::digest(token.as_bytes()).into();
    let stop = host
        .app()
        .agents
        .lock()
        .get(&session)
        .map(|open| open.stop.clone())
        .ok_or(std::io::ErrorKind::NotConnected)?;
    tokio::spawn(serve(listener, host, session, expected, stop));
    Ok(Access {
        session,
        port,
        token,
    })
}

/// Compara huellas y no textos: el tiempo no dice cuanto del token coincide.
fn authorized(headers: &http::HeaderMap, expected: &[u8; 32]) -> bool {
    headers
        .get(http::header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .is_some_and(|token| <[u8; 32]>::from(Sha256::digest(token.as_bytes())) == *expected)
}

async fn serve(
    listener: tokio::net::TcpListener,
    host: Arc<dyn Host>,
    session: u64,
    expected: [u8; 32],
    stop: CancellationToken,
) {
    let mut sessions = LocalSessionManager::default();
    // La sesion MCP vive lo que la de agente, no cinco minutos sin uso.
    let mut keep = SessionConfig::default();
    keep.keep_alive = None;
    sessions.session_config = keep;
    let reports = Arc::clone(&host);
    let service = StreamableHttpService::new(
        move || {
            Ok(AgentServer {
                host: Arc::clone(&host),
                session,
            })
        },
        Arc::new(sessions),
        StreamableHttpServerConfig::default()
            // Un navegador manda Origin; un CLI no.
            .enforce_origin_validation()
            .with_max_request_body_bytes(MAX_REQUEST_BYTES)
            .with_cancellation_token(stop.child_token()),
    );
    let slots = Arc::new(tokio::sync::Semaphore::new(MAX_CONNECTIONS));
    loop {
        let stream = tokio::select! {
            () = stop.cancelled() => return,
            accepted = listener.accept() => match accepted {
                Ok((stream, _)) => stream,
                Err(_) => {
                    // Sin descriptores libres, accept falla en el acto: sin
                    // la pausa seria un bucle activo.
                    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                    continue;
                }
            },
        };
        // Llenas, la que sobra se cierra.
        let Ok(slot) = Arc::clone(&slots).try_acquire_owned() else {
            continue;
        };
        let service = service.clone();
        let stop = stop.clone();
        let reports = Arc::clone(&reports);
        tokio::spawn(async move {
            let _slot = slot;
            let handler = hyper::service::service_fn(move |request: http::Request<_>| {
                let service = service.clone();
                let reports = Arc::clone(&reports);
                async move {
                    use http_body_util::{BodyExt, Empty, Limited};
                    let refused = if !authorized(request.headers(), &expected) {
                        Some(http::StatusCode::UNAUTHORIZED)
                    } else if request.uri().path() == agent_usage::PATH {
                        let body = Limited::new(request.into_body(), agent_usage::MAX_BYTES);
                        let usage = match body.collect().await {
                            Ok(body) => Usage::read(&body.to_bytes()),
                            Err(_) => None,
                        };
                        let known = usage
                            .zip(reports.app().agents.sender(session))
                            .is_some_and(|(usage, send)| send(AgentEvent::Usage { usage }));
                        let mut response = http::Response::new(Empty::new().boxed_unsync());
                        *response.status_mut() = if known {
                            http::StatusCode::NO_CONTENT
                        } else {
                            http::StatusCode::BAD_REQUEST
                        };
                        return Ok(response);
                    } else if request.uri().path() != "/mcp" {
                        Some(http::StatusCode::NOT_FOUND)
                    } else {
                        None
                    };
                    Ok::<_, std::convert::Infallible>(match refused {
                        Some(status) => {
                            let mut response = http::Response::new(Empty::new().boxed_unsync());
                            *response.status_mut() = status;
                            response
                        }
                        None => service.handle(request).await.map(BodyExt::boxed_unsync),
                    })
                }
            });
            let connection = hyper::server::conn::http1::Builder::new()
                .timer(hyper_util::rt::TokioTimer::new())
                .header_read_timeout(std::time::Duration::from_secs(10))
                .serve_connection(hyper_util::rt::TokioIo::new(stream), handler);
            tokio::select! {
                _ = connection => {}
                () = stop.cancelled() => {}
            }
        });
    }
}

/// El servidor MCP de una sesion.
#[derive(Clone)]
struct AgentServer {
    host: Arc<dyn Host>,
    session: u64,
}

impl ServerHandler for AgentServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("rowly", env!("CARGO_PKG_VERSION")))
            .with_instructions(agent_tools::INSTRUCTIONS)
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, rmcp::ErrorData> {
        self.host.app().agents.mark_ready(self.session);
        Ok(ListToolsResult::with_all_items(
            agent_tools::TOOLS.iter().map(Tool::describe).collect(),
        ))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, rmcp::ErrorData> {
        let tool = agent_tools::TOOLS
            .iter()
            .find(|tool| tool.name == request.name)
            .ok_or_else(|| {
                rmcp::ErrorData::invalid_params(format!("unknown tool {}", request.name), None)
            })?;
        let args = Value::Object(request.arguments.unwrap_or_default());
        let result = agent_tools::call(tool, &*self.host, self.session, args, &context.ct).await;
        Ok(match result {
            Ok(value) => CallToolResult::success(vec![ContentBlock::text(value.to_string())]),
            Err(error) => CallToolResult::error(vec![ContentBlock::text(
                serde_json::json!({ "error": error }).to_string(),
            )]),
        }
        .into())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::time::Duration;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::sync::mpsc;

    #[derive(Default)]
    pub(crate) struct TestHost(pub(crate) AppState);

    impl Host for TestHost {
        fn app(&self) -> &AppState {
            &self.0
        }

        fn data_dir(&self) -> Option<std::path::PathBuf> {
            None
        }
    }

    /// Una sesion de prueba: su acceso y lo que recibe su ventana.
    pub(crate) async fn session(
        host: &Arc<TestHost>,
        window: &str,
    ) -> (Access, mpsc::UnboundedReceiver<AgentEvent>) {
        let (sender, events) = mpsc::unbounded_channel();
        let id = register(&host.0, window, Agent::Claude, move |event| {
            sender.send(event).is_ok()
        });
        let access = listen(Arc::clone(host) as Arc<dyn Host>, id).await.unwrap();
        (access, events)
    }

    /// Un cliente MCP falso, sobre TCP: lo que hace un CLI, sin login ni red.
    async fn post(port: u16, token: Option<&str>, extra: &str, body: &Value) -> (u16, String) {
        post_to("/mcp", port, token, extra, body).await
    }

    async fn post_to(
        path: &str,
        port: u16,
        token: Option<&str>,
        extra: &str,
        body: &Value,
    ) -> (u16, String) {
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .unwrap();
        let body = body.to_string();
        let auth = token.map_or(String::new(), |t| format!("Authorization: Bearer {t}\r\n"));
        let request = format!(
            "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{auth}{extra}Content-Type: application/json\r\n\
             Accept: application/json, text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut answer = Vec::new();
        let _ = stream.read_to_end(&mut answer).await;
        let answer = String::from_utf8_lossy(&answer).to_string();
        let status = answer
            .split(' ')
            .nth(1)
            .and_then(|status| status.parse().ok())
            .unwrap_or(0);
        (status, answer)
    }

    fn initialize() -> Value {
        serde_json::json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
            "protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": { "name": "fake", "version": "0" } } })
    }

    /// Inicia la sesion MCP y devuelve su cabecera.
    async fn handshake(access: &Access) -> String {
        let (status, answer) = post(access.port, Some(&access.token), "", &initialize()).await;
        assert_eq!(status, 200, "{answer}");
        let id = answer
            .lines()
            .find_map(|line| {
                line.to_ascii_lowercase()
                    .strip_prefix("mcp-session-id: ")
                    .map(str::to_string)
            })
            .expect("mcp-session-id");
        let header = format!("Mcp-Session-Id: {id}\r\nMCP-Protocol-Version: 2025-06-18\r\n");
        let note = serde_json::json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
        assert_eq!(
            post(access.port, Some(&access.token), &header, &note)
                .await
                .0,
            202
        );
        header
    }

    fn call(name: &str, arguments: Value) -> Value {
        serde_json::json!({ "jsonrpc": "2.0", "id": 9, "method": "tools/call",
            "params": { "name": name, "arguments": arguments } })
    }

    fn open_table(table: &str) -> Value {
        call(
            "open_table",
            serde_json::json!({ "schema": "public", "table": table }),
        )
    }

    async fn next_request(events: &mut mpsc::UnboundedReceiver<AgentEvent>) -> (u64, Value) {
        loop {
            match tokio::time::timeout(Duration::from_secs(5), events.recv()).await {
                Ok(Some(AgentEvent::Request { id, args, .. })) => return (id, args),
                Ok(Some(_)) => {}
                other => panic!("sin solicitud: {other:?}"),
            }
        }
    }

    #[tokio::test]
    async fn only_the_session_capability_opens_the_door() {
        let host = Arc::new(TestHost::default());
        let (one, _events_one) = session(&host, "main").await;
        let (two, _events_two) = session(&host, "connection-2").await;
        assert_ne!(one.token, two.token);
        for token in [None, Some("nope"), Some(two.token.as_str())] {
            let (status, answer) = post(one.port, token, "", &initialize()).await;
            assert_eq!(status, 401);
            assert!(!answer.contains(&one.token));
        }
        // Un navegador (Origin) o un nombre que resuelve a loopback, tampoco.
        let origin = "Origin: http://evil.example\r\n";
        assert_eq!(
            post(one.port, Some(&one.token), origin, &initialize())
                .await
                .0,
            403
        );
        assert!(!format!("{one:?}").contains(&one.token));
    }

    #[tokio::test]
    async fn the_usage_reaches_its_window_only_with_the_capability() {
        let host = Arc::new(TestHost::default());
        let (one, mut events) = session(&host, "main").await;
        let report = serde_json::json!({ "model": { "display_name": "Sonnet" } });
        let path = agent_usage::PATH;
        let sent = |token| post_to(path, one.port, token, "", &report);
        assert_eq!(sent(Some("nope")).await.0, 401);
        assert!(events.try_recv().is_err());
        assert_eq!(sent(Some(&one.token)).await.0, 204);
        let event = serde_json::to_value(events.try_recv().unwrap()).unwrap();
        assert_eq!(event["type"], "usage");
        assert_eq!(event["usage"]["model"], "Sonnet");
    }

    #[tokio::test]
    async fn an_action_reaches_its_window_once_and_answers() {
        let host = Arc::new(TestHost::default());
        let (one, mut events_one) = session(&host, "main").await;
        let (_two, mut events_two) = session(&host, "connection-2").await;
        let header = handshake(&one).await;
        let asked = tokio::spawn(async move {
            post(one.port, Some(&one.token), &header, &open_table("cobros")).await
        });
        let (id, args) = next_request(&mut events_one).await;
        assert_eq!(
            args,
            serde_json::json!({ "schema": "public", "table": "cobros" })
        );
        let broker = &host.0.agents;
        let answer = || Outcome::Ok(serde_json::json!({ "status": "opened", "tabId": "t1" }));
        // Otra ventana no puede contestar por ella.
        assert!(!broker.complete("connection-2", one.session, id, &[], answer()));
        assert!(broker.complete("main", one.session, id, &[], answer()));
        // Una segunda respuesta no cuenta.
        assert!(!broker.complete("main", one.session, id, &[], answer()));
        assert!(asked.await.unwrap().1.contains("opened"));
        assert!(events_two.try_recv().is_err());
    }

    #[tokio::test]
    async fn a_reconnection_during_the_action_discards_its_answer() {
        let host = Arc::new(TestHost::default());
        crate::services::agent_query::tests::connect(&host.0, 4);
        let (one, mut events) = session(&host, "main").await;
        let header = handshake(&one).await;
        let session = one.session;
        let asked = tokio::spawn(async move {
            post(one.port, Some(&one.token), &header, &open_table("cobros")).await
        });
        let (id, _) = next_request(&mut events).await;
        // La ventana ya esta en otra conexion cuando contesta.
        crate::services::agent_query::tests::connect(&host.0, 5);
        host.0
            .agents
            .complete("main", session, id, &[5], Outcome::Ok(Value::Null));
        assert!(asked.await.unwrap().1.contains("connection_changed"));
    }

    #[tokio::test]
    async fn closing_the_session_revokes_and_resolves_what_was_pending() {
        let host = Arc::new(TestHost::default());
        let (one, mut events) = session(&host, "main").await;
        let port = one.port;
        let session = one.session;
        let app = Arc::clone(&host);
        let waiting = tokio::spawn(async move {
            ask_window(
                &app.0,
                session,
                None,
                "open_table",
                Value::Null,
                Duration::from_secs(30),
                &CancellationToken::new(),
            )
            .await
        });
        next_request(&mut events).await;
        host.0.agents.close_window("main");
        assert_eq!(waiting.await.unwrap().unwrap_err().code, "session_closed");
        assert!(host.0.agents.lock().is_empty());
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(
            tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn an_action_without_answer_times_out_and_tells_the_window() {
        let host = Arc::new(TestHost::default());
        let (one, mut events) = session(&host, "main").await;
        let error = ask_window(
            &host.0,
            one.session,
            None,
            "open_table",
            Value::Null,
            Duration::from_millis(30),
            &CancellationToken::new(),
        )
        .await
        .unwrap_err();
        assert_eq!(error.code, "timed_out");
        let (id, _) = next_request(&mut events).await;
        assert_eq!(events.recv().await, Some(AgentEvent::Cancelled { id }));
        assert!(
            !host
                .0
                .agents
                .complete("main", one.session, id, &[], Outcome::Ok(Value::Null))
        );
    }

    #[tokio::test]
    async fn arguments_outside_the_schema_never_reach_the_window() {
        let host = Arc::new(TestHost::default());
        let (one, mut events) = session(&host, "main").await;
        let header = handshake(&one).await;
        for arguments in [
            serde_json::json!({}),
            serde_json::json!({ "table": 7 }),
            serde_json::json!({ "table": "cobros", "window": "connection-2" }),
        ] {
            let body = call("open_table", arguments);
            let (_, answer) = post(one.port, Some(&one.token), &header, &body).await;
            assert!(answer.contains("invalid_arguments"), "{answer}");
        }
        let huge = open_table(&"x".repeat(MAX_REQUEST_BYTES));
        assert_eq!(
            post(one.port, Some(&one.token), &header, &huge).await.0,
            413
        );
        while let Ok(event) = events.try_recv() {
            assert!(!matches!(event, AgentEvent::Request { .. }));
        }
    }
}
