//! La sesion SQL de cada consola: si tiene una transaccion abierta y cerrarla.

use crate::state::AppState;
use khipu_driver_core::Message;
use std::sync::Arc;

/// Suelta las sesiones de `console` en todas las conexiones de la ventana: al
/// cerrarla o al cambiar su conexion. El servidor revierte lo que quedara
/// abierto.
#[tauri::command]
pub fn close_console_session(
    console: String,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) {
    let mut connections = state
        .connections
        .lock()
        .expect("connections mutex poisoned");
    for active in connections.of_window(window.label()) {
        active.close_session(&console);
    }
}

/// Si `console` tiene una transaccion abierta en alguna de sus sesiones. Se le
/// pregunta al servidor en la propia sesion.
#[tauri::command]
pub async fn console_in_transaction(
    console: String,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<bool, Message> {
    let sessions: Vec<_> = state
        .connections
        .lock()
        .expect("connections mutex poisoned")
        .of_window(window.label())
        .filter_map(|active| {
            let session = active.sessions.get(&console)?;
            Some((Arc::clone(&active.connector), session.id))
        })
        .collect();
    for (connector, session) in sessions {
        let open = connector
            .in_transaction(session)
            .await
            .map_err(|e| Message::from(e.to_string()))?;
        if open {
            return Ok(true);
        }
    }
    Ok(false)
}
