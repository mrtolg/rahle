use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rahle_core::history;
use rahle_core::idle::IdleWatch;
use rahle_core::model::{
    History, Id, Ms, Phase, Remark, Session, Snapshot, Status, Task, TimerMode,
};
use rahle_core::remarks::{remarks, Facts};
use rahle_core::sessions;
use rahle_core::stats;
use rahle_core::store::{self, Loaded, Persisted};
use rahle_core::timer::{Timer, TimerEvent};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::idle;
use crate::window::Geometry;

pub struct Shared {
    pub core: Mutex<Core>,
    pub wake: Condvar,
    pub geometry: Mutex<Geometry>,
}

pub struct Core {
    pub dir: PathBuf,
    pub data: Persisted,
    pub timer: Timer,
    sessions: Vec<Session>,
    /// Finished tasks that have left the list.
    done: Vec<Task>,
    /// The task the timer was on when it was taken off the list.
    removed: Option<Task>,
    last_day: i64,
    /// When the mark for a crash was last written.
    last_alive: Ms,
    idle: IdleWatch,
    save_failure_reported: bool,
}

pub fn now_ms() -> Ms {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as Ms)
        .unwrap_or(0)
}

pub fn utc_offset_min() -> i32 {
    chrono::Local::now().offset().local_minus_utc() / 60
}

pub fn notify(app: &AppHandle, title: &str, body: &str) -> bool {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .is_ok()
}

