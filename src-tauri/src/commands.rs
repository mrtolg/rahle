use std::sync::Arc;

use rahle_core::model::{
    Deadline, History, Id, Ms, Note, Settings, Snapshot, Task, Theme, WindowMode,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;

use crate::app::{mutate, notify, now_ms, Shared};

const MAX_TEXT: usize = 200;
const MAX_NOTES: usize = 100;

fn clean(text: &str) -> Option<String> {
    let text: String = text.trim().chars().take(MAX_TEXT).collect();
    (!text.is_empty()).then_some(text)
}

#[tauri::command]
pub fn get_snapshot(app: AppHandle) -> Snapshot {
    let shared = app.state::<Arc<Shared>>();
    let mut core = shared.core.lock().unwrap();
    core.snapshot(now_ms())
}

/// The study log of one week, `weeks_back` weeks before this one.
#[tauri::command]
pub fn get_history(app: AppHandle, weeks_back: u32) -> History {
    let shared = app.state::<Arc<Shared>>();
    let mut core = shared.core.lock().unwrap();
    core.history(weeks_back, now_ms())
}

#[tauri::command]
pub fn timer_start(app: AppHandle) {
    mutate(&app, |core, now| core.timer.start(now, &core.data.settings));
}

#[tauri::command]
pub fn timer_pause(app: AppHandle) {
    mutate(&app, |core, now| {
        let events = core.timer.pause(now);
        core.apply(&app, events);
    });
}

#[tauri::command]
pub fn timer_resume(app: AppHandle) {
    mutate(&app, |core, now| {
        let events = core.timer.resume(now);
        core.apply(&app, events);
    });
}

#[tauri::command]
pub fn timer_skip(app: AppHandle) {
    mutate(&app, |core, now| {
        let events = core.timer.skip(now, &core.data.settings);
        core.apply(&app, events);
    });
}

#[tauri::command]
pub fn timer_reset(app: AppHandle) {
    mutate(&app, |core, now| {
        let events = core.timer.reset(now);
        core.apply(&app, events);
    });
}

#[tauri::command]
pub fn idle_answer(app: AppHandle, still_working: bool) {
    if still_working {
        let shared = app.state::<Arc<Shared>>();
        shared.core.lock().unwrap().keep_idle_time();
        return;
    }
    mutate(&app, |core, now| {
        let events = core.pause_at_idle_start(now);
        core.apply(&app, events);
    });
}

#[tauri::command]
pub fn task_add(app: AppHandle, title: String, subject: Option<String>) {
    let Some(title) = clean(&title) else { return };
    mutate(&app, |core, _| {
        let id = core.data.fresh_id();
        core.data.tasks.push(Task {
            id,
            title,
            subject: subject.as_deref().and_then(clean),
            done: false,
            done_at_ms: None,
        });
    });
}

#[tauri::command]
pub fn task_toggle(app: AppHandle, id: Id) {
    mutate(&app, |core, now| {
        if let Some(task) = core.data.tasks.iter_mut().find(|t| t.id == id) {
            task.done = !task.done;
            task.done_at_ms = task.done.then_some(now);
        }
    });
}

#[tauri::command]
pub fn task_select(app: AppHandle, id: Option<Id>) {
    mutate(&app, |core, now| {
        let id = id.filter(|id| core.data.tasks.iter().any(|t| t.id == *id));
        let events = core.timer.select(id, now);
        core.apply(&app, events);
    });
}

#[tauri::command]
pub fn task_remove(app: AppHandle, id: Id) {
    mutate(&app, |core, _| core.data.tasks.retain(|t| t.id != id));
}

#[tauri::command]
pub fn task_move(app: AppHandle, id: Id, index: usize) {
    mutate(&app, |core, _| {
        let tasks = &mut core.data.tasks;
        if let Some(from) = tasks.iter().position(|t| t.id == id) {
            let task = tasks.remove(from);
            tasks.insert(index.min(tasks.len()), task);
        }
    });
}

#[tauri::command]
pub fn deadline_add(app: AppHandle, title: String, at_ms: Ms, target_hours: Option<f64>) {
    let Some(title) = clean(&title) else { return };
    let target_hours = target_hours.filter(|h| h.is_finite() && *h > 0.0 && *h <= 2000.0);
    mutate(&app, |core, now| {
        let id = core.data.fresh_id();
        core.data.deadlines.push(Deadline {
            id,
            title,
            at_ms,
            target_hours,
            created_at_ms: now,
        });
        core.data.deadlines.sort_by_key(|d| d.at_ms);
    });
}

#[tauri::command]
pub fn deadline_remove(app: AppHandle, id: Id) {
    mutate(&app, |core, _| core.data.deadlines.retain(|d| d.id != id));
}

#[tauri::command]
pub fn note_add(app: AppHandle, text: String) {
    let Some(text) = clean(&text) else { return };
    mutate(&app, |core, now| {
        let id = core.data.fresh_id();
        core.data.notes.push(Note {
            id,
            text,
            at_ms: now,
        });
        let excess = core.data.notes.len().saturating_sub(MAX_NOTES);
        core.data.notes.drain(..excess);
    });
}

#[tauri::command]
pub fn notes_clear(app: AppHandle) {
    mutate(&app, |core, _| core.data.notes.clear());
}

/// Shows a sample of the phase-end notification so the user can see that Windows lets it through.
#[tauri::command]
pub fn notify_test(app: AppHandle) -> bool {
    notify(
        &app,
        "Rahle",
        "Odak ya da mola bitince bildirim böyle görünecek.",
    )
}

#[tauri::command]
pub fn settings_update(app: AppHandle, settings: Settings) {
    let mut settings = settings.sanitized();

    let autostart_changed = mutate(&app, |core, _| {
        // The window mode only changes through `set_mode`, which also moves the window.
        settings.window_mode = core.data.settings.window_mode;
        let changed = core.data.settings.autostart != settings.autostart;
        core.data.settings = settings.clone();
        changed
    });

    apply_theme(&app, settings.theme);

    if autostart_changed {
        let launcher = app.autolaunch();
        let result = if settings.autostart {
            launcher.enable()
        } else {
            launcher.disable()
        };
        if let Err(e) = result {
            eprintln!("could not change autostart: {e}");
        }
    }
}

/// Matches the window frame and native menus to the chosen theme.
pub fn apply_theme(app: &AppHandle, theme: Theme) {
    app.set_theme(match theme {
        Theme::System => None,
        Theme::Light => Some(tauri::Theme::Light),
        Theme::Dark => Some(tauri::Theme::Dark),
    });
}

#[tauri::command]
pub fn set_mode(app: AppHandle, mode: WindowMode) {
    switch_mode(&app, mode);
}

#[tauri::command]
pub fn toggle_fullscreen(app: AppHandle) {
    let shared = app.state::<Arc<Shared>>();
    let mode = shared.core.lock().unwrap().data.settings.window_mode;
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    if mode == WindowMode::Board {
        let fullscreen = win.is_fullscreen().unwrap_or(false);
        if let Err(e) = win.set_fullscreen(!fullscreen) {
            eprintln!("could not toggle fullscreen: {e}");
        }
    }
}

pub fn switch_mode(app: &AppHandle, mode: WindowMode) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let shared = app.state::<Arc<Shared>>();
    let (current, dir) = {
        let core = shared.core.lock().unwrap();
        (core.data.settings.window_mode, core.dir.clone())
    };
    {
        let mut geometry = shared.geometry.lock().unwrap();
        if current != mode {
            geometry.capture(&win, current);
        }
        if let Err(e) = geometry.apply(&win, mode) {
            eprintln!("could not switch window mode: {e}");
        }
        geometry.save(&dir);
    }
    mutate(app, |core, _| core.data.settings.window_mode = mode);
}

pub fn save_geometry(app: &AppHandle) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let shared = app.state::<Arc<Shared>>();
    let (mode, dir) = {
        let core = shared.core.lock().unwrap();
        (core.data.settings.window_mode, core.dir.clone())
    };
    let mut geometry = shared.geometry.lock().unwrap();
    geometry.capture(&win, mode);
    geometry.save(&dir);
}
