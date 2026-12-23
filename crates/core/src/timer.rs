use crate::model::{Away, Id, Ms, Phase, Session, Settings, Status, Task, TimerMode, TimerState};
use crate::sessions::{total_ms, without};

const MIN_MS: Ms = 60_000;
pub(crate) const MIN_SESSION_MS: Ms = 1_000;

#[derive(Clone, Debug, PartialEq)]
pub enum TimerEvent {
    /// A stretch of focus finished. `task` and `subject` are left None; the shell fills them.
    SessionRecorded(Session),
    /// A phase ran to its end (or flow focus was finished). Not emitted for reset.
    PhaseEnded { finished: Phase, next: Phase },
}

#[derive(Clone, Debug, Default)]
pub struct Timer {
    state: TimerState,
    /// The time it was last given.
    clock: Ms,
}

fn minutes(m: u32) -> Ms {
    Ms::from(m.max(1)) * MIN_MS
}

/// Length of a phase as configured; None for flow focus, which has no end.
fn configured_len(phase: Phase, cfg: &Settings) -> Option<Ms> {
    match phase {
        Phase::Focus => (cfg.timer_mode == TimerMode::Pomodoro).then(|| minutes(cfg.focus_min)),
        Phase::ShortBreak => Some(minutes(cfg.short_break_min)),
        Phase::LongBreak => Some(minutes(cfg.long_break_min)),
    }
}

fn is_long_break_due(cycle: u32, cfg: &Settings) -> bool {
    cycle.is_multiple_of(cfg.long_every.max(1))
}

impl Timer {
    /// Takes up a saved state. One that was left running means the app was cut
    /// off: the phase is over, and the stretch up to the last sign of life at
    /// `alive` comes back to be logged.
    pub fn restore(state: TimerState, alive: Option<Ms>) -> (Self, Option<Session>) {
        let mut timer = Self { state, clock: 0 };
        if timer.state.status == Status::Idle {
            // Version 0.1.1 saved the length of a waiting phase, which would hide a change to it.
            timer.state.remaining_ms = None;
        }
        if timer.state.status != Status::Running {
            return (timer, None);
        }
        let stretch = alive.and_then(|at| timer.running_stretch(at));
        timer.state = TimerState {
            cycle: timer.state.cycle,
            task_id: timer.state.task_id,
            ..TimerState::default()
        };
        (timer, stretch)
    }

    pub fn state(&self) -> &TimerState {
        &self.state
    }

    /// Moves the phase along when the clock was set back, or it would last longer
    /// by the difference. Every method that is given the time does this first.
    fn follow_clock(&mut self, now: Ms) {
        let back = (self.clock - now).max(0);
        self.clock = now;
        let s = &mut self.state;
        for at in [
            &mut s.phase_started_at_ms,
            &mut s.segment_started_at_ms,
            &mut s.ends_at_ms,
        ] {
            *at = at.map(|at| at - back);
        }
    }

    pub fn start(&mut self, now: Ms, cfg: &Settings) {
        self.follow_clock(now);
        if self.state.status == Status::Idle {
            self.begin(now, cfg);
        }
    }

    /// Picks the task that focus time goes to. While focus runs, the stretch so
    /// far is logged under the old one.
    pub fn select(&mut self, task_id: Option<Id>, now: Ms) -> Vec<TimerEvent> {
        self.follow_clock(now);
        if task_id == self.state.task_id {
            return Vec::new();
        }
        let stretch = self.running_stretch(now);
        if let Some(stretch) = &stretch {
            self.state.elapsed_ms += stretch.end_ms - stretch.start_ms;
            self.state.segment_started_at_ms = Some(stretch.end_ms);
        }
        self.state.task_id = task_id;
        stretch
            .map(TimerEvent::SessionRecorded)
            .into_iter()
            .collect()
    }

    /// Drops the pick when its task is no longer in the list. A focus phase
    /// under way keeps it, since its time still belongs to that task.
    pub fn forget_missing(&mut self, tasks: &[Task]) {
        let s = &mut self.state;
        let in_focus = s.phase == Phase::Focus && s.status != Status::Idle;
        if !in_focus && !tasks.iter().any(|t| Some(t.id) == s.task_id) {
            s.task_id = None;
        }
    }

    pub fn pause(&mut self, now: Ms) -> Vec<TimerEvent> {
        self.follow_clock(now);
        if self.state.status != Status::Running {
            return Vec::new();
        }
        let now = self.capped(now);
        let events = self.record_stretch(now);
        let started = self.state.segment_started_at_ms.take().unwrap_or(now);
        self.state.elapsed_ms += (now - started).max(0);
        self.state.status = Status::Paused;
        if let Some(end) = self.state.ends_at_ms.take() {
            self.state.remaining_ms = Some(end - now);
        }
        events
    }

