//! Against an SSH server in this same process.

use super::*;
use crate::files::tests::TempDir;
use russh::keys::{Algorithm, PrivateKey, PublicKey};
use russh::server::{self, Auth, Msg, Session, VerifiedPublicKey};
use russh::{Channel, MethodKind, MethodSet};
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::Mutex as StdMutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpStream, UnixStream};

const PASSWORD: &str = "hunter2";

#[derive(Clone, Default)]
struct Bastion {
    key: Option<PublicKey>,
    /// Asks for the password as a question, like many servers.
    asks: bool,
    alive: Arc<AtomicUsize>,
    logins: Arc<AtomicUsize>,
    /// To cut the sessions from outside.
    sessions: Arc<StdMutex<HashMap<usize, server::Handle>>>,
}

struct Guest {
    bastion: Bastion,
    id: usize,
}

impl Drop for Guest {
    fn drop(&mut self) {
        self.bastion.alive.fetch_sub(1, Ordering::SeqCst);
        self.bastion.sessions.lock().unwrap().remove(&self.id);
    }
}

impl server::Handler for Guest {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, russh::Error> {
        if self.bastion.asks {
            return Ok(Auth::Reject {
                proceed_with_methods: Some(MethodSet::from(&[MethodKind::KeyboardInteractive][..])),
                partial_success: false,
            });
        }
        Ok(accept(user == "ana" && password == PASSWORD))
    }

    async fn auth_keyboard_interactive<'a>(
        &'a mut self,
        _: &str,
        _: &str,
        response: Option<server::Response<'a>>,
    ) -> Result<Auth, russh::Error> {
        let Some(mut response) = response else {
            return Ok(Auth::Partial {
                name: Cow::Borrowed(""),
                instructions: Cow::Borrowed(""),
                prompts: Cow::Borrowed(&[(Cow::Borrowed("Password: "), false)]),
            });
        };
        let reply = response.next();
        Ok(accept(reply.as_deref() == Some(PASSWORD.as_bytes())))
    }

    async fn auth_publickey(
        &mut self,
        _: &str,
        key: VerifiedPublicKey<'_>,
    ) -> Result<Auth, russh::Error> {
        let known = self.bastion.key.as_ref();
        Ok(accept(known.is_some_and(|known| {
            known.key_data() == key.public_key.key_data()
        })))
    }

    async fn auth_succeeded(&mut self, session: &mut Session) -> Result<(), russh::Error> {
        self.bastion.logins.fetch_add(1, Ordering::SeqCst);
        let mut sessions = self.bastion.sessions.lock().unwrap();
        sessions.insert(self.id, session.handle());
        Ok(())
    }

    async fn channel_open_direct_tcpip(
        &mut self,
        channel: Channel<Msg>,
        host: &str,
        port: u32,
        _: &str,
        _: u32,
        reply: server::ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), russh::Error> {
        if let Ok(mut target) = TcpStream::connect((host, port as u16)).await {
            reply.accept().await;
            tokio::spawn(async move {
                let _ = copy_bidirectional(&mut channel.into_stream(), &mut target).await;
            });
        } else {
            reply.reject(russh::ChannelOpenFailure::ConnectFailed).await;
        }
        Ok(())
    }
}

fn accept(yes: bool) -> Auth {
    if yes { Auth::Accept } else { Auth::reject() }
}

fn new_key() -> PrivateKey {
    PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap()
}

impl Bastion {
    async fn start(&self, key: PrivateKey) -> u16 {
        let mut config = server::Config::default();
        config.auth_rejection_time = Duration::ZERO;
        config.keys = vec![key];
        let config = Arc::new(config);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let bastion = self.clone();
        tokio::spawn(async move {
            let mut id = 0;
            while let Ok((stream, _)) = listener.accept().await {
                id += 1;
                let guest = Guest {
                    bastion: bastion.clone(),
                    id,
                };
                bastion.alive.fetch_add(1, Ordering::SeqCst);
                let config = config.clone();
                tokio::spawn(async move {
                    if let Ok(session) = server::run_stream(config, stream, guest).await {
                        let _ = session.await;
                    }
                });
            }
        });
        port
    }

    async fn cut(&self) {
        let sessions: Vec<_> = self.sessions.lock().unwrap().values().cloned().collect();
        for session in sessions {
            let _ = session
                .disconnect(russh::Disconnect::ByApplication, "".into(), "".into())
                .await;
        }
    }
}

/// Says back what it hears: the database.
async fn echo() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let (mut stream, _) = listener.accept().await.unwrap();
            tokio::spawn(async move {
                let (mut read, mut write) = stream.split();
                let _ = tokio::io::copy(&mut read, &mut write).await;
            });
        }
    });
    port
}

fn server_at(port: u16) -> SshServer {
    SshServer {
        host: "127.0.0.1".into(),
        alias: String::new(),
        port,
        username: "ana".into(),
        auth: SshAuth::Password,
        key_path: String::new(),
        secret: PASSWORD.into(),
        host_key: HostKeyPolicy::Accept,
        keep_alive: 30,
        use_ssh_config: false,
    }
}

