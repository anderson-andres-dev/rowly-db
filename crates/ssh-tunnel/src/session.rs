//! One SSH session: reach the server (through the previous ones if it has to
//! jump), check it is who it says, and log in.

use crate::error::{HostKey, RecordedKey, TunnelError, TunnelErrorKind};
use crate::known_hosts::{self, Known};
use crate::route::{Hop, Login};
use crate::{HostKeyPolicy, files};
use russh::client::{self, AuthResult, Handle, KeyboardInteractiveAuthResponse};
use russh::keys::agent::AgentIdentity;
use russh::keys::agent::client::{AgentClient, AgentStream};
use russh::keys::{
    Algorithm, HashAlg, PrivateKey, PrivateKeyWithHashAlg, PublicKey, load_secret_key,
};
use russh::{MethodKind, Preferred};
use std::borrow::Cow;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// An agent may be waiting for the user to touch a key or type a PIN.
const AGENT_TIMEOUT: Duration = Duration::from_secs(60);
/// A server asking again and again isn't going to accept.
const MAX_PROMPTS: usize = 3;
/// What is tried without choosing a key, in the order of `ssh`.
const DEFAULT_KEYS: [&str; 3] = ["id_ed25519", "id_ecdsa", "id_rsa"];

/// The open sessions, one per hop: the last one reaches the database, and each
/// travels inside the one before.
pub(crate) struct Chain(Vec<Handle<Checker>>);

impl Chain {
    pub(crate) async fn open(hops: &[Hop], known_hosts: &[PathBuf]) -> Result<Self, TunnelError> {
        let mut chain = Self(Vec::with_capacity(hops.len()));
        for hop in hops {
            let session = chain
                .reach(hop, known_hosts)
                .await
                .map_err(|error| error.at(&hop.host))?;
            chain.0.push(session);
        }
        Ok(chain)
    }

    async fn reach(
        &self,
        hop: &Hop,
        known_hosts: &[PathBuf],
    ) -> Result<Handle<Checker>, TunnelError> {
        // Antes de tocar la red: una frase equivocada no es un intento fallido
        // para el servidor.
        let login = Prepared::new(&hop.login)?;
        let config = Arc::new(config(hop, known_hosts));
        let checker = Checker {
            host: hop.host.clone(),
            port: hop.port,
            policy: hop.host_key,
            known_hosts: known_hosts.to_vec(),
        };
        let unreachable =
            |error: std::io::Error| TunnelError::new(TunnelErrorKind::Unreachable, error);
        let connecting = async {
            match self.0.last() {
                Some(previous) => {
                    let channel = previous
                        .channel_open_direct_tcpip(
                            hop.host.as_str(),
                            hop.port.into(),
                            "127.0.0.1",
                            0,
                        )
                        .await
                        .map_err(|error| TunnelError::new(TunnelErrorKind::Unreachable, error))?;
                    client::connect_stream(config, channel.into_stream(), checker).await
                }
                None => {
                    let stream = TcpStream::connect((hop.host.as_str(), hop.port))
                        .await
                        .map_err(unreachable)?;
                    stream.set_nodelay(true).map_err(unreachable)?;
                    client::connect_stream(config, stream, checker).await
                }
            }
        };
        let mut session = within(CONNECT_TIMEOUT, TunnelErrorKind::Unreachable, connecting).await?;
        let limit = login.timeout();
        within(limit, TunnelErrorKind::Auth, login.run(&mut session, hop)).await?;
        Ok(session)
    }

    pub(crate) fn is_closed(&self) -> bool {
        self.0.iter().any(Handle::is_closed)
    }

