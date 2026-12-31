//! Los CLI oficiales del agente: como se encuentran, si tienen sesion y con
//! que argumentos arrancan. Rowly no lee ni guarda sus credenciales: solo
//! mira el codigo de salida de su propio comando de estado.
//!
//! Se lanzan sin shell, archivos ni red propios: lo unico que pueden usar es
//! el servidor MCP de su sesion (docs/ARCHITECTURE.md, "The agent").

use crate::services::agent_bridge::Access;
use crate::services::agent_usage;
use crate::terminal::find_program;
use portable_pty::CommandBuilder;
use serde::{Deserialize, Serialize};
use std::ffi::{OsStr, OsString};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

/// La variable con la capacidad de la sesion. Los argumentos solo la nombran.
pub(crate) const TOKEN_VAR: &str = "ROWLY_AGENT_TOKEN";

/// Una herramienta puede esperar a que el usuario confirme: mas que la vida de
/// una confirmacion. Codex corta a los 60 s si no se le dice.
const TOOL_TIMEOUT_SECS: u32 = 900;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Agent {
    Claude,
    Codex,
}

/// Sin esta no se puede abrir Codex: es la que le quita la shell.
const CODEX_SHELL: &str = "shell_tool";

/// La que le deja preguntar con opciones en su terminal, si la conoce.
const CODEX_ASK: &str = "default_mode_request_user_input";

/// Lo que Codex trae encendido y un agente de Rowly no usa. `code_mode_host`
/// no esta: por ahi llama a las herramientas MCP, y su JavaScript no tiene
/// archivos, procesos ni red. Cada version conoce las suyas, y un nombre que
/// no conoce le impide arrancar: solo se apagan las que lista.
const CODEX_OFF: &[&str] = &[
    CODEX_SHELL,
    "unified_exec",
    "apps",
    "plugins",
    "remote_plugin",
    "in_app_browser",
    "browser_use",
    "browser_use_external",
    "computer_use",
    "image_generation",
    "multi_agent",
    "view_image",
    "hooks",
];

impl Agent {
    fn program(self) -> &'static str {
        match self {
            Agent::Claude => "claude",
            Agent::Codex => "codex",
        }
    }

    fn status_args(self) -> &'static [&'static str] {
        match self {
            Agent::Claude => &["auth", "status"],
            Agent::Codex => &["login", "status"],
        }
    }

    /// Su inicio de sesion, en una terminal: lo hace el propio CLI. Sin la
    /// capacidad de ninguna sesion.
    pub(crate) fn login(self) -> Option<CommandBuilder> {
        let mut command = CommandBuilder::new(self.find()?);
        command.args(match self {
            Agent::Claude => ["auth", "login"].as_slice(),
            Agent::Codex => ["login"].as_slice(),
        });
        crate::terminal::prepare(&mut command, None);
        command.env("PATH", user_path());
        Some(command)
    }

    pub(crate) fn find(self) -> Option<PathBuf> {
        find_program(self.program(), Some(&user_path()))
            .or_else(|| find_program(self.program(), Some(&refresh_user_path())))
    }

    fn arguments(self, port: u16, codex: &CodexSetup) -> Vec<String> {
        let url = format!("http://127.0.0.1:{port}/mcp");
        match self {
            Agent::Claude => vec![
                // De las integradas, solo la de preguntar al usuario: ni shell,
                // ni archivos, ni red.
                "--tools".into(),
                "AskUserQuestion".into(),
                "--strict-mcp-config".into(),
                // Quien autoriza cada accion es Rowly.
                "--allowedTools".into(),
                "mcp__rowly".into(),
                "--mcp-config".into(),
                serde_json::json!({ "mcpServers": { "rowly": {
                    "type": "http",
                    "url": url,
                    "headers": { "Authorization": format!("Bearer ${{{TOKEN_VAR}}}") },
                    "timeout": TOOL_TIMEOUT_SECS * 1000,
                    "alwaysLoad": true,
                } } })
                .to_string(),
            ],
            Agent::Codex => {
                let mut args: Vec<String> = Vec::new();
                for feature in &codex.off {
                    args.extend(["--disable".into(), (*feature).into()]);
                }
                if codex.asks {
                    args.extend(["--enable".into(), CODEX_ASK.into()]);
                }
                let mut set = |setting: String| args.extend(["-c".into(), setting]);
                if codex.asks {
                    set("suppress_unstable_features_warning=true".into());
                }
                set("web_search=disabled".into());
                set("approval_policy=never".into());
                set("sandbox_mode=read-only".into());
                for name in &codex.servers {
                    set(format!("mcp_servers.{name}.enabled=false"));
                }
                let rowly = format!("mcp_servers.{}", codex.name);
                set(format!("{rowly}.url={url}"));
                set(format!("{rowly}.bearer_token_env_var={TOKEN_VAR}"));
                set(format!("{rowly}.default_tools_approval_mode=approve"));
                set(format!("{rowly}.required=true"));
                set(format!("{rowly}.tool_timeout_sec={TOOL_TIMEOUT_SECS}"));
                args
            }
        }
    }

    /// El proceso de una sesion, listo para su PTY. `dir` es una carpeta vacia
    /// de la app: el CLI no ve ningun proyecto del usuario. `None`: no se
    /// pudo asegurar que arranque sin herramientas propias.
    pub(crate) fn command(
        self,
        program: &Path,
        access: &Access,
        dir: &Path,
    ) -> Option<CommandBuilder> {
        let codex = match self {
            Agent::Claude => CodexSetup::default(),
            Agent::Codex => CodexSetup::read(program)?,
        };
        Some(self.command_with(program, access, dir, &codex))
    }

    fn command_with(
        self,
        program: &Path,
        access: &Access,
        dir: &Path,
        codex: &CodexSetup,
    ) -> CommandBuilder {
        let mut command = CommandBuilder::new(program);
        command.args(self.arguments(access.port, codex));
        if self == Agent::Claude
            && let Some(usage) = std::env::current_exe()
                .ok()
                .and_then(|app| agent_usage::command(&app, access.port))
        {
            command.args([
                "--settings".to_string(),
                serde_json::json!({ "statusLine": { "type": "command", "command": usage } })
                    .to_string(),
            ]);
        }
        crate::terminal::prepare(&mut command, Some(dir.display().to_string()));
        command.env("PATH", user_path());
        command.env(TOKEN_VAR, &access.token);
        if self == Agent::Claude {
            // Sin esto, a los dos minutos sigue sin esperar la respuesta.
            command.env("CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS", "0");
        }
        command
    }
}

