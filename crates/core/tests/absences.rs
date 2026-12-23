//! The timer, the idle watch and the log together, driven in the order the
//! shell's scheduler does it: every 15 seconds a tick, then the idle check.

use rahle_core::idle::IdleWatch;
use rahle_core::log::StudyLog;
use rahle_core::model::{Ms, Phase, Settings, Status, TimerMode};
use rahle_core::store::{self, Persisted};
use rahle_core::timer::{Timer, TimerEvent};
use tempfile::TempDir;

const M: Ms = 60_000;
const POLL: Ms = 15_000;

struct Desk {
    cfg: Settings,
    dir: TempDir,
    timer: Timer,
    watch: IdleWatch,
    log: StudyLog,
    /// Stretches without input, in minutes.
    absences: &'static [(Ms, Ms)],
    now: Ms,
}

fn open_log(dir: &TempDir) -> StudyLog {
    let sessions = store::load_sessions(dir.path()).unwrap();
    let away = store::load_away(dir.path()).unwrap();
    StudyLog::new(dir.path().to_path_buf(), sessions, away)
}

impl Desk {
    fn new(cfg: Settings, absences: &'static [(Ms, Ms)]) -> Self {
        let mut timer = Timer::default();
        timer.start(0, &cfg);
        let dir = tempfile::tempdir().unwrap();
        Self {
            cfg,
            timer,
            watch: IdleWatch::default(),
            log: open_log(&dir),
            dir,
            absences,
            now: 0,
        }
    }

    fn record(&mut self, events: Vec<TimerEvent>) {
        for event in events {
            if let TimerEvent::SessionRecorded(session) = event {
                self.log.add(session);
            }
        }
    }

    fn focusing(&self) -> bool {
        let s = self.timer.state();
        s.status == Status::Running && s.phase == Phase::Focus
    }

    /// True when there is something new to ask.
    fn poll(&mut self) -> bool {
        let events = self.timer.tick(self.now, &self.cfg);
        self.record(events);
        let idle = self
            .absences
            .iter()
            .find(|(from, to)| (from * M..to * M).contains(&self.now))
            .map_or(0, |(from, _)| self.now - from * M);
        let asked = self.watch.pending().len();
        self.watch.check(idle, 10 * M, self.now, self.focusing());
        self.watch.pending().len() > asked
    }

    /// Runs up to `minute` and returns the minutes at which there was something to ask.
    fn run_to(&mut self, minute: Ms) -> Vec<Ms> {
        let mut asked = Vec::new();
        while self.now < minute * M {
            self.now += POLL;
            if self.poll() {
                asked.push(self.now / M);
            }
        }
        asked
    }

    fn pause(&mut self) {
        let events = self.timer.pause(self.now);
        self.record(events);
    }

    fn was_not_working(&mut self) {
        let away = self.watch.answer();
        if self.focusing() {
            self.pause();
        }
        self.timer.give_back(self.log.sessions(), &away);
        self.log.take_out(&away);
    }

    /// Closes the app in an orderly way and opens it again at `minute`.
    fn restart_at(&mut self, minute: Ms) {
        self.poll();
        self.watch.stop(self.now);
        self.pause();
        self.log.write().unwrap();
        let state = Persisted {
            timer: self.timer.state().clone(),
            idle: self.watch.clone(),
            ..Persisted::default()
        };
        store::save_state(self.dir.path(), &state).unwrap();

        self.now = minute * M;
        let state = store::load_state(self.dir.path()).unwrap().state;
        self.timer = Timer::restore(state.timer, None).0;
        self.watch = state.idle;
        self.log = open_log(&self.dir);
    }

    fn logged(&self) -> Vec<(Ms, Ms)> {
        self.log
            .sessions()
            .iter()
            .map(|s| (s.start_ms / M, s.end_ms / M))
            .collect()
    }

    /// Minutes worked in the open phase, and minutes left of it.
    fn clock(&self) -> (Ms, Option<Ms>) {
        let s = self.timer.state();
        (s.elapsed_ms / M, s.remaining_ms.map(|left| left / M))
    }
}

fn flow() -> Settings {
    Settings {
        timer_mode: TimerMode::Flow,
        ..Settings::default()
    }
}

#[test]
fn work_between_two_absences_stays_in_the_log() {
    let mut desk = Desk::new(flow(), &[(18, 31), (120, 180)]);
    assert_eq!(desk.run_to(181), [31, 180]);
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 18), (31, 120), (180, 181)]);
    assert_eq!(desk.timer.state().status, Status::Paused);
    assert_eq!(desk.clock(), (18 + 89 + 1, None));
}

