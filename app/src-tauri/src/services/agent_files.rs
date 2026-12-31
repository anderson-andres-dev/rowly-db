//! Los archivos del espacio para el agente: solo los `.sql` de dentro de su
//! carpeta, con un permiso propio de la sesion. El agente nombra rutas
//! relativas y nunca ve donde esta la carpeta. Proponer no escribe en disco:
//! la ventana abre el texto sin guardar.

use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

use crate::services::agent_audit::{self, Entry};
use crate::services::agent_bridge::{AgentError, Host, ask_window};
use crate::services::sql_files;

/// Lo mas que se lee o se propone de una vez.
pub(crate) const MAX_FILE: usize = 256 * 1024;
const MAX_FILES: usize = 500;
/// Carpetas que se miran al listar, para que un arbol enorme no cuelgue.
const MAX_DIRS: usize = 500;
const PERMISSION_WAIT: Duration = Duration::from_secs(180);
const WINDOW_WAIT: Duration = Duration::from_secs(20);

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct FilePath {
    path: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Proposal {
    path: String,
    contents: String,
}

#[derive(Debug, Serialize, PartialEq)]
pub(crate) struct Listed {
    path: String,
    bytes: u64,
}

fn refused(code: &str, message: &str) -> AgentError {
    AgentError::new(code, message, false)
}

fn outside() -> AgentError {
    AgentError::new(
        "invalid_path",
        "Use a relative path to a .sql file inside the workspace folder, as list_files gives it. \
No \"..\", absolute paths, hidden names or links that leave the folder.",
        true,
    )
}

fn is_sql(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("sql"))
}

/// La ruta de `relative` dentro de `root`, ya comprobada en disco: ni ella ni
/// ninguna carpeta del camino lleva fuera.
pub(crate) fn resolve(root: &Path, relative: &str) -> Result<PathBuf, AgentError> {
    let asked = Path::new(relative);
    let plain = asked.components().all(|part| match part {
        Component::Normal(name) => !name.to_string_lossy().starts_with('.'),
        _ => false,
    });
    if relative.is_empty() || !plain || !is_sql(asked) {
        return Err(outside());
    }
    let inside = root.canonicalize().map_err(|_| no_folder())?;
    let path = root.join(asked);
    // Lo que exista se comprueba resuelto; de lo nuevo, su carpeta.
    let existing = match path.symlink_metadata() {
        Ok(_) => path.as_path(),
        Err(_) => path.parent().ok_or_else(outside)?,
    };
    match existing.canonicalize() {
        Ok(real) if real.starts_with(&inside) => Ok(path),
        _ => Err(outside()),
    }
}

/// Los `.sql` de la carpeta y sus subcarpetas, sin ocultos ni enlaces.
/// `true`: hay mas de los que se devuelven.
pub(crate) fn list(root: &Path) -> Result<(Vec<Listed>, bool), AgentError> {
    let mut found = Vec::new();
    let mut pending = vec![root.to_path_buf()];
    let mut seen = 0;
    let mut more = false;
    while let Some(dir) = pending.pop() {
        seen += 1;
        if seen > MAX_DIRS {
            more = true;
            break;
        }
        let entries = match std::fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(_) if dir == root => return Err(no_folder()),
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if entry.file_name().to_string_lossy().starts_with('.') || kind.is_symlink() {
                continue;
            }
            let path = entry.path();
            if kind.is_dir() {
                pending.push(path);
            } else if is_sql(&path)
                && let Ok(relative) = path.strip_prefix(root)
            {
                found.push(Listed {
                    path: relative.to_string_lossy().replace('\\', "/"),
                    bytes: entry.metadata().map_or(0, |metadata| metadata.len()),
                });
            }
        }
    }
    found.sort_by(|a, b| a.path.cmp(&b.path));
    more |= found.len() > MAX_FILES;
    found.truncate(MAX_FILES);
    Ok((found, more))
}

fn no_folder() -> AgentError {
    refused(
        "no_folder",
        "This workspace has no folder open. Ask the user to open one in the explorer.",
    )
}

/// La carpeta del espacio, ya autorizada para esta sesion.
struct Folder<'a> {
    host: &'a dyn Host,
    session: u64,
    root: PathBuf,
    cancel: &'a CancellationToken,
}

