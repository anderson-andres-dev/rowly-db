//! Ver y cambiar el codigo de una rutina, un trigger o una vista, y las
//! acciones del explorador sobre un objeto.

use crate::commands::results::production_write_allowed;
use crate::services::{object_actions, object_source};
use crate::state::{AppState, Wanted, with_connection};
use khipu_driver_core::{DbConnector, Message};
use khipu_engine::Dialect;
use khipu_engine::object_actions::{ActionPlan, ObjectAction};
use khipu_engine::object_source::{ObjectRef, ObjectSource};
use std::sync::Arc;

type Target = (Arc<dyn DbConnector>, Dialect, bool);

/// `confirmed`: `None` si solo se lee.
fn target(
    connection: Option<u64>,
    confirmed: Option<bool>,
    window: &tauri::Window,
    state: &tauri::State<'_, AppState>,
) -> Result<Target, Message> {
    with_connection(window, state, Wanted::Connection(connection), |active| {
        if let Some(confirmed) = confirmed {
            production_write_allowed(active.production, confirmed)?;
        }
        Ok((
            Arc::clone(&active.connector),
            active.dialect,
            active.grid_backslash_escapes(),
        ))
    })
}

#[tauri::command]
pub async fn load_object_source(
    connection: Option<u64>,
    object: ObjectRef,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<ObjectSource, Message> {
    let (connector, dialect, escapes) = target(connection, None, &window, &state)?;
    object_source::load(connector.as_ref(), dialect, escapes, &object).await
}

/// Lo que se ejecutaria para dejar `draft`. No cambia nada. `recreate`: borrar
/// y volver a crear una vista que no se puede reemplazar.
#[tauri::command]
pub async fn review_object_source(
    connection: Option<u64>,
    original: ObjectSource,
    draft: String,
    recreate: Option<bool>,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<object_source::Review, Message> {
    let (connector, dialect, escapes) = target(connection, None, &window, &state)?;
    let recreate = recreate.unwrap_or(false);
    object_source::review(
        connector.as_ref(),
        dialect,
        escapes,
        &original,
        &draft,
        recreate,
    )
    .await
}

/// `reviewed`: el objeto que devolvio la revision. `confirmed`: el usuario
/// confirmo su SQL.
#[tauri::command]
pub async fn apply_object_source(
    connection: Option<u64>,
    reviewed: ObjectSource,
    draft: String,
    confirmed: bool,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<object_source::Outcome, Message> {
    let (connector, dialect, escapes) = target(connection, Some(confirmed), &window, &state)?;
    object_source::apply(connector.as_ref(), dialect, escapes, &reviewed, &draft).await
}

/// Lo que haria una accion del explorador. No cambia nada.
#[tauri::command]
pub async fn review_object_action(
    connection: Option<u64>,
    object: ObjectRef,
    action: ObjectAction,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<ActionPlan, Message> {
    let (connector, dialect, escapes) = target(connection, None, &window, &state)?;
    object_actions::review(connector.as_ref(), dialect, escapes, &object, &action).await
}

/// `statements`: las revisadas. `confirmed`: el usuario las vio.
#[tauri::command]
pub async fn apply_object_action(
    connection: Option<u64>,
    object: ObjectRef,
    action: ObjectAction,
    statements: Vec<String>,
    confirmed: bool,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<object_actions::ActionOutcome, Message> {
    let (connector, dialect, escapes) = target(connection, Some(confirmed), &window, &state)?;
    object_actions::apply(
        connector.as_ref(),
        dialect,
        escapes,
        &object,
        &action,
        &statements,
    )
    .await
}