/// Lo que hay que apagar en el Codex instalado para que solo tenga a Rowly.
#[derive(Default)]
struct CodexSetup {
    /// Las de `CODEX_OFF` que esta version conoce.
    off: Vec<&'static str>,
    asks: bool,
    /// Los servidores MCP del usuario, que no participan de esta sesion.
    servers: Vec<String>,
    /// El nombre del servidor de Rowly, que ninguno del usuario usa: Codex
    /// mezclaria las dos definiciones.
    name: String,
}

impl CodexSetup {
    /// `None` si algo no se pudo leer: sin saberlo, Codex podria arrancar con
    /// herramientas que no son de Rowly.
    fn read(program: &Path) -> Option<Self> {
        let output = |args: &[&str]| {
            let mut command = Command::new(program);
            command.args(args);
            let output = run(command, Some(&user_path()), Duration::from_secs(8))?;
            (output.code == Some(0)).then_some(output.stdout)
        };
        // Sin plugins, como la sesion: los servidores que traen no existen en
        // ella, y apagar uno que no existe le impide arrancar.
        Self::parse(
            &output(&["features", "list"])?,
            &output(&["--disable", "plugins", "mcp", "list", "--json"])?,
        )
    }

    fn parse(features: &[u8], servers: &[u8]) -> Option<Self> {
        let features = String::from_utf8_lossy(features);
        let known: Vec<&str> = features
            .lines()
            .filter_map(|line| line.split_whitespace().next())
            .collect();
        let off: Vec<&'static str> = CODEX_OFF
            .iter()
            .copied()
            .filter(|name| known.contains(name))
            .collect();
        if !off.contains(&CODEX_SHELL) {
            return None;
        }
        let list: serde_json::Value = serde_json::from_slice(servers).ok()?;
        let servers = list
            .as_array()?
            .iter()
            .map(|server| {
                let name = server.get("name")?.as_str()?;
                // Uno que no cabe en una clave simple de TOML no se puede
                // nombrar en `-c`, asi que no se podria apagar.
                (!name.is_empty()
                    && name
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
                .then(|| name.to_string())
            })
            .collect::<Option<Vec<_>>>()?;
        let mut name = "rowly".to_string();
        while servers.contains(&name) {
            name.push('_');
        }
        Some(Self {
            asks: known.contains(&CODEX_ASK),
            off,
            servers,
            name,
        })
    }
}

struct Finished {
    code: Option<i32>,
    stdout: Vec<u8>,
}

/// Lo mas que se lee de un comando corto.
const MAX_OUTPUT: u64 = 1024 * 1024;

/// Corre un comando corto, sin entrada, como un programa del usuario. `None`:
/// no arranco o no termino a tiempo. La salida se lee aparte: una tuberia
/// llena detendria al comando, y un proceso que dejo de fondo (el rc de la
/// shell puede hacerlo) la tendria abierta para siempre.
fn run(mut command: Command, path: Option<&OsStr>, limit: Duration) -> Option<Finished> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    for (name, value) in crate::terminal::outside_app_image() {
        match value {
            Some(kept) => command.env(name, kept),
            None => command.env_remove(name),
        };
    }
    if let Some(path) = path {
        command.env("PATH", path);
    }
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut pipe = child.stdout.take()?.take(MAX_OUTPUT);
    let read = Arc::new(Mutex::new(Vec::new()));
    let (done, finished) = mpsc::channel();
    let sink = Arc::clone(&read);
    std::thread::spawn(move || {
        let mut chunk = [0; 8192];
        while let Ok(size @ 1..) = pipe.read(&mut chunk) {
            sink.lock()
                .expect("output mutex poisoned")
                .extend_from_slice(&chunk[..size]);
        }
        let _ = done.send(());
    });
    let code = wait(&mut child, limit)?;
    // Ya termino: lo que escribio esta en la tuberia. Lo que siga abierto es
    // de otro proceso.
    let _ = finished.recv_timeout(Duration::from_millis(300));
    let stdout = std::mem::take(&mut *read.lock().expect("output mutex poisoned"));
    Some(Finished { code, stdout })
}

