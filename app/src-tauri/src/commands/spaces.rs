//! Los espacios de trabajo guardados (services/spaces.rs).

use crate::services::spaces::{self, Space};
use khipu_driver_core::Message;
use std::path::PathBuf;
use tauri::Manager;

fn spaces_dir(app: &tauri::AppHandle) -> Result<PathBuf, Message> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|error| Message::from(error.to_string()))?;
    Ok(base.join("spaces"))
}

#[tauri::command]
pub async fn list_spaces(app: tauri::AppHandle) -> Result<Vec<Space>, Message> {
    spaces::list(&spaces_dir(&app)?).await
}

#[tauri::command]
pub async fn save_space(app: tauri::AppHandle, space: Space) -> Result<(), Message> {
    spaces::save(&spaces_dir(&app)?, &space).await
}

#[tauri::command]
pub async fn remove_space(app: tauri::AppHandle, id: String) -> Result<(), Message> {
    spaces::remove(&spaces_dir(&app)?, &id).await
}

/// Lo dice la ventana: su espacio reune mas de una conexion.
#[tauri::command]
pub fn set_window_shared(
    window: tauri::Window,
    state: tauri::State<'_, crate::state::AppState>,
    shared: bool,
) {
    state
        .connections
        .lock()
        .expect("connections mutex poisoned")
        .set_shared(window.label(), shared);
}

/// Lo dice la ventana: la carpeta de su espacio, el limite de los archivos del
/// agente.
#[tauri::command]
pub fn set_window_folder(
    window: tauri::Window,
    state: tauri::State<'_, crate::state::AppState>,
    folder: Option<String>,
) {
    state
        .agents
        .set_folder(window.label(), folder.map(std::path::PathBuf::from));
}
