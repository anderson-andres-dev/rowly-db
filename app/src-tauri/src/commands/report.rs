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