/// A backup or antivirus program can hold the file for a moment, so a failed read is tried again.
fn load_state_patiently(dir: &Path) -> io::Result<Loaded> {
    for _ in 0..10 {
        if let Ok(loaded) = store::load_state(dir) {
            return Ok(loaded);
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    store::load_state(dir)
}

impl Core {
    pub fn load(app: &AppHandle, dir: PathBuf) -> io::Result<Self> {
        let loaded = load_state_patiently(&dir)?;
        if let Some(backup) = &loaded.recovered_from {
            let body = format!(
                "Görevler, sınavlar, notlar ve ayarlar sıfırdan başladı. Eski dosya burada duruyor: {}",
                backup.display()
            );
            notify(app, "Kayıtlı veriler okunamadı", &body);
        }
        let data = loaded.state;
        let (timer, cut_off) = Timer::restore(data.timer.clone(), store::take_alive(&dir));
        let mut core = Self {
            timer,
            data,
            sessions: store::load_sessions(&dir),
            done: store::load_done(&dir),
            removed: None,
            last_day: stats::local_day(now_ms(), utc_offset_min()),
            last_alive: 0,
            idle: IdleWatch::default(),
            save_failure_reported: false,
            dir,
        };
        if let Some(session) = cut_off {
            core.record(app, session);
        }
        Ok(core)
    }

    pub fn snapshot(&mut self, now: Ms) -> Snapshot {
        let offset = utc_offset_min();
        let today = stats::local_day(now, offset);
        self.archive_done(today, offset);
        self.timer.forget_missing(&self.data.tasks);
        Snapshot {
            settings: self.data.settings.clone(),
            timer: self.timer.state().clone(),
            tasks: self.data.tasks.clone(),
            deadlines: self.data.deadlines.clone(),
            notes: self.data.notes.clone(),
            today: stats::day_stats(&self.sessions, today, offset),
            week: stats::week_stats(&self.sessions, today, offset),
            pace: stats::pace(&self.data.deadlines, &self.sessions, now, offset),
            remarks: self.remarks(&self.sessions_until(now), now, offset),
            away: self.idle.pending().to_vec(),
            now_ms: now,
            utc_offset_min: offset,
        }
    }

    pub fn history(&mut self, weeks_back: u32, now: Ms) -> History {
        let offset = utc_offset_min();
        let today = stats::local_day(now, offset);
        self.archive_done(today, offset);
        let sessions = self.sessions_until(now);
        let done: Vec<Task> = self
            .done
            .iter()
            .chain(self.data.tasks.iter().filter(|t| t.done))
            .cloned()
            .collect();
        History {
            week: history::week_log(&sessions, &done, today, weeks_back, offset),
            remarks: self.remarks(&sessions, now, offset),
        }
    }

    fn remarks(&self, sessions: &[Session], now: Ms, offset_min: i32) -> Vec<Remark> {
        let settings = &self.data.settings;
        if !settings.remarks {
            return Vec::new();
        }
        let planned_min = match settings.timer_mode {
            TimerMode::Pomodoro => settings.focus_min,
            // Flow has no planned length; the classic one stands in for it.
            TimerMode::Flow => 25,
        };
        remarks(&Facts {
            sessions,
            deadlines: &self.data.deadlines,
            planned_ms: Ms::from(planned_min) * 60_000,
            now,
            offset_min,
        })
    }

    /// Finished sessions and the one in progress.
    fn sessions_until(&self, now: Ms) -> Vec<Session> {
        let running = self.timer.running_stretch(now).map(|s| self.named(s));
        self.sessions.iter().cloned().chain(running).collect()
    }

    fn named(&self, session: Session) -> Session {
        sessions::named(
            session,
            self.data
                .tasks
                .iter()
                .chain(&self.removed)
                .chain(&self.done),
        )
    }

    /// Moves tasks finished on an earlier day from the list to the history.
    fn archive_done(&mut self, today: i64, offset_min: i32) {
        for task in stats::rollover_tasks(&mut self.data.tasks, today, offset_min) {
            if self.done.contains(&task) {
                continue;
            }
            if let Err(e) = store::append_done(&self.dir, &task) {
                eprintln!("could not archive a finished task: {e}");
                // It stays in the list until the archive has it.
                self.data.tasks.push(task);
                continue;
            }
            self.done.push(task);
        }
    }

    fn record(&mut self, app: &AppHandle, session: Session) {
        let session = self.named(session);
        if let Err(e) = store::append_session(&self.dir, &session) {
            self.report_save_failure(app, &e);
        }
        self.sessions.push(session);
    }

    pub fn apply(&mut self, app: &AppHandle, events: Vec<TimerEvent>) {
        for event in events {
            match event {
                TimerEvent::SessionRecorded(session) => self.record(app, session),
                TimerEvent::PhaseEnded { finished, next } => {
                    let _ = app.emit("phase-ended", json!({ "finished": finished, "next": next }));
                    if self.data.settings.notify {
                        let (title, body) = if finished == Phase::Focus {
                            ("Odak bitti", "Mola zamanı.")
                        } else if self.focus_running() {
                            ("Mola bitti", "Seans başladı.")
                        } else {
                            ("Mola bitti", "Hazır olduğunda seansı başlat.")
                        };
                        notify(app, title, body);
                    }
                }
            }
        }
    }

    /// Persists the current state and tells the UI about it.
    pub fn commit(&mut self, app: &AppHandle, now: Ms) {
        let snapshot = self.snapshot(now);
        self.data.timer = snapshot.timer.clone();
        match store::save_state(&self.dir, &self.data) {
            Ok(()) => self.save_failure_reported = false,
            Err(e) => self.report_save_failure(app, &e),
        }
        let _ = app.emit("snapshot", snapshot);
    }

    pub fn remove_task(&mut self, id: Id) {
        let tasks = &mut self.data.tasks;
        if let Some(at) = tasks.iter().position(|t| t.id == id) {
            let task = tasks.remove(at);
            if self.timer.state().task_id == Some(id) {
                self.removed = Some(task);
            }
        }
    }

    pub fn toggle(&mut self, now: Ms) -> Vec<TimerEvent> {
        self.timer.toggle(now, &self.data.settings)
    }

    /// The user's word on every absence up to now: study all the same, or time
    /// that has to come out of the log.
    pub fn answer_idle(&mut self, app: &AppHandle, still_working: bool, now: Ms) {
        self.check_idle(now);
        let away = self.idle.settle(now);
        if still_working {
            return;
        }
        let events = self.timer.pause_without(&away, now);
        self.apply(app, events);
        for stretch in &away {
            if let Err(e) = store::append_away(&self.dir, stretch) {
                self.report_save_failure(app, &e);
            }
        }
        self.sessions = sessions::without(std::mem::take(&mut self.sessions), &away);
    }

    fn focus_running(&self) -> bool {
        let s = self.timer.state();
        s.status == Status::Running && s.phase == Phase::Focus
    }

    /// True when there is something new to ask about, or an open question goes away.
    fn check_idle(&mut self, now: Ms) -> bool {
        if !self.data.settings.idle_check {
            return !self.idle.settle(now).is_empty();
        }
        let Some(idle) = idle::idle_ms() else {
            return false;
        };
        let threshold = Ms::from(self.data.settings.idle_minutes) * 60_000;
        self.idle
            .check(idle as Ms, threshold, now, self.focus_running())
    }

    /// Leaves a mark on disk every minute of focus, so that a crash or a power cut
    /// costs no more than that.
    fn mark_alive(&mut self, now: Ms) {
        if !self.focus_running() || (now - self.last_alive).abs() < 60_000 {
            return;
        }
        self.last_alive = now;
        if let Err(e) = store::save_alive(&self.dir, now) {
            eprintln!("could not write the crash mark: {e}");
        }
    }

    fn day_changed(&mut self, now: Ms) -> bool {
        let day = stats::local_day(now, utc_offset_min());
        let changed = day != self.last_day;
        self.last_day = day;
        changed
    }

    fn next_wait(&self, now: Ms) -> Duration {
        let watching =
            self.data.settings.idle_check && (self.focus_running() || self.idle.in_progress());
        let poll = if watching { 15_000 } else { 60_000 };
        let until_deadline = self
            .timer
            .next_deadline()
            .map_or(poll, |at| (at - now).max(0) + 5);
        Duration::from_millis(until_deadline.min(poll) as u64)
    }

    fn report_save_failure(&mut self, app: &AppHandle, error: &io::Error) {
        eprintln!("could not write to {}: {error}", self.dir.display());
        if !self.save_failure_reported {
            self.save_failure_reported = true;
            notify(
                app,
                "Veriler kaydedilemedi",
                "Rahle veri klasörüne yazamıyor. Diskte yer olduğunu ve klasörün yazmaya açık olduğunu kontrol et. Düzelene kadar yaptığın değişiklikler kaydedilmiyor.",
            );
        }
    }
}

/// Runs `f` on the state, then saves, notifies the UI and wakes the scheduler.
pub fn mutate<R>(app: &AppHandle, f: impl FnOnce(&mut Core, Ms) -> R) -> R {
    let shared = app.state::<Arc<Shared>>();
    let mut core = shared.core.lock().unwrap();
    let now = now_ms();
    let result = f(&mut core, now);
    core.commit(app, now);
    drop(core);
    shared.wake.notify_all();
    result
}

/// One thread that sleeps until the running phase ends, with a slower
/// heartbeat for idle detection and the midnight rollover.
pub fn spawn_scheduler(app: AppHandle) {
    std::thread::spawn(move || {
        let shared = app.state::<Arc<Shared>>().inner().clone();
        let mut core = shared.core.lock().unwrap();
        loop {
            let now = now_ms();
            let Core { timer, data, .. } = &mut *core;
            let events = timer.tick(now, &data.settings);
            let mut dirty = !events.is_empty();
            core.apply(&app, events);
            dirty |= core.day_changed(now);
            dirty |= core.check_idle(now);
            core.mark_alive(now);
            if dirty {
                core.commit(&app, now);
            }
            let wait = core.next_wait(now);
            core = shared.wake.wait_timeout(core, wait).unwrap().0;
        }
    });
}