/// Espera a que termine y da su codigo; si no lo hace a tiempo, lo mata.
fn wait(child: &mut std::process::Child, limit: Duration) -> Option<Option<i32>> {
    let deadline = Instant::now() + limit;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status.code()),
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(20));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

static USER_PATH: Mutex<Option<OsString>> = Mutex::new(None);

/// El PATH con el que el usuario encuentra sus programas. Una app abierta
/// desde el escritorio no hereda el de su shell, y ahi es donde los
/// instaladores ponen los CLI (`~/.local/bin`, mise, nvm, Homebrew). Se
/// pregunta al abrir el agente por primera vez, y otra vez si falta un CLI:
/// el instalador pudo agregar su carpeta con la app abierta.
fn user_path() -> OsString {
    let known = USER_PATH.lock().expect("user path mutex poisoned").clone();
    known.unwrap_or_else(refresh_user_path)
}

fn refresh_user_path() -> OsString {
    let own = crate::terminal::outside_app_image()
        .into_iter()
        .find(|(name, _)| name == "PATH")
        .map_or_else(|| std::env::var_os("PATH"), |(_, kept)| kept)
        .unwrap_or_default();
    let path = merge_paths(login_shell_path().as_deref(), &own);
    *USER_PATH.lock().expect("user path mutex poisoned") = Some(path.clone());
    path
}