    /// Gives an open focus phase the time back that `away` takes out of the
    /// sessions in `log`. The running stretch has to be in there already.
    pub fn give_back(&mut self, log: &[Session], away: &[Away]) {
        let s = &mut self.state;
        let (Phase::Focus, Some(since)) = (s.phase, s.phase_started_at_ms) else {
            return;
        };
        let logged: Vec<Session> = log
            .iter()
            .filter(|x| x.start_ms >= since)
            .cloned()
            .collect();
        let lost = total_ms(&logged) - total_ms(&without(logged, away));
        // After the clock was set back, an earlier phase can pass for this one.
        let lost = lost.min(s.elapsed_ms);
        s.elapsed_ms -= lost;
        if let Some(left) = &mut s.remaining_ms {
            *left += lost;
        }
    }

    /// What the one start/pause control does: start when idle, otherwise pause or resume.
    pub fn toggle(&mut self, now: Ms, cfg: &Settings) -> Vec<TimerEvent> {
        match self.state.status {
            Status::Idle => {
                self.start(now, cfg);
                Vec::new()
            }
            Status::Running => self.pause(now),
            Status::Paused => self.resume(now),
        }
    }

    pub fn resume(&mut self, now: Ms) -> Vec<TimerEvent> {
        self.follow_clock(now);
        if self.state.status != Status::Paused {
            return Vec::new();
        }
        self.state.status = Status::Running;
        self.state.segment_started_at_ms = Some(now);
        if let Some(left) = self.state.remaining_ms.take() {
            self.state.ends_at_ms = Some(now + left);
        }
        Vec::new()
    }

    pub fn skip(&mut self, now: Ms, cfg: &Settings) -> Vec<TimerEvent> {
        self.follow_clock(now);
        let mut events = self.record_stretch(now);
        let finished = self.state.phase;
        let mut break_len = None;

        let next = match finished {
            Phase::Focus => {
                let flow = match self.state.status {
                    Status::Idle => cfg.timer_mode == TimerMode::Flow,
                    _ => self.state.mode == TimerMode::Flow,
                };
                if flow {
                    self.state.cycle += 1;
                    let stretch = match self.state.segment_started_at_ms {
                        Some(start) if self.state.status == Status::Running => (now - start).max(0),
                        _ => 0,
                    };
                    let worked = self.state.elapsed_ms + stretch;
                    break_len = Some((worked / 5).clamp(MIN_MS, 30 * MIN_MS));
                    if is_long_break_due(self.state.cycle, cfg) {
                        Phase::LongBreak
                    } else {
                        Phase::ShortBreak
                    }
                } else {
                    Phase::ShortBreak
                }
            }
            Phase::LongBreak => {
                self.state.cycle = 0;
                Phase::Focus
            }
            Phase::ShortBreak => Phase::Focus,
        };

        self.enter(next, break_len);
        self.begin(now, cfg);
        events.push(TimerEvent::PhaseEnded { finished, next });
        events
    }

    pub fn reset(&mut self, now: Ms) -> Vec<TimerEvent> {
        self.follow_clock(now);
        let events = self.record_stretch(now);
        self.state = TimerState {
            task_id: self.state.task_id,
            ..TimerState::default()
        };
        events
    }

    pub fn tick(&mut self, now: Ms, cfg: &Settings) -> Vec<TimerEvent> {
        self.follow_clock(now);
        let end = match (self.state.status, self.state.ends_at_ms) {
            (Status::Running, Some(end)) if end <= now => end,
            _ => return Vec::new(),
        };
        let mut events = self.record_stretch(end);
        let finished = self.state.phase;

        let next = match finished {
            Phase::Focus => {
                self.state.cycle += 1;
                if is_long_break_due(self.state.cycle, cfg) {
                    Phase::LongBreak
                } else {
                    Phase::ShortBreak
                }
            }
            Phase::LongBreak => {
                self.state.cycle = 0;
                Phase::Focus
            }
            Phase::ShortBreak => Phase::Focus,
        };

        self.enter(next, None);
        if cfg.auto_advance {
            self.begin(now, cfg);
        }
        events.push(TimerEvent::PhaseEnded { finished, next });
        events
    }

    pub fn next_deadline(&self) -> Option<Ms> {
        self.state.ends_at_ms
    }

    /// After a sleep the end of a countdown can lie hours back, with no tick since.
    fn capped(&self, now: Ms) -> Ms {
        self.state.ends_at_ms.map_or(now, |end| end.min(now))
    }

