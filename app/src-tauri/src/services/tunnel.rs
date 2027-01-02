//! El tunel SSH de una conexion: abrirlo antes de hablar con la base y decir
//! por donde se llega.

use crate::drivers::DatabaseKind;
use crate::state::AppState;
use khipu_driver_core::{ConnectionConfig, Message, QueryExecutionResult, TlsMode};
use khipu_ssh_tunnel::{Tunnel, TunnelConfig, TunnelError};
use std::sync::Arc;

/// Solo «Verificar CA y host» necesita que la base conserve su nombre: los
/// drivers comparan el certificado con el host al que se conectan.
fn socket_name(kind: DatabaseKind, config: &ConnectionConfig) -> Option<String> {
    (config.tls_mode == TlsMode::VerifyIdentity).then(|| kind.socket_name(config.port))
}

/// El tunel a la base de `config`. Otra conexion que ya llega por el mismo
/// camino lo comparte: cambiar de base no abre otra sesion SSH.
pub(crate) async fn open(
    kind: DatabaseKind,
    config: &ConnectionConfig,
    tunnel: TunnelConfig,
    profile: Option<&str>,
    state: &AppState,
) -> Result<Arc<Tunnel>, TunnelError> {
    let socket = socket_name(kind, config);
    let open = state
        .connections
        .lock()
        .expect("connections mutex poisoned")
        .tunnels();
    if let Some((_, same)) = open
        .iter()
        .find(|(_, open)| open.leads_to(&tunnel, &config.host, config.port, socket.as_deref()))
    {
        return Ok(Arc::clone(same));
    }
    // Un puerto elegido pasa del tunel anterior del perfil al nuevo.
    for (owner, previous) in &open {
        if owner.as_deref() == profile && previous.port() == tunnel.local_port {
            previous.yield_port();
        }
    }
    start(kind, config, tunnel).await.map(Arc::new)
}

pub(crate) async fn start(
    kind: DatabaseKind,
    config: &ConnectionConfig,
    tunnel: TunnelConfig,
) -> Result<Tunnel, TunnelError> {
    let socket = socket_name(kind, config);
    Tunnel::open(tunnel, &config.host, config.port, socket.as_deref()).await
}

/// Como se llega a la base de `config` por `tunnel`.
pub(crate) fn through(config: &ConnectionConfig, tunnel: &Tunnel) -> ConnectionConfig {
    let mut reached = config.clone();
    match tunnel.socket() {
        Some(socket) => reached.socket = Some(socket.to_owned()),
        None => {
            reached.host = "127.0.0.1".into();
            reached.port = tunnel.port();
        }
    }
    reached
}

/// Una sentencia que fallo porque se corto el tunel: el driver solo sabe que
/// su conexion se cerro. `openings`, las del tunel cuando empezo.
pub(crate) fn explain_cut(
    result: QueryExecutionResult,
    tunnel: Option<&Tunnel>,
    openings: u64,
) -> QueryExecutionResult {
    match (result, tunnel) {
        // Con codigo, contesto el servidor.
        (QueryExecutionResult::Error { code: None, .. }, Some(tunnel))
            if tunnel.is_cut() || tunnel.openings() != openings =>
        {
            QueryExecutionResult::Error {
                message: Message::key("query.tunnelCut"),
                code: None,
                position: None,
            }
        }
        (result, _) => result,
    }
}
