//! SSH tunnels to databases that only a bastion reaches. Knows nothing of
//! engines or the app: it opens a local port (and, if asked, a local socket)
//! whose connections come out next to the database.
//!
//! The port listens on this computer only and lives as long as the `Tunnel`.
//! If the SSH session is cut, the next connection opens it again.

mod error;
mod files;
mod known_hosts;
mod route;
mod session;
mod ssh_config;

pub use error::{HostKey, RecordedKey, TunnelError, TunnelErrorKind};
pub use route::{HostKeyPolicy, SshAuth, SshServer, TunnelConfig};
pub use ssh_config::{ConfigHost, config_hosts};

use russh::keys::PublicKey;
use session::Chain;
use ssh_config::SshConfig;
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::io::{AsyncRead, AsyncWrite, copy_bidirectional};
use tokio::net::TcpListener;
use tokio::sync::{Mutex, Notify};
use tokio::task::{JoinHandle, JoinSet};

/// Records the key of a server the user trusts, exactly the one shown.
pub fn trust(host: &str, port: u16, key: &str) -> std::io::Result<()> {
    let key = PublicKey::from_openssh(key).map_err(std::io::Error::other)?;
    let files = known_hosts::user_files();
    let path = files
        .first()
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::NotFound, "no home directory"))?;
    known_hosts::learn(path, host, port, &key)
}

/// Logs in to every server of the tunnel and leaves.
pub async fn check(servers: &[SshServer]) -> Result<(), TunnelError> {
    let hops = route::hops(servers, &SshConfig::of_user())?;
    Chain::open(&hops, &known_hosts::user_files())
        .await?
        .close()
        .await;
    Ok(())
}

/// An open tunnel. Dropping it ends the SSH session and frees the port.
pub struct Tunnel {
    config: TunnelConfig,
    route: Arc<Route>,
    port: u16,
    socket: Option<Socket>,
    socket_name: Option<String>,
    tasks: Vec<JoinHandle<()>>,
    full: Arc<Notify>,
    runtime: tokio::runtime::Handle,
}

impl std::fmt::Debug for Tunnel {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Tunnel")
            .field("port", &self.port)
            .finish_non_exhaustive()
    }
}

/// Where the tunnel goes, and the session it goes through now.
struct Route {
    config: TunnelConfig,
    known_hosts: Vec<PathBuf>,
    host: String,
    port: u16,
    session: Mutex<Option<Arc<Chain>>>,
    openings: AtomicU64,
}

impl Route {
    async fn open(&self) -> Result<Arc<Chain>, TunnelError> {
        let hops = route::hops(&self.config.servers, &SshConfig::of_user())?;
        Chain::open(&hops, &self.known_hosts).await.map(Arc::new)
    }

    /// The session, opened again if it was cut. Whoever comes meanwhile waits
    /// for that same one.
    async fn session(&self) -> Result<Arc<Chain>, TunnelError> {
        let mut current = self.session.lock().await;
        if let Some(chain) = current.as_ref().filter(|chain| !chain.is_closed()) {
            return Ok(chain.clone());
        }
        let chain = self.open().await?;
        *current = Some(chain.clone());
        self.openings.fetch_add(1, Ordering::Relaxed);
        Ok(chain)
    }

    async fn carry(&self, mut local: impl AsyncRead + AsyncWrite + Unpin) {
        let Ok(session) = self.session().await else {
            return;
        };
        if let Ok(mut remote) = session.channel(&self.host, self.port).await {
            let _ = copy_bidirectional(&mut local, &mut remote).await;
        }
    }
}

impl Tunnel {
    /// Opens a tunnel to `host:port` as the last SSH server sees it, and
    /// checks that something answers there.
    ///
    /// `socket_name` also asks for a local socket with that name, where the
    /// system has them: a client connecting through it keeps the real name of
    /// the server, which is the one its certificate carries. Without them it
    /// fails rather than verifying less than asked.
    pub async fn open(
        config: TunnelConfig,
        host: &str,
        port: u16,
        socket_name: Option<&str>,
    ) -> Result<Self, TunnelError> {
        Self::open_with(config, host, port, socket_name, known_hosts::user_files()).await
    }

