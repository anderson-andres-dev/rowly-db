//! El color con el que la ventana aparece antes de que la interfaz se pinte.
//!
//! WebKit muestra un fondo blanco hasta la primera pintura (unos 200 ms): con
//! un tema oscuro es un destello en cada arranque. La interfaz dice su color al
//! aplicar el tema y el arranque siguiente ya sale con él.

use tauri::Manager;
use tauri::window::Color;

const FILE: &str = "window-background";

fn parse(text: &str) -> Option<Color> {
    let digits = text
        .trim()
        .strip_prefix('#')
        .filter(|hex| hex.len() == 6 && hex.bytes().all(|byte| byte.is_ascii_hexdigit()))?;
    let value = u32::from_str_radix(digits, 16).ok()?;
    let [_, red, green, blue] = value.to_be_bytes();
    Some(Color(red, green, blue, 255))
}

/// Antes de que las ventanas se muestren. Sin nada guardado (la primera vez)
/// queda el fondo de siempre.
pub(crate) fn apply(app: &tauri::App) {
    let color = app
        .path()
        .app_data_dir()
        .ok()
        .and_then(|dir| std::fs::read_to_string(dir.join(FILE)).ok())
        .and_then(|text| parse(&text));
    if color.is_none() {
        return;
    }
    for window in app.webview_windows().values() {
        let _ = window.set_background_color(color);
    }
}

/// `color`: `#RRGGBB`. Si no se puede guardar, el próximo arranque sale con el
/// anterior.
#[tauri::command]
pub(crate) async fn remember_window_background(app: tauri::AppHandle, color: String) {
    if parse(&color).is_none() {
        return;
    }
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = tokio::fs::create_dir_all(&dir).await;
        let _ = tokio::fs::write(dir.join(FILE), color).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_six_digit_color_is_accepted() {
        assert_eq!(parse("#1A2222\n"), Some(Color(0x1A, 0x22, 0x22, 255)));
        for text in ["", "1A2222", "#fff", "#1A22zz", "#+A2222", "rgba(0,0,0,1)"] {
            assert_eq!(parse(text), None, "{text}");
        }
    }
}