    /// A connection to `host:port` from the last server.
    pub(crate) async fn channel(
        &self,
        host: &str,
        port: u16,
    ) -> Result<impl AsyncRead + AsyncWrite + Unpin + Send + use<>, TunnelError> {
        let Some(last) = self.0.last() else {
            return Err(TunnelError::new(TunnelErrorKind::Other, "no SSH server"));
        };
        let opening = async {
            last.channel_open_direct_tcpip(host, port.into(), "127.0.0.1", 0)
                .await
                .map(russh::Channel::into_stream)
                .map_err(|error| {
                    let kind = match error {
                        russh::Error::ChannelOpenFailure(_) => TunnelErrorKind::Target,
                        _ => TunnelErrorKind::Unreachable,
                    };
                    TunnelError::new(kind, error)
                })
        };
        within(CONNECT_TIMEOUT, TunnelErrorKind::Target, opening).await
    }

    /// Says goodbye, the last one first.
    pub(crate) async fn close(&self) {
        for session in self.0.iter().rev() {
            let _ = session
                .disconnect(russh::Disconnect::ByApplication, "", "")
                .await;
        }
    }
}

async fn within<T>(
    limit: Duration,
    kind: TunnelErrorKind,
    work: impl Future<Output = Result<T, TunnelError>>,
) -> Result<T, TunnelError> {
    tokio::time::timeout(limit, work).await.unwrap_or_else(|_| {
        Err(TunnelError::new(
            kind,
            format!("no answer after {} s", limit.as_secs()),
        ))
    })
}

fn config(hop: &Hop, known_hosts: &[PathBuf]) -> client::Config {
    let mut preferred = Preferred::default();
    let known = known_hosts::algorithms(known_hosts, &hop.host, hop.port);
    if !known.is_empty() {
        // Lo anotado como `ssh-rsa` se firma con SHA-2.
        let same = |a: &Algorithm, b: &Algorithm| a == b || (is_rsa(a) && is_rsa(b));
        let (mut first, rest): (Vec<_>, Vec<_>) = preferred
            .key
            .iter()
            .cloned()
            .partition(|algorithm| known.iter().any(|known| same(known, algorithm)));
        first.extend(rest);
        preferred.key = Cow::Owned(first);
    }
    let mut config = client::Config::default();
    config.preferred = preferred;
    config.nodelay = true;
    config.keepalive_interval =
        (hop.keep_alive > 0).then(|| Duration::from_secs(hop.keep_alive.into()));
    config
}

pub(crate) struct Checker {
    host: String,
    port: u16,
    policy: HostKeyPolicy,
    known_hosts: Vec<PathBuf>,
}

impl Checker {
    fn check(&self, key: &PublicKey) -> Result<(), TunnelError> {
        let (kind, recorded) =
            match known_hosts::check(&self.known_hosts, &self.host, self.port, key) {
                Known::Trusted => return Ok(()),
                Known::Unknown if self.policy == HostKeyPolicy::Accept => {
                    // Si no se puede anotar, se vuelve a aceptar la proxima vez.
                    if let Some(path) = self.known_hosts.first() {
                        let _ = known_hosts::learn(path, &self.host, self.port, key);
                    }
                    return Ok(());
                }
                Known::Unknown => (TunnelErrorKind::HostKeyUnknown, None),
                Known::Changed { path, line } => (
                    TunnelErrorKind::HostKeyChanged,
                    Some(RecordedKey {
                        path: path.to_string_lossy().into_owned(),
                        line,
                    }),
                ),
            };
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        let mut error = TunnelError::new(kind, format!("{} {fingerprint}", self.host));
        // Rechazar las nuevas no deja nada que preguntar.
        if kind == TunnelErrorKind::HostKeyChanged || self.policy == HostKeyPolicy::Ask {
            error.host_key = Some(Box::new(HostKey {
                host: self.host.clone(),
                port: self.port,
                algorithm: name_of(&key.algorithm()),
                fingerprint,
                key: key.to_openssh().unwrap_or_default(),
                recorded,
            }));
        }
        Err(error)
    }
}

fn is_rsa(algorithm: &Algorithm) -> bool {
    matches!(algorithm, Algorithm::Rsa { .. })
}

