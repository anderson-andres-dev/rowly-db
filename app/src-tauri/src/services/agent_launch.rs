//! Los CLI oficiales del agente: como se encuentran, si tienen sesion y con
//! que argumentos arrancan. Rowly no lee ni guarda sus credenciales: solo
//! mira el codigo de salida de su propio comando de estado.
//!
//! Se lanzan sin shell, archivos ni red propios: lo unico que pueden usar es
//! el servidor MCP de su sesion (docs/ARCHITECTURE.md, "The agent").

use crate::services::agent_bridge::Access;
use crate::terminal::find_program;
use portable_pty::CommandBuilder;
use serde::{Deserialize, Serialize};
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// La variable con la capacidad de la sesion. Los argumentos solo la nombran.
pub(crate) const TOKEN_VAR: &str = "ROWLY_AGENT_TOKEN";

/// Una herramienta puede esperar a que el usuario confirme: mas que la vida de
/// una confirmacion. Codex corta a los 60 s si no se le dice.
const TOOL_TIMEOUT_SECS: u32 = 300;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Agent {
    Claude,
    Codex,
}

/// Lo que Codex trae encendido y un agente de Rowly no usa. `code_mode_host`
/// no esta: por ahi llama a las herramientas MCP, y su JavaScript no tiene
/// archivos, procesos ni red.
const CODEX_OFF: &[&str] = &[
    "shell_tool",
    "unified_exec",
    "apps",
    "plugins",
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

    pub(crate) fn find(self) -> Option<PathBuf> {
        find_program(self.program(), Some(user_path()))
    }

    /// Los argumentos de una sesion. `others`: los servidores MCP que el
    /// usuario tiene en Codex, que no participan de esta.
    fn arguments(self, port: u16, others: &[String]) -> Vec<String> {
        let url = format!("http://127.0.0.1:{port}/mcp");
        match self {
            Agent::Claude => vec![
                // Sin herramientas integradas: ni shell, ni archivos, ni red.
                "--tools".into(),
                String::new(),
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
                for feature in CODEX_OFF {
                    args.extend(["--disable".into(), (*feature).into()]);
                }
                let mut set = |setting: String| args.extend(["-c".into(), setting]);
                set("web_search=disabled".into());
                set("approval_policy=never".into());
                set("sandbox_mode=read-only".into());
                for name in others {
                    set(format!("mcp_servers.{name}.enabled=false"));
                }
                set(format!("mcp_servers.rowly.url={url}"));
                set(format!(
                    "mcp_servers.rowly.bearer_token_env_var={TOKEN_VAR}"
                ));
                set("mcp_servers.rowly.default_tools_approval_mode=approve".into());
                set("mcp_servers.rowly.required=true".into());
                set(format!(
                    "mcp_servers.rowly.tool_timeout_sec={TOOL_TIMEOUT_SECS}"
                ));
                args
            }
        }
    }

    /// El proceso de una sesion, listo para su PTY. `dir` es una carpeta vacia
    /// de la app: el CLI no ve ningun proyecto del usuario.
    pub(crate) fn command(self, program: &Path, access: &Access, dir: &Path) -> CommandBuilder {
        let others = match self {
            Agent::Claude => Vec::new(),
            Agent::Codex => codex_servers(program),
        };
        let mut command = CommandBuilder::new(program);
        command.args(self.arguments(access.port, &others));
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

/// Los servidores MCP del usuario en Codex, para apagarlos en esta sesion.
/// Un nombre que no cabe en una clave simple de TOML no se puede nombrar en
/// `-c`: se omite.
fn codex_servers(program: &Path) -> Vec<String> {
    let mut command = Command::new(program);
    command.args(["mcp", "list", "--json"]);
    run(command, Duration::from_secs(5))
        .and_then(|output| serde_json::from_slice::<serde_json::Value>(&output.stdout).ok())
        .and_then(|list| {
            Some(
                list.as_array()?
                    .iter()
                    .filter_map(|server| server.get("name")?.as_str())
                    .filter(|name| {
                        *name != "rowly"
                            && !name.is_empty()
                            && name
                                .chars()
                                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
                    })
                    .map(str::to_string)
                    .collect(),
            )
        })
        .unwrap_or_default()
}

/// Corre un comando corto, sin entrada, con el PATH del usuario. `None`: no
/// arranco o no termino a tiempo.
fn run(mut command: Command, limit: Duration) -> Option<Output> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command
        .env("PATH", user_path())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    wait(&mut child, limit).then(|| child.wait_with_output().ok())?
}

/// Espera a que termine; si no lo hace a tiempo, lo mata.
fn wait(child: &mut std::process::Child, limit: Duration) -> bool {
    let deadline = Instant::now() + limit;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(20));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
}

/// El PATH con el que el usuario encuentra sus programas. Una app abierta
/// desde el escritorio no hereda el de su shell, y ahi es donde los
/// instaladores ponen los CLI (`~/.local/bin`, mise, nvm, Homebrew). Se
/// pregunta una vez, al abrir el agente por primera vez.
fn user_path() -> &'static OsStr {
    static PATH: OnceLock<OsString> = OnceLock::new();
    PATH.get_or_init(|| {
        let own = std::env::var_os("PATH").unwrap_or_default();
        merge_paths(login_shell_path().as_deref(), &own)
    })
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
    let mut child = Command::new(shell)
        // "$PATH" entre comillas es la lista con `:` en sh, bash, zsh y fish.
        .args(["-l", "-i", "-c"])
        .arg(format!(r#"printf '{PATH_MARK}%s{PATH_MARK}' "$PATH""#))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    if !wait(&mut child, Duration::from_secs(4)) {
        return None;
    }
    let output = child.wait_with_output().ok()?;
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
        run(command, Duration::from_secs(8)).and_then(|output| output.status.code())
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
            let command = agent.command(Path::new("/nonexistent/cli"), &access(), Path::new("/"));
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
        let claude = Agent::Claude.arguments(1, &[]);
        assert_eq!(claude[..2], ["--tools".to_string(), String::new()]);
        assert!(claude.contains(&"--strict-mcp-config".to_string()));
        let codex = Agent::Codex.arguments(1, &["github".into()]).join(" ");
        for off in [
            "--disable shell_tool",
            "--disable unified_exec",
            "web_search=disabled",
            "sandbox_mode=read-only",
            "approval_policy=never",
            "mcp_servers.github.enabled=false",
        ] {
            assert!(codex.contains(off), "{off}");
        }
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

    #[cfg(unix)]
    #[test]
    fn a_cli_that_hangs_is_stopped() {
        let mut command = Command::new("sleep");
        command.arg("30");
        let started = Instant::now();
        assert!(run(command, Duration::from_millis(100)).is_none());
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
