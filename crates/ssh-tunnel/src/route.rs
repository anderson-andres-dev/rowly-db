//! From what the user saved to the servers to go through, filled in with
//! `~/.ssh/config`.

use crate::error::{TunnelError, TunnelErrorKind};
use crate::ssh_config::SshConfig;
use serde::Deserialize;
use std::fmt;

const DEFAULT_PORT: u16 = 22;
/// A `ProxyJump` that leads back to itself stops here.
const MAX_HOPS: usize = 8;
const KEEP_ALIVE: u32 = 30;

/// What to do with a server seen for the first time. One whose key changed is
/// always refused.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HostKeyPolicy {
    #[default]
    Ask,
    Accept,
    Reject,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SshAuth {
    Key,
    Password,
    Agent,
}

/// An SSH server as the user saved it.
#[derive(Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshServer {
    pub host: String,
    /// Its name in `~/.ssh/config`, if it was taken from there.
    #[serde(default)]
    pub alias: String,
    pub port: u16,
    /// Empty: the one of `~/.ssh/config`, or the one of this computer.
    #[serde(default)]
    pub username: String,
    pub auth: SshAuth,
    /// Empty: the one of `~/.ssh/config`, or the usual ones.
    #[serde(default)]
    pub key_path: String,
    /// The password, or the passphrase of the key.
    #[serde(default)]
    pub secret: String,
    #[serde(default)]
    pub host_key: HostKeyPolicy,
    /// Seconds between signs of life; zero, none.
    #[serde(default = "keep_alive")]
    pub keep_alive: u32,
    /// Whether `~/.ssh/config` fills in what is missing.
    #[serde(default = "yes")]
    pub use_ssh_config: bool,
}

fn keep_alive() -> u32 {
    KEEP_ALIVE
}

fn yes() -> bool {
    true
}

impl fmt::Debug for SshServer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SshServer")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("username", &self.username)
            .field("auth", &self.auth)
            .field("key_path", &self.key_path)
            .field("secret", &"***")
            .finish_non_exhaustive()
    }
}

/// A tunnel: the servers to go through, the last one reaching the database.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelConfig {
    pub servers: Vec<SshServer>,
    /// Zero: any free one.
    #[serde(default)]
    pub local_port: u16,
}

