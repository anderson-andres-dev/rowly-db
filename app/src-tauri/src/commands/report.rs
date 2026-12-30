//! Los datos de los reportes (services/report_query.rs).

use crate::services::report_query::{self, DatasetRequest, DatasetRun};
use crate::state::AppState;

#[tauri::command]
pub async fn read_report_dataset(
    request: DatasetRequest,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<DatasetRun, ()> {
    Ok(report_query::run(&state, window.label(), request).await)
}

/// Cuantas filas tiene un dataset que llego cortado, si se puede contar.
#[tauri::command]
pub async fn count_report_dataset(
    request: DatasetRequest,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<Option<u64>, ()> {
    Ok(report_query::count(&state, window.label(), request).await)
}
