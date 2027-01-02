//! Lo que el usuario permite a los agentes de IA: el unico dueño.
//!
//! Son dos permisos, para todos los agentes y todas las conexiones, y se
//! piden una sola vez: compartir informacion (filas y archivos del espacio) y
//! modificar datos. Se quitan en Ajustes. Modificar nunca cubre produccion ni
//! lo que elimina (`proposed_sql::ordinary_change`): eso se pregunta siempre.

use crate::services::agent_bridge::{AgentError, Host, ask_window, session_closed};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// A que base se esta conectado.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Destination {
    /// El perfil guardado.
    pub(crate) profile: Option<String>,
    fingerprint: String,
}

impl Destination {
    pub(crate) fn new(
        profile: Option<String>,
        engine: &str,
        host: &str,
        port: u16,
        database: &str,
    ) -> Self {
        let target = serde_json::json!([engine, host, port, database]).to_string();
        Self {
            profile,
            fingerprint: Sha256::digest(target.as_bytes())
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Permission {
    Share,
    Change,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Permissions {
    pub share: bool,
    pub change: bool,
}

impl Permissions {
    pub(crate) fn has(self, permission: Permission) -> bool {
        match permission {
            Permission::Share => self.share,
            Permission::Change => self.change,
        }
    }
}

#[derive(Default)]
pub(crate) struct AgentPermissions(Mutex<Option<Permissions>>);

const FILE: &str = "permissions.json";
/// Los permisos por conexion de antes: no valen como uno general.
const OLD_FILE: &str = "row-consent.json";
/// Lo que se espera una respuesta.
const PERMISSION_WAIT: Duration = Duration::from_secs(180);

/// Lo que no se puede leer no da permiso.
fn read(dir: Option<&Path>) -> Permissions {
    dir.and_then(|dir| std::fs::read(dir.join(FILE)).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write(dir: Option<&Path>, permissions: Permissions) -> std::io::Result<()> {
    let dir = dir.ok_or(std::io::ErrorKind::NotFound)?;
    std::fs::create_dir_all(dir)?;
    // Entero o nada: un archivo a medias quitaria el otro permiso.
    let partial = dir.join(format!("{FILE}.tmp"));
    std::fs::write(&partial, serde_json::to_vec_pretty(&permissions)?)?;
    std::fs::rename(partial, dir.join(FILE))?;
    let _ = std::fs::remove_file(dir.join(OLD_FILE));
    Ok(())
}

impl AgentPermissions {
    pub(crate) fn current(&self, dir: Option<&Path>) -> Permissions {
        let mut known = self.0.lock().expect("agent permissions mutex poisoned");
        *known.get_or_insert_with(|| read(dir))
    }

    /// Vale desde ya, aunque no se pueda guardar: `Err` dice que no durara.
    pub(crate) fn set(
        &self,
        dir: Option<&Path>,
        permission: Permission,
        allowed: bool,
    ) -> std::io::Result<()> {
        let mut known = self.0.lock().expect("agent permissions mutex poisoned");
        let next = known.get_or_insert_with(|| read(dir));
        match permission {
            Permission::Share => next.share = allowed,
            Permission::Change => next.change = allowed,
        }
        write(dir, *next)
    }
}

/// Si el usuario lo permite. Solo pregunta si todavia no lo hizo.
/// `expected`: la conexion para la que se pide, si es de una.
pub(crate) async fn permitted(
    host: &dyn Host,
    session: u64,
    expected: Option<u64>,
    permission: Permission,
    cancel: &CancellationToken,
) -> Result<bool, AgentError> {
    let broker = &host.app().agents;
    let dir = host.data_dir();
    let has = || broker.permissions.current(dir.as_deref()).has(permission);
    if has() {
        return Ok(true);
    }
    let window = broker.window_of(session).ok_or_else(session_closed)?;
    let turn = broker.dialog_turn(&window);
    let _turn = tokio::select! {
        turn = turn.lock() => turn,
        () = cancel.cancelled() => {
            return Err(AgentError::new("cancelled", "The action was cancelled.", false));
        }
    };
    // Mientras esperaba su turno, otra llamada pudo conseguirlo.
    if has() {
        return Ok(true);
    }
    let args = json!({ "permission": permission });
    let asked = ask_window(
        host.app(),
        session,
        expected,
        "ask_permission",
        args,
        PERMISSION_WAIT,
        cancel,
    );
    let allowed = match asked.await {
        Ok(answer) => answer["allow"] == json!(true),
        // Sin respuesta no hay permiso.
        Err(error) if error.code == "timed_out" => false,
        Err(error) => return Err(error),
    };
    if allowed {
        let _ = broker.permissions.set(dir.as_deref(), permission, true);
    }
    Ok(allowed)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(std::path::PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("rowly-permissions-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn each_permission_is_given_once_outlives_the_app_and_can_be_taken_back() {
        let folder = Folder::new("kept");
        let dir = Some(folder.0.as_path());
        let first = AgentPermissions::default();
        assert_eq!(first.current(dir), Permissions::default());
        first.set(dir, Permission::Share, true).unwrap();
        let later = AgentPermissions::default();
        assert!(later.current(dir).has(Permission::Share));
        assert!(!later.current(dir).has(Permission::Change));
        later.set(dir, Permission::Change, true).unwrap();
        later.set(dir, Permission::Share, false).unwrap();
        let change = Permissions {
            share: false,
            change: true,
        };
        assert_eq!(later.current(dir), change);
        assert_eq!(AgentPermissions::default().current(dir), change);
    }

    #[test]
    fn an_unreadable_file_or_an_old_permission_allows_nothing() {
        let folder = Folder::new("unreadable");
        let dir = Some(folder.0.as_path());
        std::fs::write(folder.0.join(OLD_FILE), r#"{"connections":{"p":{}}}"#).unwrap();
        std::fs::write(folder.0.join(FILE), "no es json").unwrap();
        let permissions = AgentPermissions::default();
        assert_eq!(permissions.current(dir), Permissions::default());
        permissions.set(dir, Permission::Share, true).unwrap();
        assert!(!folder.0.join(OLD_FILE).exists());
    }

    #[test]
    fn what_cannot_be_saved_still_counts_until_the_app_closes() {
        let permissions = AgentPermissions::default();
        assert!(permissions.set(None, Permission::Change, true).is_err());
        assert!(permissions.current(None).change);
        assert!(permissions.set(None, Permission::Change, false).is_err());
        assert!(!permissions.current(None).change);
    }
}
