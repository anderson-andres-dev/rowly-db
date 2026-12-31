//! Que filas pueden salir hacia un agente: el unico dueño de ese permiso.
//!
//! Se da por sesion de agente o, si el usuario lo pide, para una conexion y un
//! agente concretos (cada uno manda los datos a otra empresa). No hay permiso
//! global. El recordado se ata al perfil y a la huella de su destino: editar
//! el servidor o la base lo deja sin efecto.

use crate::services::agent_launch::Agent;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::Mutex;

/// A que base se esta conectado, para saber si un permiso es de ella.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Destination {
    /// El perfil guardado. Sin el, el permiso solo puede ser de la sesion.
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

/// Lo recordado en disco: por perfil, la huella y los agentes permitidos.
#[derive(Debug, Default, Serialize, Deserialize)]
struct Remembered {
    #[serde(default)]
    connections: BTreeMap<String, Grant>,
}

#[derive(Debug, Serialize, Deserialize)]
struct Grant {
    fingerprint: String,
    agents: Vec<Agent>,
}

#[derive(Default)]
pub(crate) struct RowConsent {
    sessions: Mutex<HashMap<u64, Vec<Destination>>>,
    /// Un solo escritor del archivo.
    file: Mutex<()>,
}

const FILE: &str = "row-consent.json";

/// `Err`: el archivo esta, pero no se pudo leer, y no se sabe que recuerda.
fn read(dir: Option<&Path>) -> std::io::Result<Remembered> {
    let Some(dir) = dir else {
        return Ok(Remembered::default());
    };
    match std::fs::read(dir.join(FILE)) {
        // Un contenido que no se entiende no da permiso a nadie.
        Ok(bytes) => Ok(serde_json::from_slice(&bytes).unwrap_or_default()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Remembered::default()),
        Err(error) => Err(error),
    }
}

fn write(dir: Option<&Path>, remembered: &Remembered) -> std::io::Result<()> {
    let dir = dir.ok_or(std::io::ErrorKind::NotFound)?;
    std::fs::create_dir_all(dir)?;
    // Entero o nada: un archivo a medias perderia los demas permisos.
    let partial = dir.join(format!("{FILE}.tmp"));
    std::fs::write(&partial, serde_json::to_vec_pretty(remembered)?)?;
    std::fs::rename(partial, dir.join(FILE))
}

impl RowConsent {
    pub(crate) fn allowed(
        &self,
        dir: Option<&Path>,
        session: u64,
        agent: Agent,
        destination: &Destination,
    ) -> bool {
        let in_session = self
            .sessions
            .lock()
            .expect("row consent mutex poisoned")
            .get(&session)
            .is_some_and(|granted| granted.contains(destination));
        // Si no se puede leer, no hay permiso.
        in_session
            || read(dir).is_ok_and(|remembered| remembered_for(&remembered, agent, destination))
    }

    /// `false`: no se pudo recordar, y vale solo para la sesion.
    pub(crate) fn grant(
        &self,
        dir: Option<&Path>,
        session: u64,
        agent: Agent,
        destination: &Destination,
        remember: bool,
    ) -> bool {
        let mut sessions = self.sessions.lock().expect("row consent mutex poisoned");
        let granted = sessions.entry(session).or_default();
        if !granted.contains(destination) {
            granted.push(destination.clone());
        }
        drop(sessions);
        let (true, Some(profile)) = (remember, &destination.profile) else {
            return !remember;
        };
        let _file = self.file.lock().expect("row consent file mutex poisoned");
        // Sin leerlo, escribir borraria lo recordado de las demas conexiones.
        let Ok(mut remembered) = read(dir) else {
            return false;
        };
        let entry = remembered
            .connections
            .entry(profile.clone())
            .and_modify(|grant| {
                if grant.fingerprint != destination.fingerprint {
                    grant.agents.clear();
                    grant.fingerprint.clone_from(&destination.fingerprint);
                }
            })
            .or_insert_with(|| Grant {
                fingerprint: destination.fingerprint.clone(),
                agents: Vec::new(),
            });
        if !entry.agents.contains(&agent) {
            entry.agents.push(agent);
        }
        write(dir, &remembered).is_ok()
    }

    /// Nadie recibe mas filas de `destination`: ni las sesiones abiertas, en
    /// ninguna ventana, ni lo recordado.
    pub(crate) fn revoke(
        &self,
        dir: Option<&Path>,
        destination: &Destination,
    ) -> std::io::Result<()> {
        for granted in self
            .sessions
            .lock()
            .expect("row consent mutex poisoned")
            .values_mut()
        {
            granted.retain(|granted| granted != destination);
        }
        let Some(profile) = &destination.profile else {
            return Ok(());
        };
        let _file = self.file.lock().expect("row consent file mutex poisoned");
        let mut remembered = read(dir)?;
        if remembered.connections.remove(profile).is_none() {
            return Ok(());
        }
        write(dir, &remembered)
    }