fn name_of(algorithm: &Algorithm) -> String {
    match algorithm {
        Algorithm::Ed25519 => "ED25519".into(),
        Algorithm::Ecdsa { .. } => "ECDSA".into(),
        Algorithm::Rsa { .. } => "RSA".into(),
        other => other.as_str().to_owned(),
    }
}

impl client::Handler for Checker {
    type Error = TunnelError;

    async fn check_server_key(
        &mut self,
        key: &russh::keys::PublicKeyOrCertificate,
    ) -> Result<bool, TunnelError> {
        self.check(&key.public_key()).map(|()| true)
    }
}

/// A login with its key already read.
enum Prepared {
    Password(String),
    Keys(Vec<PrivateKey>),
    Agent(Option<String>),
    /// Without choosing anything: the agent, and then the usual keys.
    Any(Option<String>, Vec<PrivateKey>),
}

impl Prepared {
    fn new(login: &Login) -> Result<Self, TunnelError> {
        Ok(match login {
            Login::Password(password) => Self::Password(password.clone()),
            Login::Key { paths, passphrase } if !paths.is_empty() => {
                Self::Keys(vec![read_key(&files::expand(&paths[0]), passphrase)?])
            }
            Login::Key { passphrase, .. } => {
                let found = default_keys().into_iter().find(|path| path.exists());
                let path = found.ok_or_else(|| {
                    TunnelError::new(TunnelErrorKind::KeyFile, "no private key in ~/.ssh")
                })?;
                Self::Keys(vec![read_key(&path, passphrase)?])
            }
            Login::Agent(socket) => Self::Agent(socket.clone()),
            Login::Any { agent, paths } => {
                let paths = if paths.is_empty() {
                    default_keys()
                } else {
                    paths.iter().map(|path| files::expand(path)).collect()
                };
                let keys = paths.iter().filter_map(|path| read_key(path, "").ok());
                Self::Any(agent.clone(), keys.collect())
            }
        })
    }

    fn timeout(&self) -> Duration {
        match self {
            Self::Agent(_) | Self::Any(..) => AGENT_TIMEOUT,
            _ => CONNECT_TIMEOUT,
        }
    }

    async fn run(self, session: &mut Handle<Checker>, hop: &Hop) -> Result<(), TunnelError> {
        let user = hop.user.as_str();
        let accepted = match self {
            Self::Password(password) => with_password(session, user, password).await?,
            Self::Keys(keys) => with_keys(session, user, keys).await?,
            Self::Agent(socket) => with_agent(session, user, socket.as_deref()).await?,
            Self::Any(socket, keys) => {
                // Sin agente quedan las claves.
                with_agent(session, user, socket.as_deref())
                    .await
                    .unwrap_or(false)
                    || with_keys(session, user, keys).await?
            }
        };
        if accepted {
            Ok(())
        } else {
            Err(TunnelError::new(
                TunnelErrorKind::Auth,
                format!("{user}@{}", hop.host),
            ))
        }
    }
}

fn default_keys() -> Vec<PathBuf> {
    let dir = files::ssh_dir().unwrap_or_default();
    DEFAULT_KEYS.iter().map(|name| dir.join(name)).collect()
}

fn read_key(path: &Path, passphrase: &str) -> Result<PrivateKey, TunnelError> {
    use russh::keys::Error;
    let wrong_file = |error: Error| {
        TunnelError::new(
            TunnelErrorKind::KeyFile,
            format!("{}: {error}", path.display()),
        )
    };
    match load_secret_key(path, None) {
        Ok(key) => Ok(key),
        Err(Error::KeyIsEncrypted) if passphrase.is_empty() => Err(TunnelError::new(
            TunnelErrorKind::Passphrase,
            format!("{} is encrypted", path.display()),
        )),
        Err(Error::KeyIsEncrypted) => load_secret_key(path, Some(passphrase)).map_err(|error| {
            TunnelError::new(
                TunnelErrorKind::Passphrase,
                format!("{}: {error}", path.display()),
            )
        }),
        Err(error) => Err(wrong_file(error)),
    }
}

