#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
mod commands;
mod idle;
mod tray;
mod wake;
mod window;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use rahle_core::store;
use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use app::{mutate, notify, spawn_scheduler, Core, Shared};
use window::Geometry;

fn data_dir(app: &AppHandle) -> tauri::Result<PathBuf> {
    // The end-to-end tests point this at a scratch folder so they never touch real data.
    let dir = match std::env::var_os("RAHLE_DATA_DIR") {
        Some(dir) => dir.into(),
        None => app.path().app_data_dir()?,
    };
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Returns only in the first copy of Rahle on this data folder. Any other hands
/// over to it and exits.
fn be_the_only_copy(app: &AppHandle, dir: &Path) {
    match store::claim(dir) {
        // The claim goes with the process.
        Ok(Some(claim)) => std::mem::forget(claim),
        Ok(None) => {
            wake::signal(dir);
            std::process::exit(0);
        }
        Err(e) => eprintln!("could not claim the data folder: {e}"),
    }
    let app = app.clone();
    wake::listen(dir, move || tray::show_window(&app));
}

/// Leaves without touching the files: a start with an empty state would overwrite them.
fn give_up(app: &AppHandle, error: &std::io::Error) -> ! {
    eprintln!("could not read the saved state: {error}");
    notify(
        app,
        "Rahle açılamadı",
        "Kayıtlı veriler okunamadı. Başka bir program dosyayı kullanıyor olabilir; biraz sonra yeniden dene.",
    );
    // Another thread hands the notification to the system.
    std::thread::sleep(Duration::from_secs(3));
    std::process::exit(1);
}

fn main() {
    let toggle_key = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyP);
    let note_key = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyN);

    let shortcuts = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(move |app, shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            if shortcut == &toggle_key {
                tray::toggle_timer(app);
            } else if shortcut == &note_key {
                tray::show_window(app);
                let _ = app.emit("note-prompt", ());
            }
        })
        .build();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(shortcuts)
        .invoke_handler(tauri::generate_handler![
            commands::get_snapshot,
            commands::get_history,
            commands::timer_start,
            commands::timer_pause,
            commands::timer_resume,
            commands::timer_skip,
            commands::timer_reset,
            commands::idle_answer,
            commands::task_add,
            commands::task_toggle,
            commands::task_select,
            commands::task_remove,
            commands::task_restore,
            commands::task_move,
            commands::deadline_add,
            commands::deadline_remove,
            commands::deadline_restore,
            commands::note_add,
            commands::notes_clear,
            commands::settings_update,
            commands::notify_test,
            commands::set_mode,
            commands::toggle_fullscreen,
        ])
        .setup(move |app| {
            let dir = data_dir(app.handle())?;
            let core =
                Core::load(app.handle(), dir.clone()).unwrap_or_else(|e| give_up(app.handle(), &e));
            let mode = core.data.settings.window_mode;
            let mut geometry = Geometry::load(&dir);
            commands::apply_theme(app.handle(), core.data.settings.theme);

            if let Some(win) = app.get_webview_window("main") {
                if let Err(e) = geometry.apply(&win, mode) {
                    eprintln!("could not place the window: {e}");
                }
                win.show()?;
            }

            app.manage(Arc::new(Shared {
                core: Mutex::new(core),
                wake: Condvar::new(),
                geometry: Mutex::new(geometry),
            }));

            // Another program may already own a shortcut; the app works without it.
            for key in [toggle_key, note_key] {
                if let Err(e) = app.global_shortcut().register(key) {
                    eprintln!("could not register a global shortcut: {e}");
                }
            }

            tray::build(app)?;
            spawn_scheduler(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { .. } = event {
                commands::save_geometry(window.app_handle());
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to start Rahle");

    // Tauri creates the window before it calls `setup`, too late for a copy that has to leave.
    let dir = data_dir(app.handle()).expect("no data folder");
    be_the_only_copy(app.handle(), &dir);

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            // Shutting the computer down or quitting from a menu closes no window first.
            commands::save_geometry(app);
            // Stop the clock so time while the app is closed isn't counted.
            mutate(app, |core, now| {
                let events = core.timer.pause(now);
                core.apply(app, events);
            });
        }
    });
}
