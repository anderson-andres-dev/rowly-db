//! La sesion de agente: abrir su CLI en una terminal dedicada y contestar las
//! acciones que pide. Escribir, medir y cerrar son los comandos de la terminal
//! (terminal.rs): la sesion termina con ella.

use crate::services::agent_bridge::{self, AgentEvent, Host, Outcome};
use crate::services::agent_launch::{Agent, AgentState, state as cli_state};
use crate::state::{AppState, Wanted, with_connection};
use crate::terminal::{self, TerminalInfo};
use khipu_driver_core::Message;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::Manager;
use tauri::ipc::{Channel, InvokeResponseBody};

/// Lo que IDW guarda en este equipo.
fn data_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join("idw"))
}

struct TauriHost(tauri::AppHandle);

impl Host for TauriHost {
    fn app(&self) -> &AppState {
        self.0.state::<AppState>().inner()
    }

    fn data_dir(&self) -> Option<PathBuf> {
        data_dir(&self.0)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionInfo {
    session: u64,
    terminal: TerminalInfo,
}

/// Que agente abrir y el tamaño de su terminal.
#[derive(Deserialize)]
pub struct AgentStart {
    agent: Agent,
    cols: u16,
    rows: u16,
}

fn failed(error: &dyn std::fmt::Display) -> Message {
    Message::key("agent.openFailed").with("error", error)
}

#[tauri::command]
pub async fn start_agent_session(
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
    start: AgentStart,
    output: Channel<InvokeResponseBody>,
    exit: Channel<Option<u32>>,
    events: Channel<AgentEvent>,
) -> Result<AgentSessionInfo, Message> {
    let AgentStart { agent, cols, rows } = start;
    let app = window.app_handle().clone();
    let label = window.label().to_string();
    // Lo primero: desde aqui, cerrar la ventana cancela el arranque.
    let session = agent_bridge::register(&state, &label, agent, move |event| {
        events.send(event).is_ok()
    });
    let started = launch(&app, session, &label, agent, (cols, rows), output, exit).await;
    if started.is_err() {
        state.agents.close(session);
    }
    started.map(|id| AgentSessionInfo {
        session,
        terminal: TerminalInfo::agent(id),
    })
}

/// Encuentra el CLI, abre la puerta de su sesion y lo arranca en su terminal.
async fn launch(
    app: &tauri::AppHandle,
    session: u64,
    label: &str,
    agent: Agent,
    (cols, rows): (u16, u16),
    output: Channel<InvokeResponseBody>,
    exit: Channel<Option<u32>>,
) -> Result<u32, Message> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| failed(&e))?
        .join("agent");
    std::fs::create_dir_all(&dir).map_err(|e| failed(&e))?;
    let program = tauri::async_runtime::spawn_blocking(move || agent.find())
        .await
        .map_err(|e| failed(&e))?
        .ok_or_else(|| Message::key("agent.missing"))?;

    let host: Arc<dyn Host> = Arc::new(TauriHost(app.clone()));
    let access = agent_bridge::listen(host, session)
        .await
        .map_err(|e| failed(&e))?;
    let command =
        tauri::async_runtime::spawn_blocking(move || agent.command(&program, &access, &dir))
            .await
            .map_err(|e| failed(&e))?
            .ok_or_else(|| Message::key("agent.notIsolated"))?;
    let state = app.state::<AppState>();
    let ended = app.clone();
    let id = terminal::open(
        &state.terminals,
        label,
        cols,
        rows,
        command,
        move |bytes| {
            let _ = output.send(InvokeResponseBody::Raw(bytes));
        },
        move |code| {
            // El CLI termino: su capacidad ya no abre nada.
            ended.state::<AppState>().agents.close(session);
            let _ = exit.send(code);
        },
    )?;
    // La ventana se cerro mientras arrancaba y su limpieza no vio este
    // proceso. Si es que el CLI ya termino, no hay nada que cerrar.
    if state.agents.window_of(session).is_none() {
        let _ = terminal::close(&state.terminals, label, id);
    }
    Ok(id)
}

/// La unica respuesta de la ventana a una accion. `generation`: la de la
/// conexion con la que se atendio. `false`: ya nadie la esperaba.
#[tauri::command]
pub fn complete_agent_request(
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
    session: u64,
    request: u64,
    generation: Option<u64>,
    outcome: Outcome,
) -> bool {
    state
        .agents
        .complete(window.label(), session, request, generation, outcome)
}

/// Los agentes que reciben filas de `connection`.
#[tauri::command]
pub fn agent_row_access(
    connection: Option<u64>,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<Agent>, Message> {
    let destination = with_connection(&window, &state, Wanted::Connection(connection), |active| {
        Ok(active.destination.clone())
    })?;
    let dir = data_dir(window.app_handle());
    Ok(state.agents.receiving(dir.as_deref(), &destination))
}

/// Ningun agente recibe mas filas de `connection`.
#[tauri::command]
pub fn revoke_agent_rows(
    connection: Option<u64>,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<(), Message> {
    let destination = with_connection(&window, &state, Wanted::Connection(connection), |active| {
        Ok(active.destination.clone())
    })?;
    let dir = data_dir(window.app_handle());
    state
        .agents
        .consent
        .revoke(dir.as_deref(), &destination)
        .map_err(|e| Message::key("agent.revokeFailed").with("error", e))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    agent: Agent,
    state: AgentState,
}

#[tauri::command]
pub async fn agent_status() -> Result<Vec<AgentStatus>, Message> {
    let checks = [Agent::Claude, Agent::Codex].map(|agent| {
        tauri::async_runtime::spawn_blocking(move || AgentStatus {
            agent,
            state: cli_state(agent),
        })
    });
    let mut found = Vec::new();
    for check in checks {
        found.push(check.await.map_err(|e| failed(&e))?);
    }
    Ok(found)
}
