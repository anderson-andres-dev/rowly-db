//! Los reportes y explicaciones guardados: una carpeta por cada uno, en
//! `idw/reports` de los datos de la app, con un archivo por version que nunca
//! se reescribe. Es su unico dueño: la ventana no guarda copia ni indice.
//!
//! `manifest.json` dice cual es la version vigente y evita leer las
//! definiciones para listar. Cada version lleva tambien esos datos: si el
//! manifest falta o no se lee, sale de la ultima version sana. Nunca hay filas.

use khipu_driver_core::Message;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

const FORMAT: u32 = 1;
const MANIFEST: &str = "manifest.json";
/// Una definicion son 256 KB como mucho; el resto es el SQL que explica.
const MAX_BYTES: usize = 2 * 1024 * 1024;
const MAX_SAVED: usize = 1000;
const MAX_VERSIONS: u32 = 50;
const MAX_LOG: u64 = 256 * 1024;
const MAX_HTML: usize = 16 * 1024 * 1024;

/// Guardar compara y escribe: dos ventanas no pueden cruzarse.
static WRITING: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Manifest {
    format: u32,
    id: String,
    kind: Kind,
    title: String,
    /// El perfil de conexion con el que se guardo. Sin host ni usuario.
    profile: String,
    version: u32,
    created_at: u64,
    updated_at: u64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Kind {
    Report,
    Explanation,
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct Version {
    manifest: Manifest,
    /// La definicion y los valores con los que se guardo. La valida la ventana
    /// al abrirla, como la de un agente.
    content: Value,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SaveRequest {
    id: String,
    kind: Kind,
    title: String,
    profile: String,
    /// La version de la que parte; 0 si es nuevo.
    base_version: u32,
    content: Value,
}

/// Una ejecucion o una exportacion de lo guardado, sin una sola fila.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Use {
    version: u32,
    event: Event,
    values: Value,
    datasets: Vec<DatasetUse>,
    error: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Event {
    Run,
    Html,
    Print,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct DatasetUse {
    id: String,
    rows: u64,
    truncated: bool,
}

fn failure(key: &str, path: &Path, error: impl ToString) -> Message {
    Message::key(key)
        .with("path", path.display())
        .with("error", error.to_string())
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as u64)
}

fn folder(root: &Path, id: &str) -> Result<PathBuf, Message> {
    let valid = !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-');
    if !valid {
        return Err(Message::key("files.invalidName"));
    }
    Ok(root.join(id))
}

fn version_file(dir: &Path, version: u32) -> PathBuf {
    dir.join(format!("v{version}.json"))
}

/// Entero o nada: un corte deja el temporal, nunca un archivo a medias. El
/// temporal es siempre nuevo: no pisa uno ajeno ni lo comparten dos escrituras.
fn write_whole(path: &Path, contents: &[u8], replace: bool) -> std::io::Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(format!(
        ".{}-{}-{}.tmp",
        std::process::id(),
        now(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let temporary = path.with_file_name(name);
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)?;
    let written = file
        .write_all(contents)
        .and_then(|()| file.sync_all())
        .and_then(|()| {
            drop(file);
            if replace {
                fs::rename(&temporary, path)
            } else {
                publish_new(&temporary, path)
            }
        });
    if written.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    written
}

/// Lo pone en su sitio solo si no hay nada, de una vez. Donde no hay enlaces
/// duros (FAT) queda la comprobacion previa.
fn publish_new(temporary: &Path, path: &Path) -> std::io::Result<()> {
    match fs::hard_link(temporary, path) {
        Ok(()) => {
            let _ = fs::remove_file(temporary);
            Ok(())
        }
        Err(error) if error.kind() == ErrorKind::AlreadyExists || path.exists() => {
            Err(ErrorKind::AlreadyExists.into())
        }
        Err(_) => fs::rename(temporary, path),
    }
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    if fs::metadata(path).ok()?.len() > 2 * MAX_BYTES as u64 {
        return None;
    }
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

/// Los numeros de las versiones que hay, de la ultima a la primera.
fn versions(dir: &Path) -> Vec<u32> {
    let mut found: Vec<u32> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            name.to_str()?
                .strip_prefix('v')?
                .strip_suffix(".json")?
                .parse()
                .ok()
        })
        .collect();
    found.sort_unstable_by(|a, b| b.cmp(a));
    found
}

/// Lo vigente. La ultima version manda: si un corte la dejo escrita sin
/// anunciarla en el manifest, sale de ella. Una carpeta sin ninguna sana no
/// estorba a las demas.
fn manifest(dir: &Path) -> Option<Manifest> {
    let announced = read_json::<Manifest>(&dir.join(MANIFEST));
    let versions = versions(dir);
    if let Some(manifest) = announced
        && (manifest.format > FORMAT || versions.first() == Some(&manifest.version))
    {
        return Some(manifest);
    }
    latest(dir, &versions).map(|found| found.manifest)
}

/// La ultima version que se deja leer.
fn latest(dir: &Path, versions: &[u32]) -> Option<Version> {
    versions
        .iter()
        .find_map(|version| read_json(&version_file(dir, *version)))
}

/// Un reporte entero, por su ultima version sana.
fn open(dir: &Path) -> Result<Option<Version>, Message> {
    if manifest(dir).is_some_and(|manifest| manifest.format > FORMAT) {
        return Err(Message::key("report.newerFormat"));
    }
    Ok(latest(dir, &versions(dir)))
}

/// Los guardados de una conexion, el ultimo primero.
pub(crate) fn list(root: &Path, profile: &str) -> Vec<Manifest> {
    let mut found: Vec<Manifest> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let found = manifest(&entry.path())?;
            restore(root, &entry.path(), &found.id).then_some(found)
        })
        .filter(|manifest| manifest.profile == profile)
        .collect();
    found.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    found
}

/// Lo que vuelve de la papelera trae el nombre con el que se fue: se le
/// devuelve el suyo, si nadie lo ocupa.
fn restore(root: &Path, dir: &Path, id: &str) -> bool {
    match folder(root, id) {
        Ok(own) if own == dir => true,
        Ok(own) => {
            // Con el candado: quizas otra ventana lo esta mandando a la papelera.
            let _writing = WRITING
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            !own.exists() && fs::rename(dir, own).is_ok()
        }
        Err(_) => false,
    }
}

/// Como se llama en la papelera, para reconocerlo.
fn trash_name(manifest: &Manifest) -> String {
    let title: String = manifest
        .title
        .chars()
        .map(|c| {
            if c.is_control() || "\\/:*?\"<>|".contains(c) {
                ' '
            } else {
                c
            }
        })
        .collect();
    let short: String = manifest.id.chars().take(8).collect();
    format!("{} {short}", title.trim().trim_start_matches('.'))
}

pub(crate) fn read(root: &Path, id: &str) -> Result<Version, Message> {
    let dir = folder(root, id)?;
    open(&dir)?.ok_or_else(|| {
        Message::key(if manifest(&dir).is_some() {
            "report.damaged"
        } else {
            "report.missing"
        })
    })
}

pub(crate) fn save(root: &Path, request: SaveRequest) -> Result<Manifest, Message> {
    let _writing = WRITING
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let dir = folder(root, &request.id)?;
    let current = open(&dir)?.map(|found| found.manifest);
    let version = current.as_ref().map_or(0, |manifest| manifest.version);
    if version != request.base_version {
        return Err(Message::key("report.savedElsewhere"));
    }
    if version == 0 && fs::read_dir(root).map_or(0, Iterator::count) >= MAX_SAVED {
        return Err(Message::key("report.tooMany").with("count", MAX_SAVED));
    }
    let at = now();
    let next = Manifest {
        format: FORMAT,
        id: request.id,
        kind: request.kind,
        title: request.title,
        profile: request.profile,
        // Por encima de cualquier archivo que un corte haya dejado: el que ya
        // existe no se reescribe.
        version: versions(&dir)
            .first()
            .map_or(version, |last| version.max(*last))
            + 1,
        created_at: current.map_or(at, |manifest| manifest.created_at),
        updated_at: at,
    };
    let saved = Version {
        manifest: next,
        content: request.content,
    };
    let bytes = serde_json::to_vec(&saved).map_err(|error| Message::from(error.to_string()))?;
    if bytes.len() > MAX_BYTES {
        return Err(Message::key("report.tooLarge"));
    }
    fs::create_dir_all(&dir).map_err(|error| failure("files.saveFailed", &dir, error))?;
    let path = version_file(&dir, saved.manifest.version);
    write_whole(&path, &bytes, true).map_err(|error| failure("files.saveFailed", &path, error))?;
    // Ya esta guardado: con el manifest viejo o sin el, manda la version.
    let _ = write_whole(
        &dir.join(MANIFEST),
        json!(saved.manifest).to_string().as_bytes(),
        true,
    );
    tidy(&dir, saved.manifest.version);
    Ok(saved.manifest)
}

/// Quita los temporales de un corte y las versiones mas viejas.
fn tidy(dir: &Path, version: u32) {
    for old in versions(dir) {
        if old + MAX_VERSIONS <= version {
            let _ = fs::remove_file(version_file(dir, old));
        }
    }
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        if entry.path().extension().is_some_and(|kind| kind == "tmp") {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// A la papelera del sistema, como un archivo SQL.
pub(crate) fn trash(root: &Path, id: &str) -> Result<(), Message> {
    let _writing = WRITING
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let dir = folder(root, id)?;
    let named = manifest(&dir).map(|found| root.join(trash_name(&found)));
    let leaving = match named {
        Some(named) if !named.exists() && fs::rename(&dir, &named).is_ok() => named,
        _ => dir.clone(),
    };
    ::trash::delete(&leaving).map_err(|error| {
        let _ = fs::rename(&leaving, &dir);
        failure("files.trashFailed", &dir, error)
    })
}

/// Anota un uso. No guarda la definicion ni toca la version.
pub(crate) fn log(root: &Path, id: &str, used: &Use) -> Result<(), Message> {
    let _writing = WRITING
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let dir = folder(root, id)?;
    if !dir.is_dir() {
        return Err(Message::key("report.missing"));
    }
    let path = dir.join("uses.jsonl");
    let append = || {
        if fs::metadata(&path).is_ok_and(|file| file.len() > MAX_LOG) {
            fs::rename(&path, dir.join("uses.1.jsonl"))?;
        }
        let mut line = json!(used);
        line["at"] = json!(now());
        let mut file = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)?;
        writeln!(file, "{line}")
    };
    append().map_err(|error| failure("files.saveFailed", &path, error))
}

/// Un reporte exportado. La ruta la elige el usuario en el dialogo nativo, pero
/// aqui solo se escribe HTML.
pub(crate) fn write_html(path: &str, contents: &str, replace: bool) -> Result<(), Message> {
    let path = PathBuf::from(path);
    if !path.is_absolute() {
        return Err(Message::key("files.pathNotAbsolute"));
    }
    if !path
        .extension()
        .is_some_and(|kind| kind.eq_ignore_ascii_case("html"))
    {
        return Err(Message::key("export.extensions").with("extensions", ".html"));
    }
    if contents.len() > MAX_HTML {
        return Err(Message::key("report.tooLarge"));
    }
    write_whole(&path, contents.as_bytes(), replace).map_err(|error| match error.kind() {
        ErrorKind::AlreadyExists => {
            Message::key("files.alreadyExists").with("path", path.display())
        }
        _ => failure("files.saveFailed", &path, error),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("rowly-reports-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            Self(dir)
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn request(id: &str, base_version: u32, title: &str) -> SaveRequest {
        SaveRequest {
            id: id.into(),
            kind: Kind::Report,
            title: title.into(),
            profile: "p1".into(),
            base_version,
            content: json!({ "title": title }),
        }
    }

    #[test]
    fn each_save_is_a_new_version_and_the_old_one_stays() {
        let root = Folder::new("versions");
        assert_eq!(save(&root.0, request("a", 0, "Uno")).unwrap().version, 1);
        let before = fs::read(version_file(&root.0.join("a"), 1)).unwrap();
        let second = save(&root.0, request("a", 1, "Dos")).unwrap();
        assert_eq!((second.version, second.title.as_str()), (2, "Dos"));
        assert_eq!(
            fs::read(version_file(&root.0.join("a"), 1)).unwrap(),
            before
        );
        assert_eq!(read(&root.0, "a").unwrap().content["title"], "Dos");
        assert_eq!(list(&root.0, "p1").len(), 1);
        assert!(list(&root.0, "otro").is_empty());
    }

    #[test]
    fn two_windows_from_the_same_version_do_not_overwrite_each_other() {
        let root = Folder::new("conflict");
        save(&root.0, request("a", 0, "Uno")).unwrap();
        save(&root.0, request("a", 1, "Dos")).unwrap();
        assert_eq!(
            save(&root.0, request("a", 1, "Tres")).unwrap_err(),
            Message::key("report.savedElsewhere")
        );
        assert!(save(&root.0, request("a", 0, "Tres")).is_err());
        assert_eq!(read(&root.0, "a").unwrap().content["title"], "Dos");
    }

    #[test]
    fn a_cut_or_a_damaged_file_keeps_the_last_good_version() {
        let root = Folder::new("damage");
        let dir = root.0.join("a");
        save(&root.0, request("a", 0, "Uno")).unwrap();
        save(&root.0, request("b", 0, "Sano")).unwrap();
        // Un corte al escribir la version, y otro antes del manifest.
        fs::write(dir.join("v2.json.tmp"), "{\"mani").unwrap();
        fs::write(version_file(&dir, 2), "{\"mani").unwrap();
        fs::write(dir.join(MANIFEST), "{").unwrap();
        assert_eq!(read(&root.0, "a").unwrap().content["title"], "Uno");
        // La siguiente no reescribe el archivo dañado y limpia el temporal.
        assert_eq!(save(&root.0, request("a", 1, "Tres")).unwrap().version, 3);
        assert_eq!(read(&root.0, "a").unwrap().content["title"], "Tres");
        assert!(!dir.join("v2.json.tmp").exists());
        // Una version escrita que no llego a anunciarse en el manifest cuenta.
        let old = fs::read(dir.join(MANIFEST)).unwrap();
        assert_eq!(save(&root.0, request("a", 3, "Cuatro")).unwrap().version, 4);
        fs::write(dir.join(MANIFEST), old).unwrap();
        assert_eq!(list(&root.0, "p1").len(), 2);
        assert_eq!(read(&root.0, "a").unwrap().content["title"], "Cuatro");
        // Y si se daña la vigente, queda la anterior, y se puede seguir.
        fs::write(version_file(&dir, 4), "{").unwrap();
        assert_eq!(read(&root.0, "a").unwrap().manifest.version, 3);
        assert_eq!(save(&root.0, request("a", 3, "Cinco")).unwrap().version, 5);
        fs::remove_file(version_file(&dir, 5)).unwrap();
        // Sin nada que leer, no estorba a los demas.
        fs::remove_file(version_file(&dir, 3)).unwrap();
        fs::remove_file(version_file(&dir, 1)).unwrap();
        fs::remove_file(dir.join(MANIFEST)).unwrap();
        assert_eq!(list(&root.0, "p1").len(), 1);
        assert_eq!(
            read(&root.0, "a").unwrap_err(),
            Message::key("report.missing")
        );
    }

    #[test]
    fn what_comes_back_from_the_trash_goes_to_its_place() {
        let root = Folder::new("restore");
        let saved = save(&root.0, request("a", 0, "../Cobros: 1/2")).unwrap();
        let name = trash_name(&saved);
        assert!(
            !name.contains(['/', ':']) && name.contains("Cobros"),
            "{name}"
        );
        fs::rename(root.0.join("a"), root.0.join(&name)).unwrap();
        assert_eq!(list(&root.0, "p1").len(), 1);
        assert_eq!(read(&root.0, "a").unwrap().manifest.version, 1);
        // Una copia a mano de la carpeta no aparece dos veces.
        fs::create_dir(root.0.join("copia")).unwrap();
        for file in [MANIFEST, "v1.json"] {
            fs::copy(root.0.join("a").join(file), root.0.join("copia").join(file)).unwrap();
        }
        assert_eq!(list(&root.0, "p1").len(), 1);
    }

    #[test]
    fn a_newer_format_is_refused_and_not_overwritten() {
        let root = Folder::new("format");
        save(&root.0, request("a", 0, "Uno")).unwrap();
        let path = root.0.join("a").join(MANIFEST);
        let newer = fs::read_to_string(&path)
            .unwrap()
            .replace("\"format\":1", "\"format\":2");
        fs::write(&path, newer).unwrap();
        let refused = Message::key("report.newerFormat");
        assert_eq!(read(&root.0, "a").unwrap_err(), refused);
        assert_eq!(
            save(&root.0, request("a", 1, "Dos")).unwrap_err(),
            Message::key("report.newerFormat")
        );
    }

    #[test]
    fn old_versions_and_sizes_have_a_limit() {
        let root = Folder::new("limits");
        for base in 0..=MAX_VERSIONS {
            save(&root.0, request("a", base, "Uno")).unwrap();
        }
        assert_eq!(versions(&root.0.join("a")).len(), MAX_VERSIONS as usize);
        let mut large = request("b", 0, "Dos");
        large.content = json!("x".repeat(MAX_BYTES));
        assert_eq!(
            save(&root.0, large).unwrap_err(),
            Message::key("report.tooLarge")
        );
        assert!(!root.0.join("b").exists());
    }

    #[test]
    fn a_use_is_noted_apart_and_does_not_change_the_version() {
        let root = Folder::new("uses");
        save(&root.0, request("a", 0, "Uno")).unwrap();
        let before = fs::read(version_file(&root.0.join("a"), 1)).unwrap();
        let used: Use = serde_json::from_value(json!({
            "version": 1, "event": "run", "values": { "month": "2026-01" },
            "datasets": [{ "id": "clients", "rows": 5, "truncated": false }], "error": null,
        }))
        .unwrap();
        log(&root.0, "a", &used).unwrap();
        log(&root.0, "a", &used).unwrap();
        let text = fs::read_to_string(root.0.join("a/uses.jsonl")).unwrap();
        assert_eq!(text.lines().count(), 2);
        assert_eq!(
            fs::read(version_file(&root.0.join("a"), 1)).unwrap(),
            before
        );
        assert!(log(&root.0, "b", &used).is_err());
    }

    #[test]
    fn ids_and_paths_cannot_leave_their_place() {
        let root = Folder::new("paths");
        for id in ["", "..", "../a", "a/b", "a.b", "a\\b"] {
            assert!(save(&root.0, request(id, 0, "x")).is_err(), "{id}");
        }
        assert!(write_html("reporte.html", "", true).is_err());
        let path = root.0.join("reporte.sh");
        assert!(write_html(&path.to_string_lossy(), "", true).is_err());
        fs::create_dir_all(&root.0).unwrap();
        let path = root.0.join("reporte.HTML");
        write_html(&path.to_string_lossy(), "<p>hola", false).unwrap();
        assert!(write_html(&path.to_string_lossy(), "otro", false).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "<p>hola");
        // Un .tmp del usuario no se toca.
        fs::write(root.0.join("reporte.HTML.tmp"), "mio").unwrap();
        write_html(&path.to_string_lossy(), "<p>dos", true).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "<p>dos");
        assert_eq!(
            fs::read_to_string(root.0.join("reporte.HTML.tmp")).unwrap(),
            "mio"
        );
        assert_eq!(fs::read_dir(&root.0).unwrap().count(), 2);
    }

    /// Mil guardados se listan sin abrir una sola definicion.
    #[test]
    fn listing_many_does_not_read_their_versions() {
        let root = Folder::new("many");
        for index in 0..MAX_SAVED {
            let id = format!("r{index}");
            let dir = root.0.join(&id);
            fs::create_dir_all(&dir).unwrap();
            fs::write(version_file(&dir, 1), "no se lee").unwrap();
            let manifest = Manifest {
                format: FORMAT,
                id,
                kind: Kind::Report,
                title: "Uno".into(),
                profile: "p1".into(),
                version: 1,
                created_at: 0,
                updated_at: index as u64,
            };
            fs::write(dir.join(MANIFEST), json!(manifest).to_string()).unwrap();
        }
        let found = list(&root.0, "p1");
        assert_eq!((found.len(), found[0].id.as_str()), (MAX_SAVED, "r999"));
        assert_eq!(
            save(&root.0, request("otro", 0, "x")).unwrap_err(),
            Message::key("report.tooMany").with("count", MAX_SAVED)
        );
    }
}
