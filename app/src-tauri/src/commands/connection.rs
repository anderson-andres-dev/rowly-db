//! Conectar, desconectar, probar una conexion y las contrasenas guardadas.

use crate::engine_context::ConnectionEngineContext;
use crate::services::agent_privacy::Destination;
use crate::state::{ActiveConnection, AppState, build_catalog, read_session_mode};
use crate::{credentials, drivers};
use khipu_driver_core::{ConnectionConfig, ConnectionErrorKind, DriverError, Message};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::atomic::Ordering;
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Connected {
    connection: u64,
    table_count: usize,
}

/// Why connecting (or testing a connection) failed: the cause, which the
/// frontend explains in the app's language, and the raw detail to copy.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConnectFailure {
    kind: ConnectionErrorKind,
    detail: String,
}

impl From<DriverError> for ConnectFailure {
    fn from(error: DriverError) -> Self {
        match error {
            DriverError::Connection { kind, detail } => Self { kind, detail },
            // Ya conectado, fallo leer el catalogo inicial.
            DriverError::Query(detail) => Self {
                kind: ConnectionErrorKind::Other,
                detail,
            },
        }
    }
}

#[tauri::command]
pub async fn connect(
    kind: drivers::DatabaseKind,
    config: ConnectionConfig,
    production: Option<bool>,
    profile_id: Option<String>,
    // La ventana empieza de cero: se conecto desde la pantalla de conexiones.
    fresh: Option<bool>,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<Connected, ConnectFailure> {
    // Las lineas activas no cambian mientras se conecta: las capacidades que
    // fija el driver y la linea del contexto salen de la misma revision.
    let activation = crate::support::ACTIVATION.read().await;
    let connected = drivers::connect(kind, &config).await?;
    let table_count = connected.default_objects.tables.len();
    let mut schemas = BTreeMap::new();
    schemas.insert(connected.default_schema.clone(), connected.default_objects);
    let catalog = build_catalog(&schemas);
    // El modo del pool, con el que empieza cada sesion de consola.
    let session_mode = read_session_mode(&*connected.connector, kind.dialect(), None)
        .await
        .unwrap_or_default();
    let profile = profile_id.clone();
    let destination = Destination::new(
        profile_id,
        connected.server.engine,
        &config.host,
        config.port,
        &config.database,
    );
    let generation = state.generations.fetch_add(1, Ordering::Relaxed) + 1;
    let context =
        ConnectionEngineContext::new(generation, kind.dialect(), connected.server, session_mode);
    drop(activation);

    let connection = ActiveConnection {
        connector: connected.connector,
        dialect: kind.dialect(),
        production: production.unwrap_or(false),
        destination,
        context,
        pool_mode: session_mode,
        sessions: Default::default(),
        profile: profile.clone(),
        tls: connected.tls,
        default_schema: connected.default_schema,
        available_schemas: connected.available_schemas,
        database: connected.database,
        available_databases: connected.available_databases,
        schemas,
        catalog,
    };
    let mut connections = state
        .connections
        .lock()
        .expect("connections mutex poisoned");
    connections.open(window.label(), connection, fresh.unwrap_or(false));
    let opened = connections
        .of_window(window.label())
        .find(|active| active.profile == profile)
        .map(|active| active.context.connection)
        .expect("the connection just opened");

    Ok(Connected {
        connection: opened,
        table_count,
    })
}

/// Cierra `connection`; las demas de la ventana siguen.
#[tauri::command]
pub fn disconnect(
    connection: Option<u64>,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) {
    if let Some(connection) = connection {
        state
            .connections
            .lock()
            .expect("connections mutex poisoned")
            .close(window.label(), connection);
    }
}

#[tauri::command]
pub async fn test_connection(
    kind: drivers::DatabaseKind,
    config: ConnectionConfig,
) -> Result<drivers::TestConnectionReport, ConnectFailure> {
    Ok(drivers::test_connection(kind, &config).await?)
}

#[tauri::command]
pub async fn save_connection_password(profile_id: String, password: String) -> Result<(), Message> {
    credentials::save(profile_id, password)
        .await
        .map_err(Message::from)
}

#[tauri::command]
pub async fn load_connection_password(profile_id: String) -> Result<Option<String>, Message> {
    credentials::load(profile_id).await.map_err(Message::from)
}

#[tauri::command]
pub async fn delete_connection_password(profile_id: String) -> Result<(), Message> {
    credentials::delete(profile_id).await.map_err(Message::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_connection_failure_keeps_its_shape() {
        let failure = ConnectFailure::from(DriverError::Connection {
            kind: ConnectionErrorKind::TlsUnavailable,
            detail: "no TLS".into(),
        });
        assert_eq!(
            serde_json::to_value(&failure).unwrap(),
            serde_json::json!({ "kind": "tlsUnavailable", "detail": "no TLS" })
        );
    }
}
