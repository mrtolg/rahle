use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rahle_core::model::{Ms, Phase, Session, Snapshot, Status, TimerState};
use rahle_core::stats;
use rahle_core::store::{self, Persisted};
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
    last_day: i64,
    idle_prompted: bool,
    idle_since_ms: Ms,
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

impl Core {
    pub fn load(dir: PathBuf) -> Self {
        let loaded = store::load_state(&dir);
        if let Some(backup) = &loaded.recovered_from {
            eprintln!("state.json was unreadable; kept a copy at {}", backup.display());
        }
        let mut data = loaded.state;

        // A Running state on disk means the app did not exit cleanly, so the
        // time since then can't be trusted as study time.
        if data.timer.status == Status::Running {
            data.timer = TimerState {
                cycle: data.timer.cycle,
                ..TimerState::default()
            };
        }

        let sessions = store::load_sessions(&dir);
        let timer = Timer::new(data.timer.clone());
        Self {
            dir,
            data,
            timer,
            sessions,
            last_day: stats::local_day(now_ms(), utc_offset_min()),
            idle_prompted: false,
            idle_since_ms: 0,
            save_failure_reported: false,
        }
    }

    pub fn snapshot(&mut self, now: Ms) -> Snapshot {
        let offset = utc_offset_min();
        let today = stats::local_day(now, offset);
        stats::rollover_tasks(&mut self.data.tasks, today, offset);
        Snapshot {
            settings: self.data.settings.clone(),
            timer: self.timer.state().clone(),
            tasks: self.data.tasks.clone(),
            deadlines: self.data.deadlines.clone(),
            notes: self.data.notes.clone(),
            today: stats::day_stats(&self.sessions, today, offset),
            week: stats::week_stats(&self.sessions, today, offset),
            pace: stats::pace(&self.data.deadlines, &self.sessions, now, offset),
            best_hours: if self.data.settings.best_hours {
                stats::best_hours(&self.sessions, now, offset)
            } else {
                None
            },
            now_ms: now,
            utc_offset_min: offset,
        }
    }

    pub fn apply(&mut self, app: &AppHandle, events: Vec<TimerEvent>) {
        for event in events {
            match event {
                TimerEvent::SessionRecorded(mut session) => {
                    session.subject = session.task_id.and_then(|id| {
                        self.data
                            .tasks
                            .iter()
                            .find(|t| t.id == id)
                            .and_then(|t| t.subject.clone())
                    });
                    if let Err(e) = store::append_session(&self.dir, &session) {
                        self.report_save_failure(app, &e);
                    }
                    self.sessions.push(session);
                }
                TimerEvent::PhaseEnded { finished, next } => {
                    let _ = app.emit("phase-ended", json!({ "finished": finished, "next": next }));
                    if self.data.settings.notify {
                        let (title, body) = if finished == Phase::Focus {
                            ("Odak bitti", "Mola zamanı.")
                        } else {
                            ("Mola bitti", "Hazır olduğunda seansı başlat.")
                        };
                        let _ = app.notification().builder().title(title).body(body).show();
                    }
                }
            }
        }
    }

    /// Persists the current state and tells the UI about it.
    pub fn commit(&mut self, app: &AppHandle, now: Ms) {
        self.data.timer = self.timer.state().clone();
        let snapshot = self.snapshot(now);
        if let Err(e) = store::save_state(&self.dir, &self.data) {
            self.report_save_failure(app, &e);
        }
        let _ = app.emit("snapshot", snapshot);
    }

    pub fn toggle(&mut self, now: Ms) -> Vec<TimerEvent> {
        match self.timer.state().status {
            Status::Idle => {
                let task = self.timer.state().task_id;
                self.timer.start(now, &self.data.settings, task)
            }
            Status::Running => self.timer.pause(now),
            Status::Paused => self.timer.resume(now),
        }
    }

    /// Pauses at the moment input stopped, so idle time isn't logged as study.
    pub fn pause_at_idle_start(&mut self, now: Ms) -> Vec<TimerEvent> {
        let state = self.timer.state();
        let at = match state.segment_started_at_ms {
            Some(start) if self.idle_prompted => self.idle_since_ms.clamp(start, now),
            _ => now,
        };
        self.timer.pause(at)
    }

    fn focus_running(&self) -> bool {
        let s = self.timer.state();
        s.status == Status::Running && s.phase == Phase::Focus
    }

    fn check_idle(&mut self, app: &AppHandle, now: Ms) {
        if !(self.data.settings.idle_check && self.focus_running()) {
            self.idle_prompted = false;
            return;
        }
        let Some(idle) = idle::idle_ms() else { return };
        let threshold = u64::from(self.data.settings.idle_minutes.max(1)) * 60_000;
        if idle < threshold {
            self.idle_prompted = false;
        } else if !self.idle_prompted {
            self.idle_prompted = true;
            self.idle_since_ms = now - idle as Ms;
            let _ = app.emit("idle-prompt", json!({ "idle_ms": idle }));
        }
    }

    fn day_changed(&mut self, now: Ms) -> bool {
        let day = stats::local_day(now, utc_offset_min());
        let changed = day != self.last_day;
        self.last_day = day;
        changed
    }

    fn next_wait(&self, now: Ms) -> Duration {
        let poll = if self.data.settings.idle_check && self.focus_running() {
            15_000
        } else {
            60_000
        };
        let until_deadline = self
            .timer
            .next_deadline()
            .map_or(poll, |at| (at - now).max(0) + 5);
        Duration::from_millis(until_deadline.min(poll) as u64)
    }

    fn report_save_failure(&mut self, app: &AppHandle, error: &std::io::Error) {
        eprintln!("could not write to {}: {error}", self.dir.display());
        if !self.save_failure_reported {
            self.save_failure_reported = true;
            let _ = app
                .notification()
                .builder()
                .title("Veriler kaydedilemedi")
                .body("Rahle veri klasörüne yazamıyor; bu oturumdaki değişiklikler kaybolabilir.")
                .show();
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
            core.check_idle(&app, now);
            if dirty {
                core.commit(&app, now);
            }
            let wait = core.next_wait(now);
            core = shared.wake.wait_timeout(core, wait).unwrap().0;
        }
    });
}
