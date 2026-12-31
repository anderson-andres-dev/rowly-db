//! Los reportes guardados y su exportacion (services/artifacts.rs).

use crate::services::artifacts::{self, Manifest, SaveRequest, Use, Version};
use khipu_driver_core::Message;
use std::path::{Path, PathBuf};
use tauri::Manager;

async fn on_disk<T: Send + 'static>(
    app: &tauri::AppHandle,
    run: impl FnOnce(&Path) -> Result<T, Message> + Send + 'static,
) -> Result<T, Message> {
    let root: PathBuf = app
        .path()
        .app_data_dir()
        .map_err(|error| Message::from(error.to_string()))?
        .join("idw")
        .join("reports");
    tauri::async_runtime::spawn_blocking(move || run(&root))
        .await
        .map_err(|error| Message::from(error.to_string()))?
}

#[tauri::command]
pub async fn list_saved_reports(
    app: tauri::AppHandle,
    profile: String,
) -> Result<Vec<Manifest>, Message> {
    on_disk(&app, move |root| Ok(artifacts::list(root, &profile))).await
}

#[tauri::command]
pub async fn read_saved_report(app: tauri::AppHandle, id: String) -> Result<Version, Message> {
    on_disk(&app, move |root| artifacts::read(root, &id)).await
}

#[tauri::command]
pub async fn save_report(app: tauri::AppHandle, request: SaveRequest) -> Result<Manifest, Message> {
    on_disk(&app, move |root| artifacts::save(root, request)).await
}

#[tauri::command]
pub async fn trash_saved_report(app: tauri::AppHandle, id: String) -> Result<(), Message> {
    on_disk(&app, move |root| artifacts::trash(root, &id)).await
}

#[tauri::command]
pub async fn log_report_use(app: tauri::AppHandle, id: String, used: Use) -> Result<(), Message> {
    on_disk(&app, move |root| artifacts::log(root, &id, &used)).await
}

#[tauri::command]
pub async fn write_report_html(
    app: tauri::AppHandle,
    path: String,
    contents: String,
    replace: bool,
) -> Result<(), Message> {
    on_disk(&app, move |_| {
        artifacts::write_html(&path, &contents, replace)
    })
    .await
}
