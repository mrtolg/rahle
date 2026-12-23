use rahle_core::model::WindowMode;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{App, AppHandle, Manager};

use crate::app::mutate;
use crate::commands::{save_geometry, switch_mode};

pub fn build(app: &App) -> tauri::Result<()> {
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, "toggle", "Başlat / Duraklat", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "show", "Pencereyi Göster", true, None::<&str>)?,
            &MenuItem::with_id(app, "board", "Büyük Pencere", true, None::<&str>)?,
            &MenuItem::with_id(app, "mini", "Mini Pencere", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "quit", "Rahle'den Çık", true, None::<&str>)?,
        ],
    )?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Rahle")
        .menu(&menu);
    #[cfg(target_os = "macos")]
    {
        // The menu bar tints a one-colour shape itself, for light and dark bars alike.
        let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template.png"))?;
        tray = tray.icon(icon).icon_as_template(true);
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| match event.id.as_ref() {
        "toggle" => toggle_timer(app),
        "show" => show_window(app),
        "board" => switch_mode(app, WindowMode::Board),
        "mini" => switch_mode(app, WindowMode::Mini),
        "quit" => {
            save_geometry(app);
            app.exit(0);
        }
        _ => {}
    })
    .build(app)?;
    Ok(())
}

pub fn toggle_timer(app: &AppHandle) {
    mutate(app, |core, now| {
        let events = core.toggle(now);
        core.apply(app, events);
    });
}

pub fn show_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}
