//! La sesion de agente: abrir su CLI en una terminal dedicada y contestar las
//! acciones que pide. Escribir, medir y cerrar son los comandos de la terminal
//! (terminal.rs): la sesion termina con ella.

use crate::services::agent_bridge::{self, AgentEvent, Host, Outcome};
use crate::services::agent_launch::{Agent, AgentState, state as cli_state};
use crate::state::AppState;
use crate::terminal::{self, TerminalInfo};
use khipu_driver_core::Message;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::Manager;
use tauri::ipc::{Channel, InvokeResponseBody};

struct TauriHost(tauri::AppHandle);

impl Host for TauriHost {
    fn app(&self) -> &AppState {
        self.0.state::<AppState>().inner()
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
    let label = window.label().to_string();
    let access = agent_bridge::open(host, &label, move |event| events.send(event).is_ok())
        .await
        .map_err(|e| failed(&e))?;
    let session = access.session;
    let command =
        tauri::async_runtime::spawn_blocking(move || agent.command(&program, &access, &dir)).await;
    let ended = app.clone();
    let opened = command.map_err(|e| failed(&e)).and_then(|command| {
        terminal::open(
            &state.terminals,
            &label,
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
        )
    });
    match opened {
        Ok(id) => Ok(AgentSessionInfo {
            session,
            terminal: TerminalInfo::agent(id),
        }),
        Err(error) => {
            state.agents.close(session);
            Err(error)
        }
    }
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
