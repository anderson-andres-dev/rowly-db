//! Crear y modificar tablas desde el formulario.

use crate::commands::results::production_write_allowed;
use crate::services::table_design;
use crate::state::{AppState, Wanted, with_connection};
use khipu_driver_core::{Message, TransactionError};
use khipu_engine::table_design::TableDraft;
use std::sync::Arc;

fn failed(message: Message) -> TransactionError {
    TransactionError {
        statement_index: None,
        message,
        code: None,
    }
}

/// La tabla que se va a modificar.
#[tauri::command]
pub async fn load_table_design(
    connection: Option<u64>,
    schema: String,
    table: String,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<TableDraft, Message> {
    let (connector, dialect, escapes) =
        with_connection(&window, &state, Wanted::Connection(connection), |active| {
            Ok((
                Arc::clone(&active.connector),
                active.dialect,
                active.grid_backslash_escapes(),
            ))
        })?;
    table_design::load(connector.as_ref(), dialect, escapes, &schema, &table).await
}

/// Lo que el formulario ofrece, sus avisos y el SQL del borrador. `original`:
/// la tabla que se modifica.
#[tauri::command(async)]
pub fn design_table(
    connection: Option<u64>,
    draft: TableDraft,
    original: Option<TableDraft>,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<table_design::Design, Message> {
    with_connection(&window, &state, Wanted::Connection(connection), |active| {
        Ok(table_design::design(
            active.dialect,
            active.grid_backslash_escapes(),
            &active.schemas,
            &draft,
            original.as_ref(),
        ))
    })
}

/// Crea la tabla o aplica sus cambios. `confirmed`: el usuario los confirmo en
/// la revision.
#[tauri::command]
pub async fn apply_table_design(
    connection: Option<u64>,
    draft: TableDraft,
    original: Option<TableDraft>,
    confirmed: Option<bool>,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<(), TransactionError> {
    let (connector, dialect, escapes) =
        with_connection(&window, &state, Wanted::Connection(connection), |active| {
            production_write_allowed(active.production, confirmed.unwrap_or(false))?;
            Ok((
                Arc::clone(&active.connector),
                active.dialect,
                active.grid_backslash_escapes(),
            ))
        })
        .map_err(failed)?;
    // Si otro la cambio mientras se editaba, los `ALTER` ya no son los revisados.
    if let Some(original) = &original {
        let now = table_design::load(
            connector.as_ref(),
            dialect,
            escapes,
            &original.schema,
            &original.name,
        )
        .await
        .map_err(failed)?;
        if now != *original {
            return Err(failed(Message::key("design.tableChanged")));
        }
    }
    let statements = with_connection(&window, &state, Wanted::Connection(connection), |active| {
        table_design::statements_to_apply(
            dialect,
            escapes,
            &active.schemas,
            &draft,
            original.as_ref(),
        )
    })
    .map_err(failed)?;
    connector.execute_in_transaction(&statements).await?;
    Ok(())
}
