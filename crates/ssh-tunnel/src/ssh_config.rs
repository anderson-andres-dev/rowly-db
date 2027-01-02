//! What `ssh` would read from `~/.ssh/config` for a host: address, user, port,
//! key and the hosts to jump through. As in OpenSSH, the first value found for
//! each option wins.

use crate::files;
use serde::Serialize;
use std::path::{Path, PathBuf};

/// A file that includes itself stops here, as in OpenSSH.
const MAX_INCLUDES: usize = 16;

/// A named host of the file, to offer it as a tunnel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigHost {
    pub alias: String,
    pub host: String,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub identity_file: Option<String>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct HostOptions {
    pub host_name: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub identity_files: Vec<String>,
    pub identity_agent: Option<String>,
    pub proxy_jump: Option<String>,
    pub proxy_command: Option<String>,
}

#[derive(Debug, Default)]
pub(crate) struct SshConfig {
    blocks: Vec<Block>,
}

#[derive(Debug, Clone)]
struct Block {
    /// Every list must match: an `Include` inside a `Host` keeps both.
    hosts: Vec<Vec<String>>,
    options: Vec<(String, String)>,
}

/// The hosts of `~/.ssh/config` with a name of their own, in file order.
pub fn config_hosts() -> Vec<ConfigHost> {
    SshConfig::of_user().hosts()
}

impl SshConfig {
    pub(crate) fn of_user() -> Self {
        files::ssh_dir().map_or_else(Self::default, |dir| Self::load(&dir.join("config"), &dir))
    }

    pub(crate) fn load(path: &Path, ssh_dir: &Path) -> Self {
        let mut config = Self::default();
        config.read(path, ssh_dir, &[], 0);
        config
    }

    fn read(&mut self, path: &Path, ssh_dir: &Path, within: &[Vec<String>], depth: usize) {
        let Ok(text) = std::fs::read_to_string(path) else {
            return;
        };
        let start = |hosts| Block {
            hosts,
            options: Vec::new(),
        };
        let mut block = start(within.to_vec());
        for line in text.lines() {
            let Some((key, args)) = split_line(line) else {
                continue;
            };
            match key.as_str() {
                "host" | "match" => {
                    let patterns = if key == "host" {
                        args
                    } else {
                        match_hosts(&args)
                    };
                    let mut hosts = within.to_vec();
                    hosts.push(patterns);
                    self.blocks
                        .push(std::mem::replace(&mut block, start(hosts)));
                }
                "include" if depth < MAX_INCLUDES => {
                    let hosts = block.hosts.clone();
                    self.blocks
                        .push(std::mem::replace(&mut block, start(hosts.clone())));
                    for path in args.iter().flat_map(|arg| included(arg, ssh_dir)) {
                        self.read(&path, ssh_dir, &hosts, depth + 1);
                    }
                }
                _ => {
                    // ProxyCommand lleva la linea entera.
                    block.options.push((key, args.join(" ")));
                }
            }
        }
        self.blocks.push(block);
    }

    pub(crate) fn options(&self, alias: &str) -> HostOptions {
        let mut found = HostOptions::default();
        let blocks = self
            .blocks
            .iter()
            .filter(|block| block.hosts.iter().all(|list| matches_list(alias, list)));
        for (key, value) in blocks.flat_map(|block| &block.options) {
            let value = || value.clone();
            match key.as_str() {
                "hostname" => found.host_name = found.host_name.or_else(|| Some(value())),
                "user" => found.user = found.user.or_else(|| Some(value())),
                "port" => found.port = found.port.or_else(|| value().parse().ok()),
                "identityfile" => found.identity_files.push(value()),
                "identityagent" => {
                    found.identity_agent = found.identity_agent.or_else(|| Some(value()));
                }
                "proxyjump" => found.proxy_jump = found.proxy_jump.or_else(|| Some(value())),
                "proxycommand" => {
                    found.proxy_command = found.proxy_command.or_else(|| Some(value()));
                }
                _ => {}
            }
        }
        found.host_name = found.host_name.map(|name| name.replace("%h", alias));
        let none = |value: &String| value.eq_ignore_ascii_case("none");
        found.proxy_jump = found.proxy_jump.filter(|value| !none(value));
        found.proxy_command = found.proxy_command.filter(|value| !none(value));
        found.identity_files.retain(|value| !none(value));
        let host = found.host_name.as_deref().unwrap_or(alias).to_owned();
        let user = found.user.clone().unwrap_or_default();
        for path in &mut found.identity_files {
            *path = path.replace("%h", &host).replace("%r", &user);
        }
        found
    }

    fn hosts(&self) -> Vec<ConfigHost> {
        let mut hosts: Vec<ConfigHost> = Vec::new();
        for alias in self
            .blocks
            .iter()
            .flat_map(|block| block.hosts.iter().flatten())
        {
            if alias.contains(['*', '?', '!']) || hosts.iter().any(|host| host.alias == *alias) {
                continue;
            }
            let options = self.options(alias);
            hosts.push(ConfigHost {
                alias: alias.clone(),
                host: options.host_name.unwrap_or_else(|| alias.clone()),
                user: options.user,
                port: options.port,
                identity_file: options.identity_files.into_iter().next(),
            });
        }
        hosts
    }
}

