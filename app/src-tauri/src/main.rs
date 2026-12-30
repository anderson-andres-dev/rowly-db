// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Abierta por el CLI del agente para informar su uso: sin ventana.
    if app_lib::agent_usage_forwarded() {
        return;
    }

    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    give_memory_back();

    // WebKitGTK's DMA-BUF renderer segfaults on exit while tearing down its
    // GBM device (Mesa + Intel). Fall back to the older renderer unless the
    // user chose otherwise. Must run before any thread or WebKit starts.
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        // SAFETY: still single-threaded here; nothing else reads the env yet.
        unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") };
    }

    app_lib::run()
}

/// A page of results is thousands of short strings, allocated on whichever
/// worker thread read it. With glibc's defaults each thread keeps its own
/// arena and the memory stays there once freed; with two arenas and these
/// thresholds it goes back to the system. Before any thread starts.
#[cfg(all(target_os = "linux", target_env = "gnu"))]
fn give_memory_back() {
    // SAFETY: only sets the allocator's parameters; a value it refuses leaves
    // its default.
    unsafe {
        libc::mallopt(libc::M_ARENA_MAX, 2);
        libc::mallopt(libc::M_TRIM_THRESHOLD, 1024 * 1024);
        libc::mallopt(libc::M_MMAP_THRESHOLD, 256 * 1024);
    }
}