fn merge_paths(shell: Option<&OsStr>, own: &OsStr) -> OsString {
    let mut dirs: Vec<PathBuf> = Vec::new();
    for dir in shell
        .into_iter()
        .chain([own])
        .flat_map(std::env::split_paths)
    {
        if dir.is_absolute() && !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    std::env::join_paths(dirs).unwrap_or_else(|_| own.to_os_string())
}

const PATH_MARK: &str = "__rowly_path__";

#[cfg(windows)]
fn login_shell_path() -> Option<OsString> {
    None
}

#[cfg(not(windows))]
fn login_shell_path() -> Option<OsString> {
    let shell = CommandBuilder::new_default_prog().get_shell();
    let mut command = Command::new(shell);
    command
        // "$PATH" entre comillas es la lista con `:` en sh, bash, zsh y fish.
        .args(["-l", "-i", "-c"])
        .arg(format!(r#"printf '{PATH_MARK}%s{PATH_MARK}' "$PATH""#));
    let output = run(command, None, Duration::from_secs(4))?;
    between_marks(&String::from_utf8_lossy(&output.stdout)).map(OsString::from)
}

/// Lo que hay entre las marcas: el rc del usuario puede escribir lo suyo.
#[cfg_attr(windows, allow(dead_code))]
fn between_marks(text: &str) -> Option<&str> {
    let (_, rest) = text.split_once(PATH_MARK)?;
    let (path, _) = rest.split_once(PATH_MARK)?;
    (!path.is_empty()).then_some(path)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum AgentState {
    Ready,
    SignedOut,
    Missing,
    /// Esta, pero no contesta a su propio comando de estado.
    Unavailable,
}

/// El estado real del CLI: se pregunta a el mismo cada vez.
pub(crate) fn state(agent: Agent) -> AgentState {
    agent
        .find()
        .map_or(AgentState::Missing, |program| state_of(agent, &program))
}

fn state_of(agent: Agent, program: &Path) -> AgentState {
    let exit = |args: &[&str]| {
        let mut command = Command::new(program);
        command.args(args);
        run(command, Some(&user_path()), Duration::from_secs(8)).and_then(|output| output.code)
    };
    match exit(agent.status_args()) {
        Some(0) => AgentState::Ready,
        // Sin sesion sale con 1, pero un CLI roto tambien: solo el que
        // responde a --version puede iniciar sesion.
        Some(1) if exit(&["--version"]) == Some(0) => AgentState::SignedOut,
        _ => AgentState::Unavailable,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FEATURES: &str = "apps  stable  true\nplugins  stable  true\nshell_tool  stable  true\nunified_exec  stable  true\n";

    fn setup(servers: &str) -> Option<CodexSetup> {
        CodexSetup::parse(FEATURES.as_bytes(), servers.as_bytes())
    }

    fn access() -> Access {
        Access {
            session: 1,
            port: 40123,
            token: "s3cret-capability".into(),
        }
    }

    #[test]
    fn the_capability_travels_in_the_environment_and_never_in_argv() {
        for agent in [Agent::Claude, Agent::Codex] {
            let command = agent.command_with(
                Path::new("/nonexistent/cli"),
                &access(),
                Path::new("/"),
                &setup("[]").unwrap(),
            );
            let argv = format!("{:?}", command.get_argv());
            assert!(!argv.contains("s3cret-capability"), "{argv}");
            assert!(argv.contains(TOKEN_VAR) && argv.contains("40123"), "{argv}");
            assert_eq!(
                command.get_env(TOKEN_VAR),
                Some(OsStr::new("s3cret-capability"))
            );
        }
    }

    #[test]
    fn the_cli_starts_without_its_own_tools() {
        let claude = Agent::Claude.arguments(1, &CodexSetup::default());
        assert_eq!(claude[..2], ["--tools", "AskUserQuestion"]);
        assert!(claude.contains(&"--strict-mcp-config".to_string()));
        let mine = setup(r#"[{"name":"github"},{"name":"rowly"}]"#).unwrap();
        let codex = Agent::Codex.arguments(1, &mine).join(" ");
        for off in [
            "--disable shell_tool",
            "--disable unified_exec",
            "web_search=disabled",
            "sandbox_mode=read-only",
            "approval_policy=never",
            "mcp_servers.github.enabled=false",
            "mcp_servers.rowly.enabled=false",
            "mcp_servers.rowly_.url=http://127.0.0.1:1/mcp",
        ] {
            assert!(codex.contains(off), "{off}");
        }
        // Una version que no la conoce no arrancaria con ella.
        assert!(!codex.contains("computer_use"));
    }

    #[cfg(unix)]
    #[test]
    fn the_shell_path_goes_first_and_noise_is_ignored() {
        let text = format!("hola\n{PATH_MARK}/a:/b{PATH_MARK}\nadios");
        assert_eq!(between_marks(&text), Some("/a:/b"));
        assert_eq!(between_marks("nada"), None);
        assert_eq!(
            merge_paths(Some(OsStr::new("/a:/b")), OsStr::new("/b:relativa:/c")),
            OsString::from("/a:/b:/c")
        );
    }

    #[test]
    fn a_codex_that_cannot_be_limited_does_not_start() {
        assert!(setup("not json").is_none());
        assert!(setup(r#"[{"name":"con.punto"}]"#).is_none());
        assert!(CodexSetup::parse(b"apps  stable  true", b"[]").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn output_is_read_while_it_runs_and_a_background_process_does_not_hold_it() {
        let shell = |script: &str| {
            let mut command = Command::new("sh");
            command.args(["-c", script]);
            run(command, None, Duration::from_secs(5)).unwrap()
        };
        assert_eq!(shell("head -c 300000 /dev/zero").stdout.len(), 300_000);
        let started = Instant::now();
        assert_eq!(shell("sleep 20 & printf hola").stdout, b"hola");
        assert!(started.elapsed() < Duration::from_secs(4));
    }

    #[cfg(unix)]
    #[test]
    fn a_cli_that_hangs_is_stopped() {
        let mut command = Command::new("sleep");
        command.arg("30");
        let started = Instant::now();
        assert!(run(command, None, Duration::from_millis(100)).is_none());
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[cfg(unix)]
    #[test]
    fn a_broken_cli_is_not_a_signed_out_one() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("rowly-agent-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for (name, script, expected) in [
            ("ready", "exit 0", AgentState::Ready),
            (
                "out",
                "[ \"$1\" = --version ] || exit 1",
                AgentState::SignedOut,
            ),
            ("broken", "exit 1", AgentState::Unavailable),
        ] {
            let program = dir.join(name);
            std::fs::write(&program, format!("#!/bin/sh\n{script}\n")).unwrap();
            std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
            assert_eq!(state_of(Agent::Claude, &program), expected, "{name}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
