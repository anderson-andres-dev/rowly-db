//! Conectar, desconectar, probar una conexion y las contrasenas guardadas.

use crate::engine_context::ConnectionEngineContext;
use crate::services::agent_privacy::Destination;
use crate::services::tunnel;
use crate::state::{ActiveConnection, AppState, build_catalog};
use crate::{credentials, drivers};
use khipu_driver_core::{ConnectionConfig, ConnectionErrorKind, DriverError, Message};
use khipu_ssh_tunnel::{ConfigHost, HostKey, TunnelConfig, TunnelError, TunnelErrorKind};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::atomic::Ordering;
use std::time::Instant;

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
    kind: FailureKind,
    detail: String,
    /// El servidor SSH que fallo.
    #[serde(skip_serializing_if = "Option::is_none")]
    ssh_host: Option<String>,
    /// Su clave, si es la primera vez o si cambio.
    #[serde(skip_serializing_if = "Option::is_none")]
    host_key: Option<Box<HostKey>>,
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
enum FailureKind {
    Database(ConnectionErrorKind),
    Tunnel(TunnelErrorKind),
}

impl ConnectFailure {
    fn database(kind: ConnectionErrorKind, detail: String) -> Self {
        Self {
            kind: FailureKind::Database(kind),
            detail,
            ssh_host: None,
            host_key: None,
        }
    }
}

impl From<TunnelError> for ConnectFailure {
    fn from(error: TunnelError) -> Self {
        Self {
            kind: FailureKind::Tunnel(error.kind),
            detail: error.detail,
            ssh_host: error.host,
            host_key: error.host_key,
        }
    }
}

impl From<DriverError> for ConnectFailure {
    fn from(error: DriverError) -> Self {
        match error {
            DriverError::Connection { kind, detail } => Self::database(kind, detail),
            // Ya conectado, fallo leer el catalogo inicial.
            DriverError::Query(detail) => Self::database(ConnectionErrorKind::Other, detail),
        }
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn connect(
    kind: drivers::DatabaseKind,
    config: ConnectionConfig,
    tunnel: Option<TunnelConfig>,
    production: Option<bool>,
    profile_id: Option<String>,
    // La ventana empieza de cero: se conecto desde la pantalla de conexiones.
    fresh: Option<bool>,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
) -> Result<Connected, ConnectFailure> {
    let tunnel = match tunnel {
        Some(tunnel) => {
            let profile = profile_id.as_deref();
            Some(tunnel::open(kind, &config, tunnel, profile, &state).await?)
        }
        None => None,
    };
    let reached = tunnel
        .as_ref()
        .map_or_else(|| config.clone(), |tunnel| tunnel::through(&config, tunnel));
    // Las lineas activas no cambian mientras se conecta: las capacidades que
    // fija el driver y la linea del contexto salen de la misma revision.
    let activation = crate::support::ACTIVATION.read().await;
    let connected = drivers::connect(kind, &reached).await?;
    let table_count = connected.default_objects.tables.len();
    let mut schemas = BTreeMap::new();
    schemas.insert(connected.default_schema.clone(), connected.default_objects);
    let catalog = build_catalog(&schemas);
    let session_mode = connected.session_mode;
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
        tunnel,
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
    tunnel: Option<TunnelConfig>,
) -> Result<TestReport, ConnectFailure> {
    let Some(mut tunnel) = tunnel else {
        let report = drivers::test_connection(kind, &config).await?;
        return Ok(TestReport {
            report,
            tunnel_ms: None,
        });
    };
    // El puerto elegido puede tenerlo la conexion abierta: aqui da igual cual.
    tunnel.local_port = 0;
    let start = Instant::now();
    let tunnel = tunnel::start(kind, &config, tunnel).await?;
    let tunnel_ms = start.elapsed().as_millis() as u64;
    let report = drivers::test_connection(kind, &tunnel::through(&config, &tunnel)).await?;
    Ok(TestReport {
        report,
        tunnel_ms: Some(tunnel_ms),
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TestReport {
    #[serde(flatten)]
    report: drivers::TestConnectionReport,
    /// Lo que tardo en abrirse el tunel SSH, si lo hay.
    tunnel_ms: Option<u64>,
}

/// Entra al servidor SSH sin llegar a la base. Lo que tardo, en milisegundos.
#[tauri::command]
pub async fn test_ssh_tunnel(tunnel: TunnelConfig) -> Result<u64, ConnectFailure> {
    let start = Instant::now();
    khipu_ssh_tunnel::check(&tunnel.servers).await?;
    Ok(start.elapsed().as_millis() as u64)
}

/// Los servidores con nombre de `~/.ssh/config`.
#[tauri::command]
pub async fn ssh_config_hosts() -> Vec<ConfigHost> {
    tauri::async_runtime::spawn_blocking(khipu_ssh_tunnel::config_hosts)
        .await
        .unwrap_or_default()
}

/// Anota en `~/.ssh/known_hosts` la clave que el usuario vio y acepto.
#[tauri::command]
pub async fn trust_ssh_host(host: String, port: u16, key: String) -> Result<(), Message> {
    khipu_ssh_tunnel::trust(&host, port, &key).map_err(|error| Message::from(error.to_string()))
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

    #[tokio::test]
    async fn a_tunnel_failure_says_which_server_and_hides_the_secret() {
        let tunnel: TunnelConfig = serde_json::from_value(serde_json::json!({
            "servers": [{
                "host": "127.0.0.1", "port": 1, "username": "ana",
                "auth": "password", "secret": "hunter2", "useSshConfig": false
            }]
        }))
        .unwrap();
        let config: ConnectionConfig = serde_json::from_value(serde_json::json!({
            "host": "db", "port": 5432, "database": "", "username": "x", "password": "y"
        }))
        .unwrap();
        let error = tunnel::start(drivers::DatabaseKind::Postgres, &config, tunnel)
            .await
            .unwrap_err();
        let failure = serde_json::to_value(ConnectFailure::from(error)).unwrap();
        assert_eq!(failure["kind"], "sshUnreachable");
        assert_eq!(failure["sshHost"], "127.0.0.1");
        assert!(!failure.to_string().contains("hunter2"));
    }
}