impl<'a> Folder<'a> {
    async fn open(
        host: &'a dyn Host,
        session: u64,
        cancel: &'a CancellationToken,
    ) -> Result<Folder<'a>, AgentError> {
        let broker = &host.app().agents;
        let window = broker
            .window_of(session)
            .ok_or_else(|| refused("session_closed", "The session ended."))?;
        let root = broker.folder(&window).ok_or_else(no_folder)?;
        let folder = Folder {
            host,
            session,
            root,
            cancel,
        };
        if broker.may_use(session, &folder.root) {
            return Ok(folder);
        }
        let turn = broker.dialog_turn(&window);
        let _turn = tokio::select! {
            turn = turn.lock() => turn,
            () = cancel.cancelled() => return Err(refused("cancelled", "The action was cancelled.")),
        };
        // Mientras esperaba su turno, otra llamada pudo conseguirlo.
        if broker.may_use(session, &folder.root) {
            return Ok(folder);
        }
        let details = json!({ "folder": folder.root });
        let answer = match folder.ask("share_files", details, PERMISSION_WAIT).await {
            Ok(answer) => answer,
            Err(error) if error.code == "timed_out" => Value::Null,
            Err(error) => return Err(error),
        };
        let allowed = answer["share"] == json!(true);
        folder.audit(json!({ "decision": if allowed { "session" } else { "denied" } }));
        if !allowed {
            return Err(refused(
                "denied",
                "The user did not allow reading the folder. Do not retry unless asked.",
            ));
        }
        broker.allow(session, folder.root.clone());
        Ok(folder)
    }

    async fn ask(
        &self,
        action: &'static str,
        args: Value,
        wait: Duration,
    ) -> Result<Value, AgentError> {
        ask_window(
            self.host.app(),
            self.session,
            None,
            action,
            args,
            wait,
            self.cancel,
        )
        .await
    }

    /// Sin rutas ni contenido: solo que se hizo y cuanto.
    fn audit(&self, details: Value) {
        let Some((_, agent, _)) = self.host.app().agents.owner(self.session) else {
            return;
        };
        agent_audit::record(
            self.host.data_dir().as_deref(),
            &Entry {
                session: self.session,
                agent,
                connection: None,
                event: "files",
                details,
            },
        );
    }

    /// El texto de un archivo que existe; `None` si todavia no existe.
    async fn text(&self, path: &Path) -> Result<Option<String>, AgentError> {
        let Ok(metadata) = tokio::fs::metadata(path).await else {
            return Ok(None);
        };
        // Un FIFO con nombre .sql dejaria la lectura esperando.
        if !metadata.is_file() {
            return Err(outside());
        }
        if metadata.len() > MAX_FILE as u64 {
            return Err(refused("too_large", "The file is over 256 KB."));
        }
        sql_files::read(path.to_string_lossy().into_owned())
            .await
            .map(|file| Some(file.contents))
            .map_err(|_| refused("unreadable", "The file could not be read."))
    }
}

pub(crate) async fn list_files(
    host: &dyn Host,
    session: u64,
    cancel: &CancellationToken,
) -> Result<Value, AgentError> {
    let folder = Folder::open(host, session, cancel).await?;
    let (files, more) = list(&folder.root)?;
    folder.audit(json!({ "decision": "listed", "files": files.len() }));
    Ok(json!({ "files": files, "more": more }))
}

pub(crate) async fn read_file(
    host: &dyn Host,
    session: u64,
    args: FilePath,
    cancel: &CancellationToken,
) -> Result<Value, AgentError> {
    let folder = Folder::open(host, session, cancel).await?;
    let path = resolve(&folder.root, &args.path)?;
    let contents = folder
        .text(&path)
        .await?
        .ok_or_else(|| AgentError::new("not_found", "No such file. Call list_files.", true))?;
    folder.audit(json!({ "decision": "read", "bytes": contents.len() }));
    Ok(json!({ "path": args.path, "contents": contents }))
}

pub(crate) async fn propose_file(
    host: &dyn Host,
    session: u64,
    args: Proposal,
    cancel: &CancellationToken,
) -> Result<Value, AgentError> {
    if args.contents.len() > MAX_FILE {
        return Err(refused("too_large", "The file is over 256 KB."));
    }
    let folder = Folder::open(host, session, cancel).await?;
    let path = resolve(&folder.root, &args.path)?;
    let saved = folder.text(&path).await?;
    folder
        .ask(
            "propose_file",
            json!({ "path": path, "contents": args.contents, "exists": saved.is_some() }),
            WINDOW_WAIT,
        )
        .await?;
    folder.audit(json!({ "decision": "proposed", "bytes": args.contents.len() }));
    Ok(json!({
        "status": "opened_unsaved",
        "path": args.path,
        "note": "Nothing was written to disk. The user decides whether to save it.",
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Temp(PathBuf);

    impl Temp {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("khipu-agent-files-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(dir.join("space/sub")).unwrap();
            std::fs::create_dir_all(dir.join("other")).unwrap();
            std::fs::write(dir.join("space/a.sql"), "select 1").unwrap();
            std::fs::write(dir.join("space/sub/b.sql"), "select 2").unwrap();
            std::fs::write(dir.join("space/notes.txt"), "x").unwrap();
            std::fs::write(dir.join("space/.hidden.sql"), "x").unwrap();
            std::fs::write(dir.join("other/secret.sql"), "select 'secret'").unwrap();
            Self(dir)
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn only_sql_files_inside_the_folder_resolve() {
        let temp = Temp::new("resolve");
        let root = temp.0.join("space");
        for good in ["a.sql", "sub/b.sql", "new.sql", "sub/new.SQL"] {
            assert_eq!(resolve(&root, good).unwrap(), root.join(good), "{good}");
        }
        let absolute = temp.0.join("other/secret.sql");
        for bad in [
            "",
            "../other/secret.sql",
            "sub/../../other/secret.sql",
            "./a.sql",
            absolute.to_str().unwrap(),
            "notes.txt",
            ".hidden.sql",
            "missing/new.sql",
        ] {
            assert!(resolve(&root, bad).is_err(), "{bad}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_that_leaves_the_folder_is_refused_and_not_listed() {
        use std::os::unix::fs::symlink;
        let temp = Temp::new("links");
        let root = temp.0.join("space");
        symlink(temp.0.join("other"), root.join("out")).unwrap();
        symlink(temp.0.join("other/secret.sql"), root.join("s.sql")).unwrap();
        symlink(temp.0.join("other/gone.sql"), root.join("dangling.sql")).unwrap();
        for bad in ["out/secret.sql", "out/new.sql", "s.sql", "dangling.sql"] {
            assert!(resolve(&root, bad).is_err(), "{bad}");
        }
        let (files, more) = list(&root).unwrap();
        let paths: Vec<&str> = files.iter().map(|file| file.path.as_str()).collect();
        assert_eq!(paths, ["a.sql", "sub/b.sql"]);
        assert!(!more);
    }
}