/// `Key value`, `Key=value` and quoted values; `None` for a blank line or a
/// comment.
fn split_line(line: &str) -> Option<(String, Vec<String>)> {
    let line = line.trim();
    if line.is_empty() || line.starts_with('#') {
        return None;
    }
    let end = line
        .find(|c: char| c.is_whitespace() || c == '=')
        .unwrap_or(line.len());
    let (key, rest) = line.split_at(end);
    let rest = rest.trim_start();
    let rest = rest.strip_prefix('=').unwrap_or(rest);
    let mut args = Vec::new();
    let mut current = String::new();
    let (mut quoted, mut open) = (false, false);
    for c in rest.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                open = true;
            }
            c if c.is_whitespace() && !quoted => {
                if open {
                    args.push(std::mem::take(&mut current));
                }
                open = false;
            }
            // Un comentario al final de la linea.
            '#' if !open && !quoted => break,
            c => {
                current.push(c);
                open = true;
            }
        }
    }
    if open {
        args.push(current);
    }
    Some((key.to_ascii_lowercase(), args))
}

/// The hosts a `Match` applies to. What can't be known here (`exec`, `user`...)
/// matches none.
fn match_hosts(args: &[String]) -> Vec<String> {
    match args {
        [all] if all.eq_ignore_ascii_case("all") => vec!["*".into()],
        [key, hosts]
            if key.eq_ignore_ascii_case("host") || key.eq_ignore_ascii_case("originalhost") =>
        {
            hosts.split(',').map(str::to_owned).collect()
        }
        _ => Vec::new(),
    }
}

fn included(arg: &str, ssh_dir: &Path) -> Vec<PathBuf> {
    let path = ssh_dir.join(files::expand(arg));
    let (Some(dir), Some(name)) = (path.parent(), path.file_name()) else {
        return Vec::new();
    };
    let name = name.to_string_lossy();
    if !name.contains(['*', '?']) {
        return vec![path.clone()];
    }
    let mut found: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| matches(&entry.file_name().to_string_lossy(), &name))
        .map(|entry| entry.path())
        .collect();
    found.sort();
    found
}

/// Whether `host` is in a list of patterns; a negated one that matches rules
/// it out.
pub(crate) fn matches_list<S: AsRef<str>>(host: &str, patterns: &[S]) -> bool {
    let mut found = false;
    for pattern in patterns.iter().map(AsRef::as_ref) {
        match pattern.strip_prefix('!') {
            Some(negated) if matches(host, negated) => return false,
            Some(_) => {}
            None => found |= matches(host, pattern),
        }
    }
    found
}

fn matches(text: &str, pattern: &str) -> bool {
    let text: Vec<char> = text.to_lowercase().chars().collect();
    let pattern: Vec<char> = pattern.to_lowercase().chars().collect();
    let (mut t, mut p) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while t < text.len() {
        match pattern.get(p) {
            Some('*') => {
                star = Some((p, t));
                p += 1;
            }
            Some(&c) if c == '?' || c == text[t] => {
                t += 1;
                p += 1;
            }
            _ => match star {
                Some((at, from)) => {
                    star = Some((at, from + 1));
                    p = at + 1;
                    t = from + 1;
                }
                None => return false,
            },
        }
    }
    pattern[p..].iter().all(|&c| c == '*')
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files::tests::TempDir;

    fn config(files: &[(&str, &str)]) -> SshConfig {
        let dir = TempDir::new();
        for (name, text) in files {
            dir.write(name, text);
        }
        SshConfig::load(&dir.path().join("config"), dir.path())
    }

    #[test]
    fn the_first_value_wins_and_patterns_add_up() {
        let config = config(&[(
            "config",
            "# de prueba\nHost bastion\n  HostName 203.0.113.9\n  User=deploy\n  Port 2222\n\
             Host *.corp !old.corp\n  ProxyJump bastion\n\
             Host *\n  User nobody\n  IdentityFile \"~/.ssh/my key\" # comun\n",
        )]);
        let bastion = config.options("bastion");
        assert_eq!(bastion.host_name.as_deref(), Some("203.0.113.9"));
        assert_eq!(bastion.user.as_deref(), Some("deploy"));
        assert_eq!(bastion.port, Some(2222));
        assert_eq!(bastion.identity_files, ["~/.ssh/my key"]);
        assert_eq!(
            config.options("db.corp").proxy_jump.as_deref(),
            Some("bastion")
        );
        assert_eq!(config.options("old.corp").proxy_jump, None);
        assert_eq!(config.options("old.corp").user.as_deref(), Some("nobody"));
    }

    #[test]
    fn hosts_with_a_name_are_offered_once() {
        let config = config(&[(
            "config",
            "Host b a\n HostName %h.example.com\nHost a\n Port 23\nHost *\n User x\n",
        )]);
        let hosts = config.hosts();
        let names: Vec<_> = hosts.iter().map(|host| host.alias.as_str()).collect();
        assert_eq!(names, ["b", "a"]);
        assert_eq!(hosts[1].host, "a.example.com");
        assert_eq!(hosts[1].port, Some(23));
        assert_eq!(hosts[1].user.as_deref(), Some("x"));
    }

    #[test]
    fn includes_are_read_where_they_are() {
        let config = config(&[
            (
                "config",
                "Include conf.d-*\nInclude config\nHost one\n User late\n",
            ),
            ("conf.d-1", "Host one\n User early\n"),
        ]);
        assert_eq!(config.options("one").user.as_deref(), Some("early"));
    }

    #[test]
    fn a_match_that_depends_on_something_else_is_ignored() {
        let config = config(&[(
            "config",
            "Match exec \"true\"\n User no\nMatch host db\n User yes\nMatch all\n Port 24\n",
        )]);
        assert_eq!(config.options("db").user.as_deref(), Some("yes"));
        assert_eq!(config.options("other").user, None);
        assert_eq!(config.options("other").port, Some(24));
        assert_eq!(config.options("db").proxy_command, None);
    }

    #[test]
    fn wildcards() {
        assert!(matches("db.example.com", "*.Example.com"));
        assert!(matches("db1", "db?"));
        assert!(!matches("db", "db?"));
        assert!(matches("aXbXc", "a*b*c"));
        assert!(!matches("abd", "a*c"));
    }
}
