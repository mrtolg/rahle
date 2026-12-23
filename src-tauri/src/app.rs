use std::io;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rahle_core::history;
use rahle_core::log::StudyLog;
use rahle_core::model::{
    History, Id, Ms, Phase, Remark, Session, Snapshot, Status, Task, TimerMode,
};
use rahle_core::remarks::{remarks, Facts};
use rahle_core::sessions;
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
    log: StudyLog,
    /// Finished tasks that have left the list.
    done: Vec<Task>,
    last_day: i64,
    /// When the mark for a crash was last written.
    last_alive: Ms,
    /// The last save left something out, and the user has been told.
    save_failed: bool,
    /// The state on disk misses a gap in the study since then: a pause, an absence
    /// or the time the app was closed.
    gap_unsaved: bool,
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

/// A backup or antivirus program can hold a file for a moment, so what fails is tried again.
fn patiently<T>(mut access: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    for _ in 0..10 {
        if let Ok(value) = access() {
            return Ok(value);
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    access()
}

impl Core {
    pub fn load(app: &AppHandle, dir: PathBuf) -> io::Result<Self> {
        let sessions = patiently(|| store::load_sessions(&dir))?;
        let away = patiently(|| store::load_away(&dir))?;
        let done = patiently(|| store::load_done(&dir))?;
        let loaded = patiently(|| store::load_state(&dir))?;
        if let Some(backup) = &loaded.recovered_from {
            let body = format!(
                "Görevler, sınavlar, notlar ve ayarlar sıfırdan başladı. Eski dosya burada duruyor: {}",
                backup.display()
            );
            notify(app, "Kayıtlı veriler okunamadı", &body);
        }
        let mut data = loaded.state;
        // Taking the mark deletes it, so it comes last.
        let alive = patiently(|| store::take_alive(&dir))?;
        let (timer, cut_off) = Timer::restore(data.timer.clone(), alive);
        if let Some(at) = alive {
            data.idle.stop(at);
        }
        let now = now_ms();
        let mut core = Self {
            timer,
            data,
            log: StudyLog::new(dir.clone(), sessions, away),
            done,
            last_day: stats::local_day(now, utc_offset_min()),
            last_alive: 0,
            save_failed: false,
            gap_unsaved: true,
            dir,
        };
        if let Some(stretch) = cut_off {
            let stretch = core.named(stretch);
            core.log.recover(stretch);
        }
        if alive.is_some() {
            // The mark is gone now, so what it told has to be saved.
            core.commit(app, now);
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
            today: stats::day_stats(self.log.sessions(), today, offset),
            week: stats::week_stats(self.log.sessions(), today, offset),
            pace: stats::pace(&self.data.deadlines, self.log.sessions(), now, offset),
            remarks: self.remarks(&self.sessions_until(now), now, offset),
            away: self.data.idle.pending().to_vec(),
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
        self.log.sessions().iter().cloned().chain(running).collect()
    }

    fn named(&self, session: Session) -> Session {
        sessions::named(
            session,
            self.data
                .tasks
                .iter()
                .chain(&self.data.removed)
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

    pub fn apply(&mut self, app: &AppHandle, events: Vec<TimerEvent>) {
        for event in events {
            match event {
                TimerEvent::SessionRecorded(session) => {
                    let session = self.named(session);
                    self.log.add(session);
                }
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
        match self.save() {
            Ok(()) => self.save_failed = false,
            Err(e) => self.report_save_failure(app, &e),
        }
        let _ = app.emit("snapshot", snapshot);
    }

    fn save(&mut self) -> io::Result<()> {
        // Both are tried, also when the first one fails.
        let logged = self.log.write();
        let saved = store::save_state(&self.dir, &self.data);
        let gap = !self.focus_running() || self.data.idle.in_progress();
        self.gap_unsaved = saved.is_err() && (self.gap_unsaved || gap);
        logged.and(saved)
    }

    pub fn remove_task(&mut self, id: Id) {
        self.data.remove_task(id, self.timer.state().task_id);
    }

    pub fn toggle(&mut self, now: Ms) -> Vec<TimerEvent> {
        self.timer.toggle(now, &self.data.settings)
    }

    /// The user's word on the absences asked about: study all the same, or time
    /// that has to come out of the log.
    pub fn answer_idle(&mut self, app: &AppHandle, still_working: bool, now: Ms) {
        let away = self.data.idle.answer();
        if still_working {
            return;
        }
        if self.focus_running() {
            let events = self.timer.pause(now);
            self.apply(app, events);
        }
        self.timer.give_back(self.log.sessions(), &away);
        self.log.take_out(&away);
    }

    fn focus_running(&self) -> bool {
        let s = self.timer.state();
        s.status == Status::Running && s.phase == Phase::Focus
    }

    /// For when the app closes. The clock stops, so that the time until the next
    /// start isn't counted. An absence still in progress is asked about then.
    pub fn close(&mut self, app: &AppHandle, now: Ms) {
        self.check_idle(now);
        self.data.idle.stop(now);
        let events = self.timer.pause(now);
        self.apply(app, events);
        self.commit(app, now);
        if self.save_failed {
            // The scheduler won't get another turn to make up for it.
            let _ = patiently(|| self.save());
        }
    }

    /// True when there is something new to save.
    fn check_idle(&mut self, now: Ms) -> bool {
        if !self.data.settings.idle_check {
            return self.data.idle.forget();
        }
        let Some(idle) = idle::idle_ms() else {
            return false;
        };
        let threshold = Ms::from(self.data.settings.idle_minutes) * 60_000;
        let focusing = self.focus_running();
        self.data.idle.check(idle as Ms, threshold, now, focusing)
    }

    /// Whether anything goes on that a crash would cut off.
    fn under_way(&self) -> bool {
        self.focus_running() || self.data.idle.in_progress()
    }

    /// Leaves a mark on disk every minute of focus or of an absence, so that a
    /// crash or a power cut costs no more than that. After a gap that isn't saved
    /// it stays where it is, or the gap would come back as study.
    fn mark_alive(&mut self, now: Ms) {
        if self.gap_unsaved || !self.under_way() || (now - self.last_alive).abs() < 60_000 {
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
        let watching = self.data.settings.idle_check && self.under_way();
        let poll = if watching { 15_000 } else { 60_000 };
        let until_deadline = self
            .timer
            .next_deadline()
            .map_or(poll, |at| (at - now).max(0) + 5);
        Duration::from_millis(until_deadline.min(poll) as u64)
    }

    fn report_save_failure(&mut self, app: &AppHandle, error: &io::Error) {
        eprintln!("could not write to {}: {error}", self.dir.display());
        if !self.save_failed {
            self.save_failed = true;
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
            let before = timer.state().clone();
            let events = timer.tick(now, &data.settings);
            let mut dirty = *timer.state() != before;
            core.apply(&app, events);
            dirty |= core.day_changed(now);
            dirty |= core.check_idle(now);
            dirty |= core.save_failed;
            if dirty {
                core.commit(&app, now);
            }
            // Only after the save: a crash must not find the mark without the
            // absence that ends there.
            core.mark_alive(now);
            let wait = core.next_wait(now);
            core = shared.wake.wait_timeout(core, wait).unwrap().0;
        }
    });
}
