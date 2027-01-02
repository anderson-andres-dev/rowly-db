//! Where SSH keeps its files.

use std::path::PathBuf;

pub(crate) fn ssh_dir() -> Option<PathBuf> {
    std::env::home_dir().map(|home| home.join(".ssh"))
}

/// `~` and `%d`, the home directory.
pub(crate) fn expand(path: &str) -> PathBuf {
    let Some(home) = std::env::home_dir() else {
        return path.into();
    };
    if path == "~" {
        return home;
    }
    if let Some(rest) = path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
        return home.join(rest);
    }
    path.replace("%d", &home.to_string_lossy()).into()
}

#[cfg(test)]
pub(crate) mod tests {
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU32, Ordering};

    /// A directory of its own, gone at the end.
    pub(crate) struct TempDir(PathBuf);

    impl TempDir {
        pub(crate) fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let path = std::env::temp_dir().join(format!(
                "rowly-ssh-test-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        pub(crate) fn path(&self) -> &Path {
            &self.0
        }

        pub(crate) fn write(&self, name: &str, text: &str) -> PathBuf {
            let path = self.0.join(name);
            std::fs::write(&path, text).unwrap();
            path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn the_home_directory_is_expanded() {
        let home = std::env::home_dir().unwrap();
        assert_eq!(super::expand("~/.ssh/id"), home.join(".ssh/id"));
        assert_eq!(super::expand("%d/id"), home.join("id"));
        assert_eq!(super::expand("/etc/key"), PathBuf::from("/etc/key"));
    }
}
