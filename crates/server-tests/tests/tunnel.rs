//! El tunel SSH contra servidores de verdad: el sshd de tools/test-dbs/ssh y,
//! detras, cada motor por su nombre en esa red. Como en la app: abrir el
//! tunel, conectar por el y soltarlo.

use khipu_driver_core::{
    ConnectionConfig, ConnectionErrorKind, DriverError, QueryExecutionOptions,
    QueryExecutionResult, TlsMode,
};
use khipu_ssh_tunnel::{
    HostKeyPolicy, SshAuth, SshServer, Tunnel, TunnelConfig, TunnelError, TunnelErrorKind, trust,
};
use rowly_server_tests::{Engine, declared_tls, selected};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const SSH: &str = "rowly-test-ssh";
const SSH_PORT: u16 = 32222;
const PASSPHRASE: &str = "una frase de prueba";

fn run(command: &mut Command) -> String {
    let output = command
        .output()
        .unwrap_or_else(|error| panic!("{command:?}: {error}"));
    assert!(
        output.status.success(),
        "{command:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).into_owned()
}

/// Un directorio de usuario vacio: ni ~/.ssh/known_hosts ni las claves de
/// quien corre la prueba entran en ella.
struct Home {
    path: PathBuf,
    agent: Option<std::process::Child>,
}

impl Home {
    fn new(name: &str) -> Home {
        let path = std::env::temp_dir().join(format!("rowly-tunnel-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(path.join(".ssh")).unwrap();
        // SAFETY: las suites corren con --test-threads=1 y el runtime de
        // cada prueba no tiene mas hilos.
        unsafe {
            std::env::set_var("HOME", &path);
            std::env::remove_var("SSH_AUTH_SOCK");
        }
        Home { path, agent: None }
    }

    fn known_hosts(&self) -> PathBuf {
        self.path.join(".ssh/known_hosts")
    }

    /// Una clave nueva que el servidor acepta.
    fn key(&self, name: &str, passphrase: &str) -> PathBuf {
        let path = self.path.join(name);
        run(Command::new("ssh-keygen")
            .args(["-q", "-t", "ed25519", "-N", passphrase, "-f"])
            .arg(&path));
        let public = std::fs::read_to_string(path.with_extension("pub")).unwrap();
        run(Command::new("docker").args([
            "exec",
            "-u",
            "rowly",
            SSH,
            "sh",
            "-c",
            "printf '%s\n' \"$0\" > ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys",
            public.trim(),
        ]));
        path
    }

    /// Un agente propio con esa clave, y el archivo ya borrado: solo el la tiene.
    fn agent_with(&mut self, key: &Path) {
        let socket = self.path.join("agent.sock");
        let agent = Command::new("ssh-agent")
            .arg("-D")
            .arg("-a")
            .arg(&socket)
            .stdout(Stdio::null())
            .spawn()
            .expect("ssh-agent");
        self.agent = Some(agent);
        let limit = Instant::now() + Duration::from_secs(5);
        while !socket.exists() {
            assert!(Instant::now() < limit, "ssh-agent no abrio su socket");
            std::thread::sleep(Duration::from_millis(20));
        }
        // SAFETY: como en `new`.
        unsafe { std::env::set_var("SSH_AUTH_SOCK", &socket) };
        run(Command::new("ssh-add").arg("-q").arg(key));
        std::fs::remove_file(key).unwrap();
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        if let Some(agent) = &mut self.agent {
            let _ = agent.kill();
            let _ = agent.wait();
        }
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

fn server(auth: SshAuth, key_path: &str, secret: &str) -> SshServer {
    SshServer {
        host: "127.0.0.1".into(),
        alias: String::new(),
        port: SSH_PORT,
        username: "rowly".into(),
        auth,
        key_path: key_path.into(),
        secret: secret.into(),
        host_key: HostKeyPolicy::Ask,
        keep_alive: 30,
        use_ssh_config: true,
    }
}

/// La base como la ve el servidor SSH.
fn behind(engine: Engine, tls_mode: TlsMode) -> ConnectionConfig {
    let mut config = engine.config_with_tls(tls_mode);
    (config.host, config.port) = match engine {
        Engine::MySql => ("mysql".into(), 3306),
        Engine::MariaDb => ("mariadb".into(), 3306),
        Engine::Postgres => ("postgres".into(), 5432),
    };
    config
}

async fn open(server: &SshServer, target: &ConnectionConfig) -> Result<Tunnel, TunnelError> {
    let config = TunnelConfig {
        servers: vec![server.clone()],
        local_port: 0,
    };
    Tunnel::open(config, &target.host, target.port, None).await
}

fn refused(result: Result<Tunnel, TunnelError>, accepted: &str) -> TunnelError {
    match result {
        Ok(_) => panic!("{accepted}"),
        Err(error) => error,
    }
}

fn through(tunnel: &Tunnel, target: &ConnectionConfig) -> ConnectionConfig {
    ConnectionConfig {
        host: "127.0.0.1".into(),
        port: tunnel.port(),
        ..target.clone()
    }
}

/// Confia en el servidor como al aceptar la pregunta de la app.
async fn trusted(server: &SshServer, target: &ConnectionConfig) {
    let asked = refused(open(server, target).await, "no pregunto por la huella");
    assert_eq!(asked.kind, TunnelErrorKind::HostKeyUnknown, "{asked:?}");
    let key = asked.host_key.expect("sin la huella que preguntar");
    assert_eq!(key.algorithm, "ED25519");
    assert!(
        key.fingerprint.starts_with("SHA256:"),
        "{}",
        key.fingerprint
    );
    trust(&key.host, key.port, &key.key).unwrap();
}

/// Las sesiones de `rowly` en el servidor.
fn sessions() -> usize {
    run(Command::new("docker").args(["exec", SSH, "ps", "-o", "args"]))
        .lines()
        .filter(|line| line.contains("rowly") && line.contains("sshd"))
        .count()
}

async fn nothing_left(port: u16) {
    let limit = Instant::now() + Duration::from_secs(5);
    while sessions() > 0 || TcpStream::connect(("127.0.0.1", port)).is_ok() {
        assert!(
            Instant::now() < limit,
            "quedan {} sesiones SSH, puerto {port}",
            sessions()
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

const OPTIONS: QueryExecutionOptions = QueryExecutionOptions::rows(1000);

/// Con cada acceso: la huella se pregunta una sola vez, la consulta llega y al
/// soltar el tunel no queda ni la sesion ni el puerto.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn every_access_reaches_the_database_and_leaves_nothing_open() {
    let mut home = Home::new("access");
    let key = home.key("locked", PASSPHRASE);
    let key = key.to_str().unwrap();
    let with_password = server(SshAuth::Password, "", "rowly");
    let with_key = server(SshAuth::Key, key, PASSPHRASE);
    let engines = selected(Engine::ALL);
    trusted(&with_password, &behind(engines[0], TlsMode::Disabled)).await;

    // Lo que falla dice que fue, sin repetir el secreto.
    let target = behind(engines[0], TlsMode::Disabled);
    for (wrong, kind) in [
        (
            server(SshAuth::Password, "", "otra-clave"),
            TunnelErrorKind::Auth,
        ),
        (
            server(SshAuth::Key, key, "otra-frase"),
            TunnelErrorKind::Passphrase,
        ),
        (server(SshAuth::Agent, "", ""), TunnelErrorKind::NoAgent),
    ] {
        let error = refused(open(&wrong, &target).await, "entro con un acceso malo");
        assert_eq!(error.kind, kind, "{error:?}");
        assert!(!format!("{error:?}").contains("otra-"), "{error:?}");
    }

    let reaches = async |access: &str, server: &SshServer| {
        for &engine in &engines {
            let target = behind(engine, TlsMode::Disabled);
            let tunnel = open(server, &target)
                .await
                .unwrap_or_else(|error| panic!("{engine:?} {access}: {error:?}"));
            let port = tunnel.port();
            let connector = engine
                .connector(&through(&tunnel, &target))
                .await
                .unwrap_or_else(|error| panic!("{engine:?} {access}: {error}"));
            let result = connector.execute_query("SELECT 41 + 1", OPTIONS).await;
            assert!(
                matches!(&result, QueryExecutionResult::ResultSet { .. }),
                "{engine:?} {access}: {result:?}"
            );
            assert!(
                sessions() > 0,
                "{engine:?} {access}: no paso por el servidor SSH"
            );
            drop(connector);
            drop(tunnel);
            nothing_left(port).await;
        }
    };
    reaches("password", &with_password).await;
    reaches("key", &with_key).await;
    let plain = home.key("agent", "");
    home.agent_with(&plain);
    reaches("agent", &server(SshAuth::Agent, "", "")).await;
}

/// Otra huella para el mismo servidor no se acepta ni con «Aceptar», y dice en
/// que linea esta la anotada.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_changed_host_key_is_refused() {
    let home = Home::new("changed");
    let other = home.key("other", "");
    let public = std::fs::read_to_string(other.with_extension("pub")).unwrap();
    std::fs::write(
        home.known_hosts(),
        format!("# otro servidor\n[127.0.0.1]:{SSH_PORT} {public}"),
    )
    .unwrap();
    let target = behind(selected(Engine::ALL)[0], TlsMode::Disabled);
    for policy in [
        HostKeyPolicy::Ask,
        HostKeyPolicy::Accept,
        HostKeyPolicy::Reject,
    ] {
        let server = SshServer {
            host_key: policy,
            ..server(SshAuth::Password, "", "rowly")
        };
        let error = refused(open(&server, &target).await, "acepto otra huella");
        assert_eq!(error.kind, TunnelErrorKind::HostKeyChanged, "{error:?}");
        let recorded = error
            .host_key
            .and_then(|key| key.recorded)
            .expect("sin la linea anotada");
        assert_eq!(recorded.line, 2);
    }
}

/// Que la base no conteste no es un fallo del servidor SSH.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn a_database_that_does_not_answer_is_told_apart() {
    let _home = Home::new("target");
    let server = server(SshAuth::Password, "", "rowly");
    let mut target = behind(selected(Engine::ALL)[0], TlsMode::Disabled);
    trusted(&server, &target).await;
    target.port = 1;
    let error = refused(open(&server, &target).await, "llego a un puerto cerrado");
    assert_eq!(error.kind, TunnelErrorKind::Target, "{error:?}");
}

/// TLS va de punta a punta: se cifra por dentro del tunel, y «Verificar CA y
/// host» sigue comparando el certificado con el nombre de la base.
#[tokio::test]
#[ignore = "requiere tools/test-dbs/up.sh"]
async fn tls_works_inside_the_tunnel() {
    let _home = Home::new("tls");
    let server = server(SshAuth::Password, "", "rowly");
    let mut asked = false;
    for engine in selected(Engine::ALL) {
        if declared_tls(engine) != "encrypted" {
            continue;
        }
        let target = behind(engine, TlsMode::Required);
        if !asked {
            trusted(&server, &target).await;
            asked = true;
        }
        let tunnel = open(&server, &target).await.unwrap();
        let connector = engine.connector(&through(&tunnel, &target)).await.unwrap();
        assert_eq!(connector.tls_status().encrypted, Some(true), "{engine:?}");

        let mut verified = behind(engine, TlsMode::VerifyIdentity);
        verified.ca_certificate_path = Some(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../tools/test-dbs/tls/unrelated-ca.pem")
                .to_string_lossy()
                .into_owned(),
        );
        let rejected = engine.connector(&through(&tunnel, &verified)).await.err();
        assert!(
            matches!(
                rejected,
                Some(DriverError::Connection {
                    kind: ConnectionErrorKind::TlsCertificate,
                    ..
                })
            ),
            "{engine:?}: acepto el certificado de otra CA"
        );
    }
}