    /// La sesion termino: su permiso, con ella.
    pub(crate) fn forget(&self, session: u64) {
        self.sessions
            .lock()
            .expect("row consent mutex poisoned")
            .remove(&session);
    }
}

fn remembered_for(remembered: &Remembered, agent: Agent, destination: &Destination) -> bool {
    destination
        .profile
        .as_ref()
        .and_then(|profile| remembered.connections.get(profile))
        .is_some_and(|grant| {
            grant.fingerprint == destination.fingerprint && grant.agents.contains(&agent)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(std::path::PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("rowly-consent-{name}-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn shop(profile: Option<&str>, host: &str) -> Destination {
        Destination::new(profile.map(Into::into), "postgres", host, 5432, "shop")
    }

    #[test]
    fn a_session_permission_is_only_for_that_session_and_that_connection() {
        let folder = Folder::new("session");
        let dir = Some(folder.0.as_path());
        let consent = RowConsent::default();
        let here = shop(Some("p1"), "db");
        assert!(!consent.allowed(dir, 1, Agent::Codex, &here));
        assert!(consent.grant(dir, 1, Agent::Codex, &here, false));
        assert!(consent.allowed(dir, 1, Agent::Codex, &here));
        assert!(!consent.allowed(dir, 2, Agent::Codex, &here));
        assert!(!consent.allowed(dir, 1, Agent::Codex, &shop(Some("p2"), "db")));
        assert!(!consent.allowed(dir, 1, Agent::Codex, &shop(Some("p1"), "otro")));
        consent.forget(1);
        assert!(!consent.allowed(dir, 1, Agent::Codex, &here));
    }

    #[test]
    fn a_remembered_permission_is_per_agent_and_dies_with_its_destination() {
        let folder = Folder::new("remembered");
        let dir = Some(folder.0.as_path());
        let here = shop(Some("p1"), "db");
        assert!(RowConsent::default().grant(dir, 1, Agent::Codex, &here, true));
        // Otra ejecucion de la app, otra sesion.
        let later = RowConsent::default();
        assert!(later.allowed(dir, 9, Agent::Codex, &here));
        assert!(!later.allowed(dir, 9, Agent::Claude, &here));
        let edited = shop(Some("p1"), "otro-servidor");
        assert!(!later.allowed(dir, 9, Agent::Codex, &edited));
        // Permitir el destino nuevo no revive el viejo.
        assert!(later.grant(dir, 9, Agent::Claude, &edited, true));
        assert!(!later.allowed(dir, 10, Agent::Codex, &here));
        assert!(!later.allowed(dir, 10, Agent::Codex, &edited));

        later.revoke(dir, &edited).unwrap();
        assert!(!later.allowed(dir, 9, Agent::Claude, &edited));
        let text = std::fs::read_to_string(folder.0.join(FILE)).unwrap();
        assert!(!text.contains("otro-servidor"));
    }

    #[test]
    fn revoking_fails_when_what_is_remembered_cannot_be_read() {
        let folder = Folder::new("revoke-unread");
        let dir = Some(folder.0.as_path());
        let here = shop(Some("p1"), "db");
        // Una carpeta con el nombre del archivo: existe y no se puede leer.
        std::fs::create_dir(folder.0.join(FILE)).unwrap();
        let consent = RowConsent::default();
        assert!(!consent.grant(dir, 1, Agent::Codex, &here, true));
        assert!(consent.allowed(dir, 1, Agent::Codex, &here));
        assert!(consent.revoke(dir, &here).is_err());
        // Lo de las sesiones abiertas se corta igual.
        assert!(!consent.allowed(dir, 1, Agent::Codex, &here));
        std::fs::remove_dir(folder.0.join(FILE)).unwrap();
        assert!(consent.revoke(dir, &here).is_ok());
    }

    #[test]
    fn without_a_profile_or_a_readable_file_nothing_is_remembered() {
        let folder = Folder::new("unreadable");
        let dir = Some(folder.0.as_path());
        let consent = RowConsent::default();
        assert!(!consent.grant(dir, 1, Agent::Codex, &shop(None, "db"), true));
        assert!(!consent.allowed(dir, 2, Agent::Codex, &shop(None, "db")));
        std::fs::write(folder.0.join(FILE), "no es json").unwrap();
        assert!(!consent.allowed(dir, 2, Agent::Codex, &shop(Some("p1"), "db")));
    }
}
