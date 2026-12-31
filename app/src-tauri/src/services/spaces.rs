//! Espacios de trabajo: un archivo JSON por espacio en
//! `<datos de la app>/spaces/<id>.json`. Guarda que conexiones reune; las
//! contrasenas siguen en el almacen del sistema. Las consolas, su carpeta y su
//! mosaico se guardan bajo el mismo id en el frontend.

use khipu_driver_core::Message;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tokio::io::AsyncWriteExt;

const VERSION: u32 = 1;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Space {
    pub version: u32,
    pub id: String,
    pub name: String,
    /// Ids de perfil, en el orden del explorador.
    pub connections: Vec<String>,
    /// Epoch ms; 0 si no se abrio nunca.
    pub last_opened_at: u64,
}

fn path_of(dir: &Path, id: &str) -> Result<PathBuf, Message> {
    let valid = !id.is_empty()
        && id.len() <= 120
        && id
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || char == '-' || char == '_');
    if !valid {
        return Err(Message::key("files.invalidName"));
    }
    Ok(dir.join(format!("{id}.json")))
}

fn io_failure(key: &str, path: &Path, error: impl ToString) -> Message {
    Message::key(key)
        .with("path", path.display())
        .with("error", error.to_string())
}

/// El archivo como espacio de esta version, o `None` si no se entiende.
fn parse(contents: &[u8]) -> Option<Space> {
    serde_json::from_slice::<Space>(contents)
        .ok()
        .filter(|space| space.version == VERSION)
}

/// Los que se pueden leer. Uno daniado o de otra version se deja como esta.
pub async fn list(dir: &Path) -> Result<Vec<Space>, Message> {
    let mut entries = match tokio::fs::read_dir(dir).await {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(io_failure("files.readFailed", dir, error)),
    };
    let mut spaces = Vec::new();
    while let Some(entry) = entries
        .next_entry()
        .await
        .map_err(|error| io_failure("files.readFailed", dir, error))?
    {
        let path = entry.path();
        if path.extension().is_none_or(|extension| extension != "json") {
            continue;
        }
        if let Ok(contents) = tokio::fs::read(&path).await {
            spaces.extend(parse(&contents));
        }
    }
    spaces.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(spaces)
}

/// Escribe en un temporal, lo asegura en disco y lo renombra: un corte deja el
/// archivo anterior entero. Uno que no se entiende se aparta antes, no se pisa.
pub async fn save(dir: &Path, space: &Space) -> Result<(), Message> {
    let path = path_of(dir, &space.id)?;
    let failed = |error: std::io::Error| io_failure("files.saveFailed", &path, error);
    tokio::fs::create_dir_all(dir).await.map_err(failed)?;
    match tokio::fs::read(&path).await {
        Ok(contents) if parse(&contents).is_none() => {
            tokio::fs::rename(&path, path.with_extension("json.broken"))
                .await
                .map_err(failed)?;
        }
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(failed(error)),
    }
    let json = serde_json::to_vec_pretty(space)
        .map_err(|error| io_failure("files.saveFailed", &path, error))?;
    let temporary = path.with_extension("json.tmp");
    let mut file = tokio::fs::File::create(&temporary).await.map_err(failed)?;
    file.write_all(&json).await.map_err(failed)?;
    file.sync_all().await.map_err(failed)?;
    drop(file);
    tokio::fs::rename(&temporary, &path).await.map_err(failed)
}

/// Deja de existir. Los perfiles y sus contrasenas no se tocan.
pub async fn remove(dir: &Path, id: &str) -> Result<(), Message> {
    let path = path_of(dir, id)?;
    match tokio::fs::remove_file(&path).await {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(io_failure("files.saveFailed", &path, error)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    fn scratch() -> PathBuf {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("rowly-spaces-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn space(id: &str, name: &str) -> Space {
        Space {
            version: VERSION,
            id: id.into(),
            name: name.into(),
            connections: vec![id.into()],
            last_opened_at: 7,
        }
    }

    #[tokio::test]
    async fn guarda_y_vuelve_a_leer() {
        let dir = scratch();
        assert_eq!(list(&dir).await.unwrap(), vec![]);
        save(&dir, &space("b", "Dos")).await.unwrap();
        save(&dir, &space("a", "Uno")).await.unwrap();
        save(&dir, &space("a", "Tienda")).await.unwrap();
        assert_eq!(
            list(&dir).await.unwrap(),
            vec![space("a", "Tienda"), space("b", "Dos")]
        );
        assert!(save(&dir, &space("../fuera", "x")).await.is_err());
        remove(&dir, "b").await.unwrap();
        remove(&dir, "b").await.unwrap();
        assert_eq!(list(&dir).await.unwrap(), vec![space("a", "Tienda")]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn un_corte_o_un_archivo_daniado_no_pierden_nada() {
        let dir = scratch();
        save(&dir, &space("a", "Uno")).await.unwrap();
        // Un corte a mitad del guardado deja solo el temporal.
        std::fs::write(dir.join("a.json.tmp"), "{\"ver").unwrap();
        assert_eq!(list(&dir).await.unwrap(), vec![space("a", "Uno")]);

        std::fs::write(dir.join("a.json"), "daniado").unwrap();
        assert_eq!(list(&dir).await.unwrap(), vec![]);
        save(&dir, &space("a", "Nuevo")).await.unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join("a.json.broken")).unwrap(),
            "daniado"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
