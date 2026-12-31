//! El uso que informa el CLI: modelo, contexto y limites del plan.
//!
//! Claude Code entrega esos datos a un comando de barra de estado. El comando
//! es esta misma aplicacion con `FLAG`: lee lo que recibe, se lo pasa a la
//! sesion por su puerta y termina sin abrir ventana. No se leen credenciales
//! ni archivos del CLI. Codex no ofrece algo equivalente.

use crate::services::agent_launch::TOKEN_VAR;
use serde::Serialize;
use serde_json::Value;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpStream};
use std::path::Path;
use std::time::Duration;

/// El primer argumento con el que la aplicacion es solo ese comando.
const FLAG: &str = "--agent-usage";
/// La ruta de la sesion que lo recibe.
pub(crate) const PATH: &str = "/usage";
/// Un informe real mide unos dos kilobytes.
pub(crate) const MAX_BYTES: usize = 64 * 1024;
const TIMEOUT: Duration = Duration::from_secs(2);

/// Un limite del plan: cuanto se uso y cuando se renueva (segundos Unix).
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Limit {
    used: f64,
    resets_at: Option<i64>,
}

/// Lo que se muestra. Todo es opcional: con clave de API no hay limites, y
/// antes de la primera respuesta tampoco.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Usage {
    model: Option<String>,
    context: Option<f64>,
    session: Option<Limit>,
    week: Option<Limit>,
}

fn percentage(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .filter(|used| used.is_finite())
        .map(|used| used.clamp(0.0, 100.0))
}

impl Usage {
    pub(crate) fn read(report: &[u8]) -> Option<Self> {
        let report: Value = serde_json::from_slice(report).ok()?;
        let limit = |name: &str| {
            let limit = &report["rate_limits"][name];
            Some(Limit {
                used: percentage(&limit["used_percentage"])?,
                resets_at: limit["resets_at"].as_f64().map(|at| at as i64),
            })
        };
        Some(Self {
            model: report["model"]["display_name"]
                .as_str()
                .map(|name| name.chars().take(60).collect()),
            context: percentage(&report["context_window"]["used_percentage"]),
            session: limit("five_hour"),
            week: limit("seven_day"),
        })
    }
}

/// El comando para la barra de estado del CLI. `None` si la ruta de la
/// aplicacion no se puede escribir sin ambiguedad en su shell.
pub(crate) fn command(program: &Path, port: u16) -> Option<String> {
    let program = program.to_str()?.replace('\\', "/");
    let plain = |c: char| c.is_alphanumeric() || " /:._-+~()@,=".contains(c);
    program
        .chars()
        .all(plain)
        .then(|| format!("\"{program}\" {FLAG} {port}"))
}

/// Si la aplicacion se abrio como ese comando, lo cumple y devuelve `true`.
/// En silencio: lo que se imprima saldria en la terminal del agente.
pub(crate) fn forwarded() -> bool {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() != Some(FLAG) {
        return false;
    }
    let port = args.next().and_then(|port| port.parse::<u16>().ok());
    if let (Some(port), Ok(token)) = (port, std::env::var(TOKEN_VAR)) {
        let mut report = Vec::new();
        let _ = std::io::stdin()
            .lock()
            .take(MAX_BYTES as u64)
            .read_to_end(&mut report);
        let _ = send(port, &token, &report);
    }
    true
}

fn send(port: u16, token: &str, report: &[u8]) -> std::io::Result<()> {
    let mut stream = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), TIMEOUT)?;
    stream.set_write_timeout(Some(TIMEOUT))?;
    stream.set_read_timeout(Some(TIMEOUT))?;
    write!(
        stream,
        "POST {PATH} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\n\
         Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        report.len()
    )?;
    stream.write_all(report)?;
    // Hasta que responda: cerrar antes podria cortar el envio.
    let _ = stream.read(&mut [0; 64])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_the_cli_reports_and_nothing_else() {
        let report = br#"{"cwd":"/secreto","model":{"id":"x","display_name":"Sonnet"},
            "context_window":{"used_percentage":12},
            "rate_limits":{"five_hour":{"used_percentage":38.5,"resets_at":1782000000},
                           "seven_day":{"used_percentage":140,"resets_at":null}}}"#;
        let usage = Usage::read(report).unwrap();
        assert_eq!(
            serde_json::to_value(&usage).unwrap(),
            serde_json::json!({
                "model": "Sonnet",
                "context": 12.0,
                "session": { "used": 38.5, "resetsAt": 1_782_000_000 },
                "week": { "used": 100.0, "resetsAt": null },
            })
        );
    }

    #[test]
    fn without_a_plan_there_are_no_limits() {
        let usage = Usage::read(br#"{"model":{"display_name":"Opus"}}"#).unwrap();
        assert_eq!(
            (usage.session, usage.week, usage.context),
            (None, None, None)
        );
        assert_eq!(Usage::read(b"no es json"), None);
    }

    #[test]
    fn the_command_never_leaves_its_quotes() {
        let of = |path: &str| command(Path::new(path), 7);
        assert_eq!(
            of("/opt/Rowly DB/rowly").as_deref(),
            Some("\"/opt/Rowly DB/rowly\" --agent-usage 7")
        );
        for hostile in ["/a\"; rm x", "/a$HOME", "/a`id`", "/a\nb", "/a!b", "/a%b"] {
            assert_eq!(of(hostile), None, "{hostile}");
        }
    }
}
