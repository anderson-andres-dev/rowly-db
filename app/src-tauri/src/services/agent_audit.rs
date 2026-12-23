//! El registro local de lo que un agente pidio y de lo que se decidio: una
//! linea JSON por hecho, en la carpeta de la app. Sin SQL, filas, credenciales
//! ni textos de error: que se pidio, sobre que conexion y que paso.

use crate::services::agent_launch::Agent;
use serde_json::{Value, json};
use std::io::Write;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// Al pasar de aqui se guarda una copia y se empieza otro.
const MAX_BYTES: u64 = 1024 * 1024;

pub(crate) struct Entry<'a> {
    pub(crate) session: u64,
    pub(crate) agent: Agent,
    pub(crate) connection: Option<&'a str>,
    pub(crate) event: &'a str,
    pub(crate) details: Value,
}

/// Nunca frena lo que se registra: sin disco, se sigue sin registro.
pub(crate) fn record(dir: Option<&Path>, entry: &Entry<'_>) {
    let Some(dir) = dir else { return };
    let _ = append(dir, entry);
}

fn append(dir: &Path, entry: &Entry<'_>) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join("audit.jsonl");
    if std::fs::metadata(&path).is_ok_and(|file| file.len() > MAX_BYTES) {
        std::fs::rename(&path, dir.join("audit.1.jsonl"))?;
    }
    let at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs());
    let line = json!({
        "at": at,
        "session": entry.session,
        "agent": entry.agent,
        "connection": entry.connection,
        "event": entry.event,
        "details": entry.details,
    });
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?;
    writeln!(file, "{line}")
}
