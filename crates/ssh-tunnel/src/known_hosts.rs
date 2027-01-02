//! Which servers are already trusted, in the same `~/.ssh/known_hosts` that
//! `ssh` uses. russh has its own reader, but it skips comments when counting
//! lines and doesn't know patterns nor revoked keys.

use crate::files;
use crate::ssh_config::matches_list;
use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use ring::hmac;
use russh::keys::{Algorithm, PublicKey, parse_public_key_base64};
use std::fs::OpenOptions;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Known {
    Trusted,
    /// Nothing recorded for the host.
    Unknown,
    /// Another key is recorded, or this one is revoked.
    Changed {
        path: PathBuf,
        line: usize,
    },
}

/// The user's file first: the one a trusted server is added to.
pub(crate) fn user_files() -> Vec<PathBuf> {
    let mut paths: Vec<PathBuf> = files::ssh_dir()
        .map(|dir| dir.join("known_hosts"))
        .into_iter()
        .collect();
    if cfg!(unix) {
        paths.push("/etc/ssh/ssh_known_hosts".into());
    }
    paths
}

struct Entry {
    path: PathBuf,
    line: usize,
    revoked: bool,
    key: PublicKey,
}

fn name_of(host: &str, port: u16) -> String {
    let host = host.to_lowercase();
    if port == 22 {
        host
    } else {
        format!("[{host}]:{port}")
    }
}

fn entries(paths: &[PathBuf], host: &str, port: u16) -> Vec<Entry> {
    let name = name_of(host, port);
    let mut found = Vec::new();
    for path in paths {
        let Ok(bytes) = std::fs::read(path) else {
            continue;
        };
        for (index, line) in String::from_utf8_lossy(&bytes).lines().enumerate() {
            let mut fields = line.split_whitespace().peekable();
            let marker = fields.next_if(|field| field.starts_with('@'));
            // Un certificado de autoridad no dice nada de una clave suelta.
            if marker.is_some_and(|marker| marker != "@revoked") {
                continue;
            }
            let (Some(hosts), Some(_), Some(key)) = (fields.next(), fields.next(), fields.next())
            else {
                continue;
            };
            if hosts.starts_with('#') || !names(hosts, &name) {
                continue;
            }
            if let Ok(key) = parse_public_key_base64(key) {
                found.push(Entry {
                    path: path.clone(),
                    line: index + 1,
                    revoked: marker.is_some(),
                    key,
                });
            }
        }
    }
    found
}

fn names(hosts: &str, name: &str) -> bool {
    let Some(hashed) = hosts.strip_prefix("|1|") else {
        return matches_list(name, &hosts.split(',').collect::<Vec<_>>());
    };
    let Some((salt, hash)) = hashed.split_once('|') else {
        return false;
    };
    let (Ok(salt), Ok(hash)) = (BASE64_STANDARD.decode(salt), BASE64_STANDARD.decode(hash)) else {
        return false;
    };
    let key = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, &salt);
    hmac::verify(&key, name.as_bytes(), &hash).is_ok()
}

/// The kinds of key recorded for the host: asking for those first is what
/// keeps a server with several keys from looking like a different one.
pub(crate) fn algorithms(paths: &[PathBuf], host: &str, port: u16) -> Vec<Algorithm> {
    entries(paths, host, port)
        .into_iter()
        .filter(|entry| !entry.revoked)
        .map(|entry| entry.key.algorithm())
        .collect()
}

pub(crate) fn check(paths: &[PathBuf], host: &str, port: u16, key: &PublicKey) -> Known {
    let entries = entries(paths, host, port);
    let same = |entry: &&Entry| entry.key.key_data() == key.key_data();
    let changed = |entry: &Entry| Known::Changed {
        path: entry.path.clone(),
        line: entry.line,
    };
    if let Some(revoked) = entries.iter().filter(|entry| entry.revoked).find(same) {
        return changed(revoked);
    }
    let mut trusted = entries.iter().filter(|entry| !entry.revoked);
    if trusted.clone().any(|entry| same(&entry)) {
        return Known::Trusted;
    }
    trusted.next().map_or(Known::Unknown, changed)
}