fn through(servers: Vec<SshServer>) -> TunnelConfig {
    TunnelConfig {
        servers,
        local_port: 0,
    }
}

async fn open(config: TunnelConfig, target: u16, dir: &TempDir) -> Result<Tunnel, TunnelError> {
    let known = vec![dir.path().join("known_hosts")];
    Tunnel::open_with(config, "127.0.0.1", target, Some(".s.5432"), known).await
}

async fn says_back(mut stream: impl AsyncRead + AsyncWrite + Unpin) -> bool {
    let mut reply = [0; 4];
    stream.write_all(b"hola").await.is_ok()
        && stream.read_exact(&mut reply).await.is_ok()
        && &reply == b"hola"
}

async fn works(tunnel: &Tunnel) -> bool {
    says_back(
        TcpStream::connect(("127.0.0.1", tunnel.port()))
            .await
            .unwrap(),
    )
    .await
}

async fn until(mut done: impl FnMut() -> bool) -> bool {
    for _ in 0..200 {
        if done() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    false
}

#[tokio::test]
async fn a_closed_tunnel_leaves_nothing_behind() {
    let dir = TempDir::new();
    let bastion = Bastion::default();
    let port = bastion.start(new_key()).await;
    let tunnel = open(through(vec![server_at(port)]), echo().await, &dir)
        .await
        .unwrap();
    assert!(works(&tunnel).await);
    let socket = tunnel.socket().unwrap().to_owned();
    assert!(says_back(UnixStream::connect(&socket).await.unwrap()).await);

    // Con una conexion todavia abierta.
    let mut open = TcpStream::connect(("127.0.0.1", tunnel.port()))
        .await
        .unwrap();
    open.write_all(b"hola").await.unwrap();
    open.read_exact(&mut [0; 4]).await.unwrap();
    let local = tunnel.port();
    drop(tunnel);
    assert!(until(|| bastion.alive.load(Ordering::SeqCst) == 0).await);
    assert!(until(|| std::net::TcpStream::connect(("127.0.0.1", local)).is_err()).await);
    assert_eq!(open.read(&mut [0; 4]).await.unwrap_or(0), 0);
    assert!(!socket.parent().unwrap().exists());
}

#[tokio::test]
async fn a_cut_tunnel_opens_again_with_the_next_connection() {
    let dir = TempDir::new();
    let bastion = Bastion::default();
    let port = bastion.start(new_key()).await;
    let tunnel = open(through(vec![server_at(port)]), echo().await, &dir)
        .await
        .unwrap();
    assert!(!tunnel.is_cut());
    bastion.cut().await;
    assert!(until(|| tunnel.is_cut()).await);
    let (one, two) = tokio::join!(works(&tunnel), works(&tunnel));
    assert!(one && two);
    assert!(!tunnel.is_cut());
    // Las dos a la vez, por una sola sesion nueva.
    assert_eq!(bastion.logins.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn keys_passwords_and_questions() {
    let dir = TempDir::new();
    let target = echo().await;
    let key = new_key();
    let bastion = Bastion {
        key: Some(key.public_key().clone()),
        ..Default::default()
    };
    let port = bastion.start(new_key()).await;
    let ending = russh::keys::ssh_key::LineEnding::LF;
    let plain = dir.write("plain", &key.to_openssh(ending).unwrap());
    let locked = key.encrypt(&mut rand::rng(), "frase").unwrap();
    let locked = dir.write("locked", &locked.to_openssh(ending).unwrap());
    let junk = dir.write("junk", "nada");
    let with = |path: &Path, secret: &str| {
        through(vec![SshServer {
            auth: SshAuth::Key,
            key_path: path.to_string_lossy().into_owned(),
            secret: secret.into(),
            ..server_at(port)
        }])
    };
    let kind = |result: Result<Tunnel, TunnelError>| {
        let error = result.expect_err("it should fail");
        assert!(!format!("{error:?}").contains("mala"));
        error.kind
    };
    assert!(works(&open(with(&plain, ""), target, &dir).await.unwrap()).await);
    assert!(works(&open(with(&locked, "frase"), target, &dir).await.unwrap()).await);
    let passphrase = TunnelErrorKind::Passphrase;
    assert_eq!(
        kind(open(with(&locked, ""), target, &dir).await),
        passphrase
    );
    assert_eq!(
        kind(open(with(&locked, "mala"), target, &dir).await),
        passphrase
    );
    assert_eq!(
        kind(open(with(&junk, ""), target, &dir).await),
        TunnelErrorKind::KeyFile
    );
    let missing = dir.path().join("missing");
    assert_eq!(
        kind(open(with(&missing, ""), target, &dir).await),
        TunnelErrorKind::KeyFile
    );
    let wrong = SshServer {
        secret: "mala".into(),
        ..server_at(port)
    };
    assert_eq!(
        kind(open(through(vec![wrong]), target, &dir).await),
        TunnelErrorKind::Auth
    );

    let asking = Bastion {
        asks: true,
        ..Default::default()
    };
    let port = asking.start(new_key()).await;
    assert!(
        works(
            &open(through(vec![server_at(port)]), target, &dir)
                .await
                .unwrap()
        )
        .await
    );
}

#[tokio::test]
async fn a_new_server_is_asked_about_once_and_a_changed_one_refused() {
    let dir = TempDir::new();
    let target = echo().await;
    let bastion = Bastion::default();
    let port = bastion.start(new_key()).await;
    let asking = |port| {
        through(vec![SshServer {
            host_key: HostKeyPolicy::Ask,
            ..server_at(port)
        }])
    };
    let error = open(asking(port), target, &dir).await.unwrap_err();
    assert_eq!(error.kind, TunnelErrorKind::HostKeyUnknown);
    assert_eq!(bastion.logins.load(Ordering::SeqCst), 0);
    let shown = error.host_key.unwrap();
    assert_eq!(shown.algorithm, "ED25519");
    assert!(shown.fingerprint.starts_with("SHA256:"));

    let path = dir.path().join("known_hosts");
    let key = PublicKey::from_openssh(&shown.key).unwrap();
    known_hosts::learn(&path, &shown.host, shown.port, &key).unwrap();
    assert!(works(&open(asking(port), target, &dir).await.unwrap()).await);

    // Otra clave en la misma direccion, aunque se acepten las nuevas.
    let other = new_key();
    std::fs::remove_file(&path).unwrap();
    known_hosts::learn(&path, &shown.host, shown.port, other.public_key()).unwrap();
    let error = open(through(vec![server_at(port)]), target, &dir)
        .await
        .unwrap_err();
    assert_eq!(error.kind, TunnelErrorKind::HostKeyChanged);
    assert_eq!(error.host_key.unwrap().recorded.unwrap().line, 1);

    let rejecting = through(vec![SshServer {
        host_key: HostKeyPolicy::Reject,
        ..server_at(bastion.start(new_key()).await)
    }]);
    let error = open(rejecting, target, &dir).await.unwrap_err();
    assert_eq!(error.kind, TunnelErrorKind::HostKeyUnknown);
    assert_eq!(error.host_key, None);
}

#[tokio::test]
async fn through_another_server() {
    let dir = TempDir::new();
    let (edge, inner) = (Bastion::default(), Bastion::default());
    let servers = vec![
        server_at(edge.start(new_key()).await),
        server_at(inner.start(new_key()).await),
    ];
    let tunnel = open(through(servers), echo().await, &dir).await.unwrap();
    assert!(works(&tunnel).await);
    assert_eq!(edge.logins.load(Ordering::SeqCst), 1);
    assert_eq!(inner.logins.load(Ordering::SeqCst), 1);
    drop(tunnel);
    assert!(until(|| edge.alive.load(Ordering::SeqCst) == 0).await);
    assert!(until(|| inner.alive.load(Ordering::SeqCst) == 0).await);
}

#[tokio::test]
async fn each_failure_says_what_failed() {
    let dir = TempDir::new();
    let closed = {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        listener.local_addr().unwrap().port()
    };
    let bastion = Bastion::default();
    let port = bastion.start(new_key()).await;
    let error = open(through(vec![server_at(port)]), closed, &dir)
        .await
        .unwrap_err();
    assert_eq!(error.kind, TunnelErrorKind::Target);
    let error = open(through(vec![server_at(closed)]), port, &dir)
        .await
        .unwrap_err();
    assert_eq!(error.kind, TunnelErrorKind::Unreachable);
    assert_eq!(error.host.as_deref(), Some("127.0.0.1"));

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let taken = TunnelConfig {
        local_port: listener.local_addr().unwrap().port(),
        ..through(vec![server_at(port)])
    };
    let error = open(taken, port, &dir).await.unwrap_err();
    assert_eq!(error.kind, TunnelErrorKind::LocalPort);
}

#[tokio::test]
async fn a_chosen_port_passes_from_one_tunnel_to_the_next() {
    let dir = TempDir::new();
    let target = echo().await;
    let port = Bastion::default().start(new_key()).await;
    let free = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let chosen = TunnelConfig {
        local_port: free.local_addr().unwrap().port(),
        ..through(vec![server_at(port)])
    };
    drop(free);
    let first = open(chosen.clone(), target, &dir).await.unwrap();
    let mut before = TcpStream::connect(("127.0.0.1", first.port()))
        .await
        .unwrap();
    assert!(says_back(&mut before).await);
    first.yield_port();
    let second = open(chosen, target, &dir).await.unwrap();
    assert_eq!(first.port(), second.port());
    assert!(works(&second).await);
    assert!(says_back(&mut before).await);
}