    async fn open_with(
        config: TunnelConfig,
        host: &str,
        port: u16,
        socket_name: Option<&str>,
        known_hosts: Vec<PathBuf>,
    ) -> Result<Self, TunnelError> {
        if cfg!(not(unix)) && socket_name.is_some() {
            return Err(TunnelError::new(
                TunnelErrorKind::Identity,
                "this system has no local sockets",
            ));
        }
        // El puerto primero: si esta ocupado, no hace falta ni conectar.
        let taken = |error| TunnelError::new(TunnelErrorKind::LocalPort, error);
        let listener = listen(config.local_port).await.map_err(taken)?;
        let local_port = listener.local_addr().map_err(taken)?.port();
        let route = Arc::new(Route {
            config: config.clone(),
            known_hosts,
            host: host.to_owned(),
            port,
            session: Mutex::new(None),
            openings: AtomicU64::new(0),
        });
        drop(route.session().await?.channel(host, port).await?);

        let mut tunnel = Self {
            config,
            route: route.clone(),
            port: local_port,
            socket: None,
            socket_name: socket_name.map(str::to_owned),
            tasks: Vec::new(),
            full: Arc::new(Notify::new()),
            runtime: tokio::runtime::Handle::current(),
        };
        tunnel.tasks.push(tokio::spawn(accept_tcp(
            listener,
            route.clone(),
            tunnel.full.clone(),
        )));
        #[cfg(unix)]
        if let Some(name) = socket_name {
            let other = |error| TunnelError::new(TunnelErrorKind::Other, error);
            let (socket, listener) = Socket::bind(name).map_err(other)?;
            tunnel.socket = Some(socket);
            tunnel
                .tasks
                .push(tokio::spawn(accept_unix(listener, route)));
        }
        Ok(tunnel)
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn socket(&self) -> Option<&Path> {
        self.socket.as_ref().map(|socket| socket.path.as_path())
    }

    /// Whether this is the tunnel `open` would give for the same request.
    pub fn leads_to(
        &self,
        config: &TunnelConfig,
        host: &str,
        port: u16,
        socket_name: Option<&str>,
    ) -> bool {
        self.config == *config
            && self.route.host == host
            && self.route.port == port
            && self.socket_name.as_deref() == socket_name
    }

    /// Frees the local port for another tunnel. The connections already open
    /// go on.
    pub fn yield_port(&self) {
        self.full.notify_one();
    }

    /// How many times the session was opened: one more, and whatever was
    /// running was cut.
    pub fn openings(&self) -> u64 {
        self.route.openings.load(Ordering::Relaxed)
    }

    /// The SSH session was cut; the next connection opens another.
    pub fn is_cut(&self) -> bool {
        self.route
            .session
            .try_lock()
            .is_ok_and(|session| session.as_ref().is_none_or(|chain| chain.is_closed()))
    }
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        for task in &self.tasks {
            task.abort();
        }
        let route = self.route.clone();
        // Puede soltarse desde un hilo cualquiera, como el de la interfaz.
        self.runtime.spawn(async move {
            if let Some(chain) = route.session.lock().await.take() {
                chain.close().await;
            }
        });
    }
}

/// Binds the local port. A chosen one may still be closing with the tunnel
/// that had it before.
async fn listen(port: u16) -> std::io::Result<TcpListener> {
    let mut tries = 0;
    loop {
        match TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await {
            Err(error) if error.kind() == std::io::ErrorKind::AddrInUse && tries < 5 => {
                tries += 1;
                breathe().await;
            }
            done => return done,
        }
    }
}

async fn accept_tcp(listener: TcpListener, route: Arc<Route>, full: Arc<Notify>) {
    let mut listener = Some(listener);
    // Al abortar esta tarea caen tambien las conexiones que llevaba.
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            accepted = async {
                match &listener {
                    Some(listener) => listener.accept().await,
                    None => std::future::pending().await,
                }
            } => match accepted {
                Ok((stream, _)) => {
                    let _ = stream.set_nodelay(true);
                    let route = route.clone();
                    connections.spawn(async move { route.carry(stream).await });
                }
                Err(_) => breathe().await,
            },
            () = full.notified() => listener = None,
            Some(_) = connections.join_next() => {}
        }
    }
}

#[cfg(unix)]
async fn accept_unix(listener: tokio::net::UnixListener, route: Arc<Route>) {
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            accepted = listener.accept() => match accepted {
                Ok((stream, _)) => {
                    let route = route.clone();
                    connections.spawn(async move { route.carry(stream).await });
                }
                Err(_) => breathe().await,
            },
            Some(_) = connections.join_next() => {}
        }
    }
}

/// Sin descriptores libres, aceptar falla enseguida una y otra vez.
async fn breathe() {
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
}

/// A local socket in a directory only this user can enter.
struct Socket {
    path: PathBuf,
}

#[cfg(unix)]
impl Socket {
    fn bind(name: &str) -> std::io::Result<(Self, tokio::net::UnixListener)> {
        use std::os::unix::fs::DirBuilderExt;
        use std::sync::atomic::AtomicU32;
        static NEXT: AtomicU32 = AtomicU32::new(0);
        // Nombre corto: la ruta de un socket no pasa de unos 100 caracteres.
        loop {
            let dir = std::env::temp_dir().join(format!(
                "rowly-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            match std::fs::DirBuilder::new().mode(0o700).create(&dir) {
                Ok(()) => {
                    let socket = Self {
                        path: dir.join(name),
                    };
                    let listener = tokio::net::UnixListener::bind(&socket.path)?;
                    return Ok((socket, listener));
                }
                // De una sesion anterior con el mismo numero de proceso.
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error),
            }
        }
    }
}

impl Drop for Socket {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
        if let Some(dir) = self.path.parent() {
            let _ = std::fs::remove_dir(dir);
        }
    }
}

#[cfg(test)]
mod tests;