pub(crate) fn learn(path: &Path, host: &str, port: u16, key: &PublicKey) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        create_private_dir(dir)?;
    }
    let mut options = OpenOptions::new();
    options.read(true).append(true).create(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(path)?;
    let mut last = *b"\n";
    if file.seek(SeekFrom::End(-1)).is_ok() {
        file.read_exact(&mut last)?;
    }
    let key = key.to_openssh().map_err(std::io::Error::other)?;
    // Sin el comentario que traiga la clave.
    let key: Vec<&str> = key.split_whitespace().take(2).collect();
    let start = if last == *b"\n" { "" } else { "\n" };
    // De una sola escritura: dos ventanas pueden añadir a la vez.
    file.write_all(format!("{start}{} {}\n", name_of(host, port), key.join(" ")).as_bytes())
}

fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    if dir.is_dir() {
        return Ok(());
    }
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files::tests::TempDir;

    // Las claves y el host cifrado son los de las pruebas de russh.
    const ONE: &str = "AAAAC3NzaC1lZDI1NTE5AAAAIJdD7y3aLq454yWBdwLWbieU1ebz9/cu7/QEXn9OIeZJ";
    const TWO: &str = "AAAAC3NzaC1lZDI1NTE5AAAAIA6rWI3G1sz07DnfFlrouTcysQlj2P+jpNSOEWD9OJ3X";
    const HASHED: &str = "AAAAC3NzaC1lZDI1NTE5AAAAILIG2T/B0l0gaqj3puu510tu9N1OkQ4znY3LYuEm5zCF";

    fn key(base64: &str) -> PublicKey {
        parse_public_key_base64(base64).unwrap()
    }

    #[test]
    fn hosts_are_found_by_name_pattern_and_hash() {
        let dir = TempDir::new();
        let path = dir.write(
            "known_hosts",
            &format!(
                "# comentario\n[localhost]:13265 ssh-ed25519 {ONE}\n*.corp,!bad.corp ssh-ed25519 {TWO} nota\n\
                 |1|O33ESRMWPVkMYIwJ1Uw+n877jTo=|nuuC5vEqXlEZ/8BXQR7m619W6Ak= ssh-ed25519 {HASHED}\n\
                 @revoked * ssh-ed25519 {HASHED}x\n@cert-authority * ssh-ed25519 {ONE}\n"
            ),
        );
        let files = [path.clone()];
        let check = |host, port, known| super::check(&files, host, port, &key(known));
        assert_eq!(check("LOCALHOST", 13265, ONE), Known::Trusted);
        assert_eq!(check("localhost", 22, ONE), Known::Unknown);
        assert_eq!(check("db.corp", 22, TWO), Known::Trusted);
        assert_eq!(check("bad.corp", 22, TWO), Known::Unknown);
        assert_eq!(check("example.com", 22, HASHED), Known::Trusted);
        // Contando los comentarios, como lo enseña un editor.
        assert_eq!(check("db.corp", 22, ONE), Known::Changed { path, line: 3 });
    }

    #[test]
    fn a_revoked_key_is_never_trusted() {
        let dir = TempDir::new();
        let path = dir.write(
            "known_hosts",
            &format!("db ssh-ed25519 {ONE}\n@revoked * ssh-ed25519 {ONE}\n"),
        );
        assert_eq!(
            check(std::slice::from_ref(&path), "db", 22, &key(ONE)),
            Known::Changed { path, line: 2 }
        );
    }

    #[test]
    fn a_learned_host_is_trusted_on_its_port_only() {
        let dir = TempDir::new();
        // Sin salto de linea al final.
        let path = dir.write("known_hosts", &format!("other ssh-ed25519 {TWO}"));
        learn(&path, "Db", 2222, &key(ONE)).unwrap();
        let files = [path.clone()];
        assert_eq!(check(&files, "db", 2222, &key(ONE)), Known::Trusted);
        assert_eq!(check(&files, "db", 22, &key(ONE)), Known::Unknown);
        assert_eq!(check(&files, "other", 22, &key(TWO)), Known::Trusted);
        assert_eq!(std::fs::read_to_string(&path).unwrap().lines().count(), 2);
        assert_eq!(algorithms(&files, "db", 2222), [Algorithm::Ed25519]);
    }
}