async fn with_password(
    session: &mut Handle<Checker>,
    user: &str,
    password: String,
) -> Result<bool, TunnelError> {
    let remaining = match session
        .authenticate_password(user, password.as_str())
        .await?
    {
        AuthResult::Success => return Ok(true),
        AuthResult::Failure {
            remaining_methods, ..
        } => remaining_methods,
    };
    if !remaining.contains(&MethodKind::KeyboardInteractive) {
        return Ok(false);
    }
    // Muchos servidores solo piden la contraseña asi, con una pregunta.
    let mut answer = session
        .authenticate_keyboard_interactive_start(user, None)
        .await?;
    for _ in 0..MAX_PROMPTS {
        let prompts = match answer {
            KeyboardInteractiveAuthResponse::Success => return Ok(true),
            KeyboardInteractiveAuthResponse::Failure { .. } => return Ok(false),
            KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => prompts,
        };
        // La contraseña solo va donde no se ve lo que se escribe.
        let replies = prompts
            .iter()
            .map(|prompt| {
                if prompt.echo {
                    String::new()
                } else {
                    password.clone()
                }
            })
            .collect();
        answer = session
            .authenticate_keyboard_interactive_respond(replies)
            .await?;
    }
    Ok(matches!(answer, KeyboardInteractiveAuthResponse::Success))
}

/// The best signature the server takes for an RSA key.
async fn rsa_hash(session: &Handle<Checker>) -> Result<Option<HashAlg>, TunnelError> {
    Ok(session.best_supported_rsa_hash().await?.flatten())
}

async fn with_keys(
    session: &mut Handle<Checker>,
    user: &str,
    keys: Vec<PrivateKey>,
) -> Result<bool, TunnelError> {
    for key in keys {
        let hash = if key.algorithm().is_rsa() {
            rsa_hash(session).await?
        } else {
            None
        };
        let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash);
        if session.authenticate_publickey(user, key).await?.success() {
            return Ok(true);
        }
    }
    Ok(false)
}

type Agent = AgentClient<Box<dyn AgentStream + Send + Unpin>>;

#[cfg(unix)]
async fn agent(socket: Option<&str>) -> Result<Agent, russh::keys::Error> {
    match socket {
        Some(path) if path != "SSH_AUTH_SOCK" => {
            AgentClient::connect_uds(files::expand(path)).await
        }
        _ => AgentClient::connect_env().await,
    }
    .map(AgentClient::dynamic)
}

/// The agent of Windows, or Pageant.
#[cfg(windows)]
async fn agent(socket: Option<&str>) -> Result<Agent, russh::keys::Error> {
    let pipe = socket.unwrap_or(r"\\.\pipe\openssh-ssh-agent");
    match AgentClient::connect_named_pipe(pipe).await {
        Ok(agent) => Ok(agent.dynamic()),
        Err(_) => AgentClient::connect_pageant()
            .await
            .map(AgentClient::dynamic),
    }
}

async fn with_agent(
    session: &mut Handle<Checker>,
    user: &str,
    socket: Option<&str>,
) -> Result<bool, TunnelError> {
    let missing = |error: russh::keys::Error| TunnelError::new(TunnelErrorKind::NoAgent, error);
    let mut agent = agent(socket).await.map_err(missing)?;
    for identity in agent.request_identities().await.map_err(missing)? {
        let AgentIdentity::PublicKey { key, .. } = identity else {
            continue;
        };
        let hash = if key.algorithm().is_rsa() {
            rsa_hash(session).await?
        } else {
            None
        };
        // Una que el agente no quiere firmar no impide probar las demas.
        let tried = session
            .authenticate_publickey_with(user, key, hash, &mut agent)
            .await;
        if tried.is_ok_and(|result| result.success()) {
            return Ok(true);
        }
    }
    Ok(false)
}