#[test]
fn an_answer_leaves_a_newer_absence_to_be_asked_about() {
    let mut desk = Desk::new(flow(), &[(18, 31), (120, 180)]);
    desk.run_to(179);
    desk.now = 180 * M;
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 18), (31, 180)]);
    assert_eq!(desk.clock(), (18 + 149, None));
    assert!(desk.poll());
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 18), (31, 120)]);
    assert_eq!(desk.clock(), (18 + 89, None));
}

#[test]
fn an_absence_that_outlasts_the_phase_is_asked_about() {
    let mut desk = Desk::new(Settings::default(), &[(8, 40)]);
    assert_eq!(desk.run_to(41), [40]);
    assert_eq!(desk.logged(), [(0, 25)]);
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 8)]);
    assert_eq!(desk.timer.state().status, Status::Idle);
}

fn auto() -> Settings {
    Settings {
        auto_advance: true,
        ..Settings::default()
    }
}

#[test]
fn phases_that_ran_on_by_themselves_are_taken_out_together() {
    let mut desk = Desk::new(auto(), &[(5, 245)]);
    assert_eq!(desk.run_to(246), [245]);
    assert_eq!(desk.logged().len(), 8);
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 5)]);
}

#[test]
fn a_phase_gets_back_only_what_an_older_absence_took_from_it() {
    // Focus to 25, a break to 30, and focus again.
    let mut desk = Desk::new(auto(), &[(12, 40)]);
    assert_eq!(desk.run_to(42), [40]);
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 12), (40, 42)]);
    assert_eq!(desk.clock(), (2, Some(23)));
}

#[test]
fn pausing_before_the_question_appears_does_not_get_around_it() {
    let mut desk = Desk::new(Settings::default(), &[(5, 20)]);
    assert!(desk.run_to(19).is_empty());
    desk.now = 20 * M;
    desk.pause();
    assert_eq!(desk.clock(), (20, Some(5)));
    assert!(desk.poll());
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 5)]);
    assert_eq!(desk.clock(), (5, Some(20)));
}

#[test]
fn time_away_comes_back_after_a_pause_and_a_new_start() {
    let mut desk = Desk::new(Settings::default(), &[(5, 17)]);
    assert_eq!(desk.run_to(18), [17]);
    desk.pause();
    desk.run_to(30);
    desk.timer.resume(desk.now);
    desk.run_to(32);
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 5), (17, 18), (30, 32)]);
    assert_eq!(desk.timer.state().status, Status::Paused);
    assert_eq!(desk.clock(), (8, Some(17)));
}

#[test]
fn time_away_comes_back_when_another_task_was_picked_since() {
    let mut desk = Desk::new(Settings::default(), &[(5, 20)]);
    assert_eq!(desk.run_to(21), [20]);
    let events = desk.timer.select(Some(2), desk.now);
    desk.record(events);
    desk.run_to(22);
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 5), (20, 21), (21, 22)]);
    assert_eq!(desk.clock(), (7, Some(18)));
}

#[test]
fn a_flow_break_is_not_earned_by_being_away() {
    let mut desk = Desk::new(flow(), &[(50, 170)]);
    assert_eq!(desk.run_to(170), [170]);
    desk.pause();
    desk.was_not_working();
    assert_eq!(desk.clock(), (50, None));
    desk.timer.skip(desk.now, &desk.cfg);
    assert_eq!(desk.timer.state().ends_at_ms, Some(180 * M));
}

#[test]
fn time_away_comes_back_after_a_restart() {
    let mut desk = Desk::new(Settings::default(), &[(8, 20)]);
    desk.run_to(19);
    desk.restart_at(600);
    assert_eq!(desk.logged(), [(0, 19)]);
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 8)]);
    assert_eq!(desk.clock(), (8, Some(17)));
}

#[test]
fn an_absence_does_not_stop_a_running_break() {
    let mut desk = Desk::new(Settings::default(), &[(5, 18)]);
    desk.run_to(19);
    let events = desk.timer.skip(desk.now, &desk.cfg);
    desk.record(events);
    let before = desk.timer.state().clone();
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 5), (18, 19)]);
    assert_eq!(desk.timer.state(), &before);
}

#[test]
fn a_night_with_the_lid_closed_is_asked_about() {
    let mut desk = Desk::new(flow(), &[]);
    desk.run_to(30);
    // Nothing polls while the computer sleeps, and the key that wakes it ends the idle time.
    desk.now = 510 * M;
    assert!(desk.poll());
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 30)]);
}