/// A server with everything known.
pub(crate) struct Hop {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub login: Login,
    pub host_key: HostKeyPolicy,
    pub keep_alive: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Login {
    Password(String),
    Key {
        paths: Vec<String>,
        passphrase: String,
    },
    /// The socket, if it isn't the usual one.
    Agent(Option<String>),
    /// A server that only `~/.ssh/config` names.
    Any {
        agent: Option<String>,
        paths: Vec<String>,
    },
}

pub(crate) fn hops(servers: &[SshServer], config: &SshConfig) -> Result<Vec<Hop>, TunnelError> {
    let mut hops = Vec::new();
    for (index, server) in servers.iter().enumerate() {
        let options = if server.use_ssh_config {
            config.options(match server.alias.as_str() {
                "" => server.host.trim(),
                alias => alias,
            })
        } else {
            Default::default()
        };
        // Elegir por donde pasar manda sobre el archivo.
        if index == 0 {
            before(&options, server, config, &mut hops, 0)?;
        }
        let login = match server.auth {
            SshAuth::Password => Login::Password(server.secret.clone()),
            SshAuth::Agent => Login::Agent(options.identity_agent),
            SshAuth::Key => Login::Key {
                paths: if server.key_path.trim().is_empty() {
                    options.identity_files
                } else {
                    vec![server.key_path.trim().to_owned()]
                },
                passphrase: server.secret.clone(),
            },
        };
        hops.push(Hop {
            host: options
                .host_name
                .unwrap_or_else(|| server.host.trim().to_owned()),
            port: match server.port {
                DEFAULT_PORT => options.port.unwrap_or(DEFAULT_PORT),
                port => port,
            },
            user: Some(server.username.trim().to_owned())
                .filter(|user| !user.is_empty())
                .or(options.user)
                .unwrap_or_else(local_user),
            login,
            host_key: server.host_key,
            keep_alive: server.keep_alive,
        });
    }
    Ok(hops)
}

/// The servers `~/.ssh/config` says to go through to reach `server`.
fn before(
    options: &crate::ssh_config::HostOptions,
    server: &SshServer,
    config: &SshConfig,
    hops: &mut Vec<Hop>,
    depth: usize,
) -> Result<(), TunnelError> {
    let Some(jump) = &options.proxy_jump else {
        if options.proxy_command.is_some() {
            return Err(
                TunnelError::new(TunnelErrorKind::Other, "ProxyCommand is not supported")
                    .at(&server.host),
            );
        }
        return Ok(());
    };
    for name in jump.split(',').map(str::trim) {
        if depth + hops.len() >= MAX_HOPS {
            return Err(TunnelError::new(
                TunnelErrorKind::Other,
                "ProxyJump goes through too many servers",
            ));
        }
        let (user, host, port) = split_address(name);
        let options = config.options(host);
        // Solo el primero puede venir a su vez de otro; los demas ya vienen de el.
        if hops.is_empty()
            && options.proxy_jump.is_some()
            && options.proxy_jump != Some(jump.clone())
        {
            before(&options, server, config, hops, depth + 1)?;
        }
        hops.push(Hop {
            host: options.host_name.unwrap_or_else(|| host.to_owned()),
            port: port.or(options.port).unwrap_or(DEFAULT_PORT),
            user: user
                .map(str::to_owned)
                .or(options.user)
                .unwrap_or_else(local_user),
            login: Login::Any {
                agent: options.identity_agent,
                paths: options.identity_files,
            },
            host_key: server.host_key,
            keep_alive: server.keep_alive,
        });
    }
    Ok(())
}

/// `user@host:port`, with the host in brackets if it is an IPv6 address.
fn split_address(text: &str) -> (Option<&str>, &str, Option<u16>) {
    let text = text.strip_prefix("ssh://").unwrap_or(text);
    let (user, rest) = match text.rsplit_once('@') {
        Some((user, rest)) => (Some(user), rest),
        None => (None, text),
    };
    if let Some((host, port)) = rest.strip_prefix('[').and_then(|rest| rest.split_once(']')) {
        return (
            user,
            host,
            port.strip_prefix(':').and_then(|port| port.parse().ok()),
        );
    }
    match rest.split_once(':') {
        Some((host, port)) if !port.contains(':') => (user, host, port.parse().ok()),
        _ => (user, rest, None),
    }
}

fn local_user() -> String {
    std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files::tests::TempDir;

    fn server(host: &str) -> SshServer {
        SshServer {
            host: host.into(),
            alias: String::new(),
            port: 22,
            username: String::new(),
            auth: SshAuth::Key,
            key_path: String::new(),
            secret: "hunter2".into(),
            host_key: HostKeyPolicy::Ask,
            keep_alive: 30,
            use_ssh_config: true,
        }
    }

    fn read(text: &str) -> SshConfig {
        let dir = TempDir::new();
        SshConfig::load(&dir.write("config", text), dir.path())
    }

    fn route(servers: &[SshServer], config: &SshConfig) -> Vec<String> {
        hops(servers, config)
            .unwrap_or_else(|error| panic!("{error}"))
            .iter()
            .map(|hop| format!("{}@{}:{}", hop.user, hop.host, hop.port))
            .collect()
    }

    #[test]
    fn the_file_fills_in_only_what_is_missing() {
        let config = read("Host db\n HostName 10.0.0.1\n User ana\n Port 2200\n IdentityFile k\n");
        assert_eq!(route(&[server("db")], &config), ["ana@10.0.0.1:2200"]);
        let chosen = SshServer {
            username: "eva".into(),
            port: 2022,
            ..server("db")
        };
        assert_eq!(
            route(std::slice::from_ref(&chosen), &config),
            ["eva@10.0.0.1:2022"]
        );
        let taken = SshServer {
            alias: "db".into(),
            ..server("10.0.0.1")
        };
        assert_eq!(route(&[taken], &config), ["ana@10.0.0.1:2200"]);
        let alone = SshServer {
            use_ssh_config: false,
            ..chosen
        };
        assert_eq!(route(&[alone], &config), ["eva@db:2022"]);
        assert_eq!(
            hops(&[server("db")], &config).unwrap()[0].login,
            Login::Key {
                paths: vec!["k".into()],
                passphrase: "hunter2".into()
            }
        );
    }

    #[test]
    fn jumps_come_from_the_file_unless_chosen() {
        let config = read(
            "Host db\n ProxyJump eva@mid:2222\nHost mid\n ProxyJump edge\nHost *\n User ana\n",
        );
        assert_eq!(
            route(&[server("db")], &config),
            ["ana@edge:22", "eva@mid:2222", "ana@db:22"]
        );
        assert_eq!(
            route(&[server("other"), server("db")], &config),
            ["ana@other:22", "ana@db:22"]
        );
    }

    #[test]
    fn a_jump_that_goes_in_circles_ends() {
        let config = read("Host a\n ProxyJump b\nHost b\n ProxyJump a\n");
        assert!(hops(&[server("a")], &config).is_err());
        // «Host *» tambien vale para el servidor por el que se pasa.
        let config = read("Host *\n ProxyJump edge\n User x\n");
        assert_eq!(route(&[server("a")], &config), ["x@edge:22", "x@a:22"]);
    }

    #[test]
    fn a_command_is_refused_instead_of_ignored() {
        let config = read("Host db\n ProxyCommand nc %h %p\n");
        assert_eq!(
            hops(&[server("db")], &config).err().map(|error| error.kind),
            Some(TunnelErrorKind::Other)
        );
    }

    #[test]
    fn secrets_never_reach_debug() {
        assert!(!format!("{:?}", server("db")).contains("hunter2"));
    }

    #[test]
    fn addresses() {
        assert_eq!(split_address("ana@h:1"), (Some("ana"), "h", Some(1)));
        assert_eq!(split_address("[::1]:2"), (None, "::1", Some(2)));
        assert_eq!(split_address("::1"), (None, "::1", None));
    }
}
