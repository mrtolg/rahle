//! The timer, the idle watch and the log together, driven in the order the
//! shell's scheduler does it: every 15 seconds a tick, then the idle check.

use rahle_core::idle::IdleWatch;
use rahle_core::log::StudyLog;
use rahle_core::model::{Away, Id, Ms, Phase, Settings, Status, TimerMode};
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
    /// Stretches without input.
    absences: Vec<(Ms, Ms)>,
    now: Ms,
}

fn open_log(dir: &TempDir) -> StudyLog {
    let sessions = store::load_sessions(dir.path()).unwrap();
    let away = store::load_away(dir.path()).unwrap();
    StudyLog::new(dir.path().to_path_buf(), sessions, away)
}

impl Desk {
    /// Starts focus at 0. The absences are in minutes.
    fn new(cfg: Settings, absences: &[(Ms, Ms)]) -> Self {
        let mut timer = Timer::default();
        timer.start(0, &cfg);
        let dir = tempfile::tempdir().unwrap();
        Self {
            cfg,
            timer,
            watch: IdleWatch::default(),
            log: open_log(&dir),
            dir,
            absences: absences.iter().map(|(a, b)| (a * M, b * M)).collect(),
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
            .find(|(from, to)| (*from..*to).contains(&self.now))
            .map_or(0, |(from, _)| self.now - from);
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

    /// Returns what was taken out of the log.
    fn was_not_working(&mut self) -> Vec<Away> {
        let away = self.watch.answer();
        if self.focusing() {
            self.pause();
        }
        self.timer.give_back(self.log.sessions(), &away);
        self.log.take_out(&away);
        away
    }

    /// Closes the app in an orderly way and opens it again.
    fn restart(&mut self) {
        self.poll();
        self.watch.stop(self.now);
        self.pause();
        self.reopen(None);
    }

    /// Goes on with the saved state, as after a crash when there is a sign of life.
    fn reopen(&mut self, alive: Option<Ms>) {
        let state = Persisted {
            timer: self.timer.state().clone(),
            idle: self.watch.clone(),
            ..Persisted::default()
        };
        let state = serde_json::to_string(&state).unwrap();

        let state: Persisted = serde_json::from_str(&state).unwrap();
        let (timer, cut_off) = Timer::restore(state.timer, alive);
        self.timer = timer;
        self.watch = state.idle;
        if let Some(at) = alive {
            self.watch.stop(at);
        }
        if let Some(stretch) = cut_off {
            self.log.recover(stretch);
        }
    }

    /// The log as the next start would read it.
    fn log_on_disk(&mut self) -> StudyLog {
        self.log.write().unwrap();
        open_log(&self.dir)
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
    desk.restart();
    desk.log = desk.log_on_disk();
    desk.now = 600 * M;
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

/// Repeats the same rolls for the same seed.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, sides: Ms) -> Ms {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % sides as u64) as Ms
    }
}

/// A desk where anything can happen, and what has to hold all the same.
struct Chaos {
    desk: Desk,
    dice: Dice,
    /// Every absence answered with "no".
    taken_out: Vec<Away>,
    /// Stretches begun in the open phase. Each can lose up to a second, because
    /// one that short is not logged.
    stretches: Ms,
}

impl Chaos {
    fn run(seed: u64) -> Self {
        let cfg = Settings {
            auto_advance: seed.is_multiple_of(2),
            focus_min: 50,
            ..if seed.is_multiple_of(3) {
                flow()
            } else {
                Settings::default()
            }
        };
        let mut chaos = Self {
            desk: Desk::new(cfg, &[]),
            dice: Dice(seed),
            taken_out: Vec::new(),
            stretches: 1,
        };
        for _ in 0..250 {
            chaos.step();
        }
        chaos
    }

    fn run_for(&mut self, ms: Ms) {
        let end = self.desk.now + ms;
        while self.desk.now < end {
            self.desk.now = end.min(self.desk.now + POLL);
            self.desk.poll();
        }
    }

    fn step(&mut self) {
        let phase = self.desk.timer.state().phase_started_at_ms;
        match self.dice.roll(16) {
            0..=2 => {
                let longest = [2_000, 10 * M, 40 * M][self.dice.roll(3) as usize];
                let ms = self.dice.roll(longest);
                self.run_for(ms);
            }
            3..=5 => {
                let ms = self.dice.roll(40 * M);
                let now = self.desk.now;
                self.desk.absences = vec![(now, now + ms)];
                self.run_for(ms);
            }
            6 => {
                let asleep = self.dice.roll(90 * M);
                let nobody_there = self.dice.roll(2) * self.dice.roll(20 * M);
                let now = self.desk.now;
                self.desk.absences = vec![(now, now + asleep + nobody_there)];
                self.desk.now += asleep;
                // Something else can come before the next poll.
                if self.dice.roll(3) == 0 {
                    return;
                }
            }
            7..=9 => {
                let events = self.desk.timer.toggle(self.desk.now, &self.desk.cfg);
                self.desk.record(events);
                self.stretches += 1;
            }
            10 => {
                let pick = Some(self.dice.roll(3) as Id);
                let events = self.desk.timer.select(pick, self.desk.now);
                self.desk.record(events);
                self.stretches += 1;
            }
            11 => {
                let events = self.desk.timer.skip(self.desk.now, &self.desk.cfg);
                self.desk.record(events);
            }
            12..=13 => {
                let away = self.desk.was_not_working();
                self.taken_out.extend(away);
            }
            14 => {
                self.desk.watch.answer();
            }
            _ => {
                if self.dice.roll(2) == 0 {
                    self.desk.restart();
                } else {
                    let alive = self.desk.now - self.dice.roll(M);
                    self.desk.reopen(Some(alive));
                }
                self.desk.now += self.dice.roll(300 * M);
            }
        }
        self.desk.poll();
        if self.desk.timer.state().phase_started_at_ms != phase {
            self.stretches = 1;
        }
        self.check();
    }

    fn check(&self) {
        let (log, now) = (self.desk.log.sessions(), self.desk.now);
        for s in log {
            assert!(0 <= s.start_ms && s.start_ms < s.end_ms && s.end_ms <= now);
            let away = |a: &Away| a.from_ms < s.end_ms && s.start_ms < a.to_ms;
            assert!(!self.taken_out.iter().any(away), "{s:?} was taken out");
        }
        // In order and apart, so there is never more of it than time has passed.
        for pair in log.windows(2) {
            assert!(pair[0].end_ms <= pair[1].start_ms, "{pair:?}");
        }

        let s = self.desk.timer.state();
        let (Phase::Focus, Some(since)) = (s.phase, s.phase_started_at_ms) else {
            return;
        };
        let running = self.desk.timer.running_stretch(now);
        let logged: Ms = log
            .iter()
            .filter(|s| s.start_ms >= since)
            .chain(&running)
            .map(|s| s.end_ms - s.start_ms)
            .sum();
        let worked = s.elapsed_ms + s.segment_started_at_ms.map_or(0, |at| now - at);
        let unlogged = 0..1_000 * self.stretches;
        assert!(unlogged.contains(&(worked - logged)), "{worked} {logged}");
        if s.mode == TimerMode::Pomodoro {
            let left = s.remaining_ms.or(s.ends_at_ms.map(|at| at - now)).unwrap();
            assert_eq!(left + worked, Ms::from(self.desk.cfg.focus_min) * M);
        }
    }
}

#[test]
fn the_log_and_the_clock_agree_whatever_happens() {
    for seed in 1..=60 {
        Chaos::run(seed);
    }
}

#[test]
fn an_eventful_log_is_read_as_it_was_kept() {
    let mut desk = Chaos::run(1).desk;
    assert_eq!(desk.log_on_disk().sessions(), desk.log.sessions());
}