    /// The running focus stretch as a session ending at `end`, if there is one worth keeping.
    pub fn running_stretch(&self, end: Ms) -> Option<Session> {
        let s = &self.state;
        let end = self.capped(end);
        match (s.status, s.phase, s.segment_started_at_ms) {
            (Status::Running, Phase::Focus, Some(start)) if end - start >= MIN_SESSION_MS => {
                Some(Session {
                    start_ms: start,
                    end_ms: end,
                    task_id: s.task_id,
                    task: None,
                    subject: None,
                })
            }
            _ => None,
        }
    }

    fn record_stretch(&self, end: Ms) -> Vec<TimerEvent> {
        self.running_stretch(end)
            .map(TimerEvent::SessionRecorded)
            .into_iter()
            .collect()
    }

    /// Moves to `next` as an idle phase. Without a `len` of its own it gets the
    /// configured length when it starts.
    fn enter(&mut self, next: Phase, len: Option<Ms>) {
        let s = &mut self.state;
        s.phase = next;
        s.status = Status::Idle;
        s.ends_at_ms = None;
        s.segment_started_at_ms = None;
        s.phase_started_at_ms = None;
        s.elapsed_ms = 0;
        s.remaining_ms = len;
    }

    /// Starts the current idle phase running at `now`.
    fn begin(&mut self, now: Ms, cfg: &Settings) {
        let s = &mut self.state;
        if s.phase == Phase::Focus {
            s.mode = cfg.timer_mode;
        }
        let countdown = s.phase != Phase::Focus || s.mode == TimerMode::Pomodoro;
        s.ends_at_ms = if countdown {
            let len = s
                .remaining_ms
                .or_else(|| configured_len(s.phase, cfg))
                .unwrap_or(minutes(cfg.focus_min));
            Some(now + len)
        } else {
            None
        };
        s.remaining_ms = None;
        s.status = Status::Running;
        s.segment_started_at_ms = Some(now);
        s.phase_started_at_ms = Some(now);
        s.elapsed_ms = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const M: Ms = MIN_MS;

    fn cfg() -> Settings {
        Settings::default()
    }

    fn flow_cfg() -> Settings {
        Settings {
            timer_mode: TimerMode::Flow,
            ..Settings::default()
        }
    }

    fn sessions(events: &[TimerEvent]) -> Vec<&Session> {
        events
            .iter()
            .filter_map(|e| match e {
                TimerEvent::SessionRecorded(s) => Some(s),
                _ => None,
            })
            .collect()
    }

    fn ended(events: &[TimerEvent]) -> Option<(Phase, Phase)> {
        events.iter().find_map(|e| match e {
            TimerEvent::PhaseEnded { finished, next } => Some((*finished, *next)),
            _ => None,
        })
    }

    fn picked(id: Id) -> Timer {
        let mut t = Timer::default();
        t.select(Some(id), 0);
        t
    }

    #[test]
    fn default_state_is_idle_focus() {
        let t = Timer::default();
        assert_eq!(t.state().phase, Phase::Focus);
        assert_eq!(t.state().status, Status::Idle);
        assert_eq!(t.state().cycle, 0);
        assert_eq!(t.next_deadline(), None);
    }

    #[test]
    fn start_sets_countdown_and_task() {
        let mut t = picked(7);
        t.start(1000, &cfg());
        let s = t.state();
        assert_eq!(s.status, Status::Running);
        assert_eq!(s.ends_at_ms, Some(1000 + 25 * M));
        assert_eq!(s.segment_started_at_ms, Some(1000));
        assert_eq!(s.phase_started_at_ms, Some(1000));
        assert_eq!(s.task_id, Some(7));
        assert_eq!(s.mode, TimerMode::Pomodoro);
        assert_eq!(t.next_deadline(), Some(1000 + 25 * M));
    }

    #[test]
    fn start_is_a_noop_while_running_or_paused() {
        let mut t = Timer::default();
        t.start(0, &cfg());
        let before = t.state().clone();
        t.start(5000, &cfg());
        assert_eq!(t.state(), &before);
        t.pause(10 * M);
        let before = t.state().clone();
        t.start(11 * M, &cfg());
        assert_eq!(t.state(), &before);
    }

    #[test]
    fn zero_minutes_count_as_one() {
        let c = Settings {
            focus_min: 0,
            ..cfg()
        };
        let mut t = Timer::default();
        t.start(0, &c);
        assert_eq!(t.state().ends_at_ms, Some(M));
    }

    #[test]
    fn full_pomodoro_round_with_long_break_on_fourth_focus() {
        let c = cfg();
        let mut t = picked(3);
        let mut now = 0;
        for round in 1..=4 {
            t.start(now, &c);
            now += 25 * M;
            let ev = t.tick(now, &c);
            assert_eq!(sessions(&ev).len(), 1);
            let expect_next = if round == 4 {
                Phase::LongBreak
            } else {
                Phase::ShortBreak
            };
            assert_eq!(ended(&ev), Some((Phase::Focus, expect_next)));
            assert_eq!(t.state().cycle, round);
            assert_eq!(t.state().status, Status::Idle);
            let brk = if round == 4 { 15 * M } else { 5 * M };
            assert_eq!(t.state().remaining_ms, None);

            t.start(now, &c);
            assert_eq!(t.state().task_id, Some(3));
            assert_eq!(t.state().ends_at_ms, Some(now + brk));
            now += brk;
            let ev = t.tick(now, &c);
            assert!(sessions(&ev).is_empty());
            assert_eq!(ended(&ev), Some((expect_next, Phase::Focus)));
            assert_eq!(t.state().remaining_ms, None);
        }
        assert_eq!(t.state().cycle, 0);
    }

    #[test]
    fn long_every_zero_means_every_focus() {
        let c = Settings {
            long_every: 0,
            ..cfg()
        };
        let mut t = Timer::default();
        t.start(0, &c);
        let ev = t.tick(25 * M, &c);
        assert_eq!(ended(&ev), Some((Phase::Focus, Phase::LongBreak)));
    }

    #[test]
    fn pause_resume_keeps_total_length_and_gives_two_sessions() {
        let c = cfg();
        let mut t = picked(1);
        t.start(0, &c);
        let ev = t.pause(10 * M);
        assert_eq!(
            sessions(&ev),
            vec![&Session {
                start_ms: 0,
                end_ms: 10 * M,
                task_id: Some(1),
                task: None,
                subject: None
            }]
        );
        let s = t.state();
        assert_eq!(s.status, Status::Paused);
        assert_eq!(s.remaining_ms, Some(15 * M));
        assert_eq!(s.ends_at_ms, None);
        assert_eq!(s.segment_started_at_ms, None);
        assert_eq!(s.elapsed_ms, 10 * M);
        assert_eq!(t.next_deadline(), None);

        t.resume(100 * M);
        assert_eq!(t.state().ends_at_ms, Some(115 * M));
        assert_eq!(t.state().remaining_ms, None);
        assert_eq!(t.state().phase_started_at_ms, Some(0));
        assert!(t.tick(114 * M, &c).is_empty());
        let ev = t.tick(115 * M, &c);
        assert_eq!(
            sessions(&ev),
            vec![&Session {
                start_ms: 100 * M,
                end_ms: 115 * M,
                task_id: Some(1),
                task: None,
                subject: None
            }]
        );
    }

    #[test]
    fn pause_skips_sub_second_sessions() {
        let mut t = Timer::default();
        t.start(0, &cfg());
        assert!(sessions(&t.pause(999)).is_empty());
        assert_eq!(t.state().status, Status::Paused);
    }

    #[test]
    fn pause_and_resume_ignore_wrong_status() {
        let mut t = Timer::default();
        assert!(t.pause(0).is_empty());
        assert!(t.resume(0).is_empty());
        assert_eq!(t.state(), &TimerState::default());
    }

    #[test]
    fn pausing_a_break_records_nothing() {
        let c = cfg();
        let mut t = Timer::default();
        t.start(0, &c);
        t.tick(25 * M, &c);
        t.start(25 * M, &c);
        let ev = t.pause(27 * M);
        assert!(ev.is_empty());
        assert_eq!(t.state().remaining_ms, Some(3 * M));
    }

    #[test]
    fn overdue_tick_after_sleep_ends_session_at_ends_at() {
        let c = cfg();
        let mut t = Timer::default();
        t.start(0, &c);
        let ev = t.tick(8 * 60 * M, &c);
        assert_eq!(sessions(&ev)[0].end_ms, 25 * M);
        assert_eq!(t.state().status, Status::Idle);
    }

    #[test]
    fn whatever_comes_before_an_overdue_tick_logs_no_more_than_the_phase() {
        let c = cfg();
        let mut t = Timer::default();
        t.start(0, &c);
        assert_eq!(t.running_stretch(8 * 60 * M).unwrap().end_ms, 25 * M);

        let mut paused = t.clone();
        assert_eq!(spans(&paused.pause(8 * 60 * M)), [(0, 25 * M)]);
        assert_eq!(paused.state().elapsed_ms, 25 * M);
        assert_eq!(paused.state().remaining_ms, Some(0));
        assert_eq!(spans(&t.clone().skip(8 * 60 * M, &c)), [(0, 25 * M)]);
        assert_eq!(spans(&t.reset(8 * 60 * M)), [(0, 25 * M)]);
    }

    #[test]
    fn auto_advance_starts_next_phase_at_now() {
        let c = Settings {
            auto_advance: true,
            ..cfg()
        };
        let mut t = picked(9);
        t.start(0, &c);
        let ev = t.tick(26 * M, &c);
        assert_eq!(ended(&ev), Some((Phase::Focus, Phase::ShortBreak)));
        let s = t.state();
        assert_eq!(s.status, Status::Running);
        assert_eq!(s.phase, Phase::ShortBreak);
        assert_eq!(s.segment_started_at_ms, Some(26 * M));
        assert_eq!(s.phase_started_at_ms, Some(26 * M));
        assert_eq!(s.ends_at_ms, Some(31 * M));
        assert_eq!(s.task_id, Some(9));

        t.tick(31 * M, &c);
        assert_eq!(t.state().phase, Phase::Focus);
        assert_eq!(t.state().status, Status::Running);
        assert_eq!(t.state().ends_at_ms, Some(56 * M));
        assert_eq!(t.state().task_id, Some(9));
    }

    #[test]
    fn auto_advance_off_leaves_the_next_phase_waiting() {
        let c = cfg();
        let mut t = Timer::default();
        t.start(0, &c);
        t.tick(25 * M, &c);
        let s = t.state();
        assert_eq!(s.status, Status::Idle);
        assert_eq!(s.ends_at_ms, None);
        assert_eq!(s.segment_started_at_ms, None);
        assert_eq!(s.phase_started_at_ms, None);
        assert_eq!(s.elapsed_ms, 0);
        assert_eq!(s.remaining_ms, None);
        assert_eq!(t.next_deadline(), None);
    }

    #[test]
    fn a_length_changed_while_a_phase_waits_applies_to_it() {
        let mut t = Timer::default();
        t.start(0, &cfg());
        t.tick(25 * M, &cfg());
        let longer = Settings {
            focus_min: 50,
            short_break_min: 10,
            ..cfg()
        };
        t.start(25 * M, &longer);
        assert_eq!(t.state().ends_at_ms, Some(35 * M));
        t.tick(35 * M, &cfg());
        t.start(35 * M, &longer);
        assert_eq!(t.state().ends_at_ms, Some(85 * M));

        // Version 0.1.1 saved the length together with the waiting phase.
        let saved = TimerState {
            remaining_ms: Some(25 * M),
            ..TimerState::default()
        };
        let (t, _) = Timer::restore(saved, None);
        assert_eq!(t.state(), &TimerState::default());
    }

    #[test]
    fn tick_is_a_noop_before_the_end() {
        let c = cfg();
        let mut t = Timer::default();
        t.start(0, &c);
        let before = t.state().clone();
        assert!(t.tick(25 * M - 1, &c).is_empty());
        assert_eq!(t.state(), &before);
        assert!(Timer::default().tick(10 * M, &c).is_empty());
    }

    #[test]
    fn skip_running_focus_records_session_and_starts_break() {
        let c = cfg();
        let mut t = picked(2);
        t.start(0, &c);
        let ev = t.skip(10 * M, &c);
        assert_eq!(sessions(&ev)[0].end_ms, 10 * M);
        assert_eq!(ended(&ev), Some((Phase::Focus, Phase::ShortBreak)));
        let s = t.state();
        assert_eq!(s.cycle, 0);
        assert_eq!(s.status, Status::Running);
        assert_eq!(s.ends_at_ms, Some(15 * M));
    }

    #[test]
    fn skip_paused_focus_records_nothing_more() {
        let c = cfg();
        let mut t = Timer::default();
        t.start(0, &c);
        t.pause(5 * M);
        let ev = t.skip(9 * M, &c);
        assert!(sessions(&ev).is_empty());
        assert_eq!(ended(&ev), Some((Phase::Focus, Phase::ShortBreak)));
        assert_eq!(t.state().ends_at_ms, Some(14 * M));
        assert_eq!(t.state().elapsed_ms, 0);
    }

    #[test]
    fn skip_idle_focus_goes_to_break() {
        let c = cfg();
        let mut t = Timer::default();
        let ev = t.skip(3 * M, &c);
        assert_eq!(ended(&ev), Some((Phase::Focus, Phase::ShortBreak)));
        assert_eq!(t.state().status, Status::Running);
    }

    #[test]
    fn skip_break_goes_to_focus_running() {
        let c = cfg();
        let mut t = picked(4);
        t.start(0, &c);
        t.tick(25 * M, &c);
        t.start(25 * M, &c);
        let ev = t.skip(26 * M, &c);
        assert!(sessions(&ev).is_empty());
        assert_eq!(ended(&ev), Some((Phase::ShortBreak, Phase::Focus)));
        let s = t.state();
        assert_eq!(s.status, Status::Running);
        assert_eq!(s.ends_at_ms, Some(26 * M + 25 * M));
        assert_eq!(s.cycle, 1);
        assert_eq!(s.task_id, Some(4));
    }

    #[test]
    fn skip_idle_and_paused_break() {
        let c = cfg();
        let mut t = Timer::default();
        t.start(0, &c);
        t.tick(25 * M, &c);
        let ev = t.skip(26 * M, &c);
        assert_eq!(ended(&ev), Some((Phase::ShortBreak, Phase::Focus)));

        let mut t = Timer::default();
        t.start(0, &c);
        t.tick(25 * M, &c);
        t.start(25 * M, &c);
        t.pause(26 * M);
        let ev = t.skip(30 * M, &c);
        assert_eq!(ended(&ev), Some((Phase::ShortBreak, Phase::Focus)));
        assert_eq!(t.state().ends_at_ms, Some(55 * M));
    }

    #[test]
    fn skipping_long_break_resets_cycle() {
        let c = Settings {
            long_every: 1,
            ..cfg()
        };
        let mut t = Timer::default();
        t.start(0, &c);
        t.tick(25 * M, &c);
        assert_eq!(t.state().phase, Phase::LongBreak);
        t.skip(26 * M, &c);
        assert_eq!(t.state().cycle, 0);
        assert_eq!(t.state().phase, Phase::Focus);
    }

    #[test]
    fn flow_counts_up_and_has_no_deadline() {
        let c = flow_cfg();
        let mut t = picked(1);
        t.start(0, &c);
        let s = t.state();
        assert_eq!(s.mode, TimerMode::Flow);
        assert_eq!(s.ends_at_ms, None);
        assert_eq!(s.remaining_ms, None);
        assert_eq!(t.next_deadline(), None);
        assert!(t.tick(500 * M, &c).is_empty());
    }

    #[test]
    fn flow_skip_gives_a_fifth_as_break() {
        let c = flow_cfg();
        let mut t = Timer::default();
        t.start(0, &c);
        let ev = t.skip(50 * M, &c);
        assert_eq!(sessions(&ev)[0].end_ms, 50 * M);
        assert_eq!(ended(&ev), Some((Phase::Focus, Phase::ShortBreak)));
        let s = t.state();
        assert_eq!(s.cycle, 1);
        assert_eq!(s.ends_at_ms, Some(60 * M));
    }

    #[test]
    fn flow_break_counts_time_before_a_pause() {
        let c = flow_cfg();
        let mut t = Timer::default();
        t.start(0, &c);
        t.pause(20 * M);
        t.resume(30 * M);
        t.skip(50 * M, &c);
        assert_eq!(t.state().ends_at_ms, Some(50 * M + 8 * M));
    }

    #[test]
    fn flow_break_is_clamped_at_both_ends() {
        let c = flow_cfg();
        let mut t = Timer::default();
        t.start(0, &c);
        t.skip(2 * M, &c);
        assert_eq!(t.state().ends_at_ms, Some(2 * M + M));

        let mut t = Timer::default();
        t.start(0, &c);
        t.skip(10 * 60 * M, &c);
        assert_eq!(t.state().ends_at_ms, Some(10 * 60 * M + 30 * M));
    }

    #[test]
    fn flow_long_break_uses_same_computed_length() {
        let c = Settings {
            long_every: 2,
            ..flow_cfg()
        };
        let mut t = Timer::default();
        t.start(0, &c);
        t.skip(50 * M, &c);
        t.skip(51 * M, &c);
        t.skip(51 * M + 100 * M, &c);
        assert_eq!(t.state().cycle, 2);
        assert_eq!(t.state().phase, Phase::LongBreak);
        assert_eq!(t.state().ends_at_ms, Some(151 * M + 20 * M));
    }

    #[test]
    fn mode_change_applies_from_the_next_focus_phase() {
        let mut t = Timer::default();
        t.start(0, &cfg());
        let ev = t.skip(10 * M, &flow_cfg());
        assert_eq!(ended(&ev), Some((Phase::Focus, Phase::ShortBreak)));
        assert_eq!(t.state().cycle, 0);
        t.skip(11 * M, &flow_cfg());
        assert_eq!(t.state().mode, TimerMode::Flow);
        assert_eq!(t.state().ends_at_ms, None);
    }

    #[test]
    fn reset_while_running_records_session_and_keeps_only_the_pick() {
        let c = cfg();
        let mut t = picked(5);
        t.start(0, &c);
        t.tick(25 * M, &c);
        t.start(25 * M, &c);
        t.tick(30 * M, &c);
        t.start(30 * M, &c);
        let ev = t.reset(40 * M);
        assert_eq!(sessions(&ev).len(), 1);
        assert_eq!(sessions(&ev)[0].end_ms, 40 * M);
        assert_eq!(ended(&ev), None);
        assert_eq!(t.state(), picked(5).state());
    }

    #[test]
    fn reset_from_break_or_idle_records_nothing() {
        let c = cfg();
        let mut t = Timer::default();
        assert!(t.reset(0).is_empty());
        t.start(0, &c);
        t.tick(25 * M, &c);
        t.start(25 * M, &c);
        assert!(t.reset(26 * M).is_empty());
        assert_eq!(t.state(), &TimerState::default());
    }

    #[test]
    fn picking_another_task_during_focus_starts_a_new_session() {
        let c = cfg();
        let mut t = picked(1);
        t.start(0, &c);
        let ev = t.select(Some(2), 10 * M);
        assert_eq!(spans(&ev), [(0, 10 * M)]);
        assert_eq!(sessions(&ev)[0].task_id, Some(1));
        assert_eq!(t.next_deadline(), Some(25 * M));
        assert!(t.select(Some(2), 12 * M).is_empty());

        let ev = t.pause(15 * M);
        assert_eq!(spans(&ev), [(10 * M, 15 * M)]);
        assert_eq!(sessions(&ev)[0].task_id, Some(2));
        assert_eq!(t.state().elapsed_ms, 15 * M);
        assert_eq!(t.state().remaining_ms, Some(10 * M));
    }

    #[test]
    fn a_pick_made_right_after_the_start_gets_the_whole_stretch() {
        let mut t = picked(1);
        t.start(0, &cfg());
        assert!(t.select(Some(2), 900).is_empty());
        let ev = t.pause(5 * M);
        assert_eq!(spans(&ev), [(0, 5 * M)]);
        assert_eq!(sessions(&ev)[0].task_id, Some(2));
    }

    #[test]
    fn picking_a_task_outside_running_focus_only_changes_the_pick() {
        let c = cfg();
        let mut paused = picked(1);
        paused.start(0, &c);
        paused.pause(5 * M);
        let mut on_break = picked(1);
        on_break.start(0, &c);
        on_break.skip(5 * M, &c);
        for mut t in [picked(1), paused, on_break] {
            let before = t.state().clone();
            assert!(t.select(None, 6 * M).is_empty());
            let task_id = None;
            assert_eq!(t.state(), &TimerState { task_id, ..before });
        }
    }

    #[test]
    fn a_pick_that_left_the_list_is_dropped_unless_focus_is_under_way() {
        let c = cfg();
        let task = Task {
            id: 1,
            title: "özet".into(),
            subject: None,
            done: false,
            done_at_ms: None,
        };
        let mut t = picked(1);
        t.forget_missing(&[task]);
        assert_eq!(t.state().task_id, Some(1));

        t.start(0, &c);
        t.forget_missing(&[]);
        assert_eq!(t.state().task_id, Some(1));
        t.pause(5 * M);
        t.forget_missing(&[]);
        assert_eq!(t.state().task_id, Some(1));
        t.skip(5 * M, &c);
        t.forget_missing(&[]);
        assert_eq!(t.state().task_id, None);
    }

    #[test]
    fn a_crash_costs_only_the_time_since_the_last_sign_of_life() {
        let c = cfg();
        let mut before = picked(6);
        before.start(0, &c);
        before.tick(25 * M, &c);
        before.skip(25 * M, &c);
        let state = before.state().clone();

        let (t, stretch) = Timer::restore(state.clone(), Some(40 * M));
        assert_eq!(
            stretch,
            Some(Session {
                start_ms: 25 * M,
                end_ms: 40 * M,
                task_id: Some(6),
                task: None,
                subject: None
            })
        );
        let rest = TimerState {
            cycle: 1,
            task_id: Some(6),
            ..TimerState::default()
        };
        assert_eq!(t.state(), &rest);

        // The sign of life is no use when it is missing or from an earlier stretch.
        for alive in [None, Some(20 * M)] {
            let (t, stretch) = Timer::restore(state.clone(), alive);
            assert_eq!(stretch, None);
            assert_eq!(t.state(), &rest);
        }
        let (_, stretch) = Timer::restore(state, Some(90 * M));
        assert_eq!(stretch.unwrap().end_ms, 50 * M);
    }

    #[test]
    fn a_paused_phase_goes_on_after_a_restart() {
        let mut before = Timer::default();
        before.start(0, &cfg());
        before.pause(10 * M);
        let (t, stretch) = Timer::restore(before.state().clone(), Some(9 * M));
        assert_eq!(stretch, None);
        assert_eq!(t.state(), before.state());
    }

    fn spans(events: &[TimerEvent]) -> Vec<(Ms, Ms)> {
        sessions(events)
            .iter()
            .map(|s| (s.start_ms, s.end_ms))
            .collect()
    }

    #[test]
    fn toggle_starts_pauses_and_resumes() {
        let mut t = Timer::default();
        t.toggle(0, &cfg());
        assert_eq!(t.state().status, Status::Running);
        t.toggle(M, &cfg());
        assert_eq!(t.state().status, Status::Paused);
        t.toggle(2 * M, &cfg());
        assert_eq!(t.state().status, Status::Running);
        assert_eq!(t.state().ends_at_ms, Some(26 * M));
    }

    fn away(from: Ms, to: Ms) -> Away {
        Away {
            from_ms: from * M,
            to_ms: to * M,
        }
    }

    #[test]
    fn only_time_logged_in_the_open_phase_is_given_back() {
        let mut t = Timer::default();
        t.start(0, &cfg());
        let mut log = t.tick(25 * M, &cfg());
        t.skip(30 * M, &cfg());
        log.extend(t.pause(40 * M));
        t.resume(50 * M);
        log.extend(t.pause(55 * M));
        let log: Vec<Session> = sessions(&log).into_iter().cloned().collect();
        let paused = t.state().clone();
        assert_eq!(paused.remaining_ms, Some(10 * M));

        // One absence into the phase, one across its pause, one long over.
        t.give_back(&log, &[away(20, 32), away(38, 51), away(1, 2)]);
        assert_eq!(t.state().elapsed_ms, 10 * M);
        assert_eq!(t.state().remaining_ms, Some(15 * M));

        let mut t = Timer::restore(paused, None).0;
        t.reset(56 * M);
        t.give_back(&log, &[away(0, 60)]);
        assert_eq!(t.state(), &TimerState::default());
    }

    #[test]
    fn a_clock_set_back_leaves_the_phase_its_length() {
        for back in [5 * M, 180 * M] {
            let mut t = Timer::default();
            t.start(600 * M, &cfg());
            t.tick(610 * M, &cfg());
            assert!(t.tick(610 * M - back, &cfg()).is_empty());
            let s = t.state();
            assert_eq!(s.phase_started_at_ms, Some(600 * M - back));
            assert_eq!(s.segment_started_at_ms, Some(600 * M - back));
            assert_eq!(s.ends_at_ms, Some(625 * M - back));
            let ev = t.tick(625 * M - back, &cfg());
            assert_eq!(spans(&ev), [(600 * M - back, 625 * M - back)]);
        }
    }

    #[test]
    fn a_clock_set_back_is_noticed_whatever_comes_first() {
        let c = cfg();
        let mut t = Timer::default();
        t.start(600 * M, &c);
        t.tick(610 * M, &c);
        let worked = [(490 * M, 500 * M)];
        assert_eq!(spans(&t.clone().select(Some(1), 500 * M)), worked);
        assert_eq!(spans(&t.clone().skip(500 * M, &c)), worked);
        assert_eq!(spans(&t.clone().reset(500 * M)), worked);
        let mut paused = t.clone();
        assert_eq!(spans(&paused.pause(500 * M)), worked);
        assert_eq!(paused.state().remaining_ms, Some(15 * M));

        // A stretch that begins after it stays where it is.
        t.pause(610 * M);
        t.resume(500 * M);
        t.tick(500 * M, &c);
        assert_eq!(t.state().ends_at_ms, Some(515 * M));
        t.reset(510 * M);
        t.start(400 * M, &c);
        t.tick(400 * M, &c);
        assert_eq!(t.state().ends_at_ms, Some(425 * M));
    }

    #[test]
    fn no_more_is_given_back_than_the_phase_has_worked() {
        let c = cfg();
        let mut t = Timer::default();
        t.start(600 * M, &c);
        let mut log = t.skip(620 * M, &c);
        t.skip(625 * M, &c);
        // With the clock back, the phase before seems to lie after the start of this one.
        t.tick(500 * M, &c);
        log.extend(t.pause(504 * M));
        let log: Vec<Session> = sessions(&log).into_iter().cloned().collect();
        t.give_back(&log, &[away(605, 620)]);
        assert_eq!(t.state().elapsed_ms, 0);
        assert_eq!(t.state().remaining_ms, Some(25 * M));
    }

    #[test]
    fn the_running_stretch_is_visible_before_it_is_recorded() {
        let cfg = cfg();
        let mut t = picked(7);
        assert_eq!(t.running_stretch(1_000), None);
        t.start(1_000, &cfg);
        let stretch = t.running_stretch(91_000).unwrap();
        assert_eq!((stretch.start_ms, stretch.end_ms), (1_000, 91_000));
        assert_eq!(stretch.task_id, Some(7));
        t.pause(91_000);
        assert_eq!(t.running_stretch(101_000), None);
    }
}
