use serde::Serialize;
use std::fmt;

/// Why a tunnel couldn't be opened, in a form the app can explain in the
/// user's language.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum TunnelErrorKind {
    /// The SSH server doesn't answer, or its name isn't found.
    #[serde(rename = "sshUnreachable")]
    Unreachable,
    /// It doesn't accept the user, the password or the key.
    #[serde(rename = "sshAuth")]
    Auth,
    /// The private key needs a passphrase, or another one.
    #[serde(rename = "sshPassphrase")]
    Passphrase,
    /// The private key isn't there, or isn't one.
    #[serde(rename = "sshKeyFile")]
    KeyFile,
    #[serde(rename = "sshNoAgent")]
    NoAgent,
    /// First time with this server: see `HostKey`.
    #[serde(rename = "sshHostKeyUnknown")]
    HostKeyUnknown,
    /// The server answers with another key than the one recorded.
    #[serde(rename = "sshHostKeyChanged")]
    HostKeyChanged,
    /// The tunnel is open, but the database doesn't answer at its other end.
    #[serde(rename = "sshTarget")]
    Target,
    /// The chosen local port is taken.
    #[serde(rename = "sshLocalPort")]
    LocalPort,
    /// A local socket was asked for, and this system has none.
    #[serde(rename = "sshIdentity")]
    Identity,
    #[serde(rename = "sshOther")]
    Other,
}

/// The key a server answered with, for the user to compare and trust.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKey {
    pub host: String,
    pub port: u16,
    /// `ED25519`, as `ssh` names it.
    pub algorithm: String,
    /// `SHA256:…`
    pub fingerprint: String,
    /// The public key itself, to record exactly the one that was shown.
    pub key: String,
    /// Where another key is recorded, if that's the problem.
    pub recorded: Option<RecordedKey>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RecordedKey {
    pub path: String,
    pub line: usize,
}

/// `detail` never carries a password or a passphrase.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TunnelError {
    pub kind: TunnelErrorKind,
    pub detail: String,
    /// The SSH server it happened with; with several hops, it may not be the
    /// one of the tunnel.
    pub host: Option<String>,
    pub host_key: Option<Box<HostKey>>,
}

impl TunnelError {
    pub(crate) fn new(kind: TunnelErrorKind, detail: impl fmt::Display) -> Self {
        Self {
            kind,
            detail: detail.to_string(),
            host: None,
            host_key: None,
        }
    }

    pub(crate) fn at(mut self, host: &str) -> Self {
        self.host.get_or_insert_with(|| host.to_owned());
        self
    }
}

impl fmt::Display for TunnelError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.detail)
    }
}

impl std::error::Error for TunnelError {}

impl From<russh::Error> for TunnelError {
    fn from(error: russh::Error) -> Self {
        let kind = match &error {
            russh::Error::IO(_)
            | russh::Error::ConnectionTimeout
            | russh::Error::HUP
            | russh::Error::Disconnect => TunnelErrorKind::Unreachable,
            _ => TunnelErrorKind::Other,
        };
        Self::new(kind, error)
    }
}
