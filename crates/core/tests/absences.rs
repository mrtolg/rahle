//! The timer, the idle watch and the log together, driven in the order the
//! shell's scheduler does it: every 15 seconds a tick, then the idle check.

use rahle_core::idle::IdleWatch;
use rahle_core::model::{Ms, Phase, Session, Settings, Status, TimerMode};
use rahle_core::sessions::without;
use rahle_core::timer::{Timer, TimerEvent};

const M: Ms = 60_000;
const POLL: Ms = 15_000;

struct Desk {
    cfg: Settings,
    timer: Timer,
    watch: IdleWatch,
    log: Vec<Session>,
    /// Minutes without input.
    absences: &'static [(Ms, Ms)],
    now: Ms,
}

impl Desk {
    fn new(cfg: Settings, absences: &'static [(Ms, Ms)]) -> Self {
        let mut timer = Timer::default();
        timer.start(0, &cfg);
        Self {
            cfg,
            timer,
            watch: IdleWatch::default(),
            log: Vec::new(),
            absences,
            now: 0,
        }
    }

    fn record(&mut self, events: Vec<TimerEvent>) {
        self.log.extend(events.into_iter().filter_map(|e| match e {
            TimerEvent::SessionRecorded(s) => Some(s),
            TimerEvent::PhaseEnded { .. } => None,
        }));
    }

    /// True when there is something new to ask.
    fn poll(&mut self) -> bool {
        let events = self.timer.tick(self.now, &self.cfg);
        self.record(events);
        let s = self.timer.state();
        let focusing = s.status == Status::Running && s.phase == Phase::Focus;
        let idle = self
            .absences
            .iter()
            .find(|(from, to)| (from * M..to * M).contains(&self.now))
            .map_or(0, |(from, _)| self.now - from * M);
        let asked = self.watch.pending().len();
        self.watch.check(idle, 10 * M, self.now, focusing);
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

    fn was_not_working(&mut self) {
        let away = self.watch.answer();
        let events = self.timer.pause_without(&away, self.now);
        self.record(events);
        self.log = without(std::mem::take(&mut self.log), &away);
    }

    fn logged(&self) -> Vec<(Ms, Ms)> {
        self.log
            .iter()
            .map(|s| (s.start_ms / M, s.end_ms / M))
            .collect()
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
    assert_eq!(desk.timer.state().elapsed_ms, (18 + 89 + 1) * M);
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

#[test]
fn phases_that_ran_on_by_themselves_are_taken_out_together() {
    let cfg = Settings {
        auto_advance: true,
        ..Settings::default()
    };
    let mut desk = Desk::new(cfg, &[(5, 245)]);
    assert_eq!(desk.run_to(246), [245]);
    assert_eq!(desk.logged().len(), 8);
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 5)]);
}

#[test]
fn pausing_before_the_question_appears_does_not_get_around_it() {
    let mut desk = Desk::new(flow(), &[(5, 125)]);
    assert!(desk.run_to(124).is_empty());
    desk.now = 125 * M;
    let events = desk.timer.pause(desk.now);
    desk.record(events);
    assert!(desk.poll());
    desk.was_not_working();
    assert_eq!(desk.logged(), [(0, 5)]);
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
