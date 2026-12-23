use serde::{Deserialize, Serialize};

use crate::model::{Away, Ms};

/// Notices stretches without input that began during focus, and keeps them until
/// the user has said whether that was study. It is saved with the rest of the
/// state, so that closing the app or a crash doesn't answer for the user.
#[derive(Serialize, Deserialize, Clone, PartialEq, Default, Debug)]
#[serde(default)]
pub struct IdleWatch {
    /// When the last check during focus was, and the last input before it.
    #[serde(skip)]
    seen: Option<(Ms, Ms)>,
    /// Start of an absence that is not over yet.
    since: Option<Ms>,
    pending: Vec<Away>,
}

impl IdleWatch {
    /// Takes the time since the last input. True when there is something new to
    /// save: an absence began, or one is over and ready to ask about.
    pub fn check(&mut self, idle_ms: Ms, threshold_ms: Ms, now: Ms, focusing: bool) -> bool {
        let was_away = self.in_progress();
        let last_input = now - idle_ms;
        let seen = self.seen.take();
        self.seen = focusing.then_some((now, last_input));
        if let Some((at, input)) = seen {
            // No check for over a minute means the computer slept, and the key that
            // woke it has reset the idle time.
            if now - at > 60_000 && last_input - input >= threshold_ms {
                self.since.get_or_insert(input);
            }
        }
        if idle_ms >= threshold_ms {
            // Focus may have ended since the last check, with the absence already under way.
            if focusing || seen.is_some() {
                self.since.get_or_insert(last_input);
            }
            return self.in_progress() != was_away;
        }
        self.end_absence(last_input)
    }

    fn end_absence(&mut self, at: Ms) -> bool {
        let Some(from_ms) = self.since.take() else {
            return false;
        };
        self.pending.push(Away {
            from_ms,
            to_ms: at.max(from_ms),
        });
        true
    }

    /// Absences waiting for an answer, oldest first.
    pub fn pending(&self) -> &[Away] {
        &self.pending
    }

    pub fn in_progress(&self) -> bool {
        self.since.is_some()
    }

    /// Hands out the absences that were asked about. One still in progress stays,
    /// to be asked about when it is over.
    pub fn answer(&mut self) -> Vec<Away> {
        std::mem::take(&mut self.pending)
    }

    /// The watch ends at `at`, and an absence in progress with it. The next check
    /// starts afresh.
    pub fn stop(&mut self, at: Ms) {
        self.seen = None;
        self.end_absence(at);
    }

    /// Drops everything. True when there was an absence to drop.
    pub fn forget(&mut self) -> bool {
        let dropped = std::mem::take(self);
        dropped.since.is_some() || !dropped.pending.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const M: Ms = 60_000;
    const LIMIT: Ms = 10 * M;

    /// Checks at `at` minutes, `idle` minutes after the last input.
    fn check(w: &mut IdleWatch, at: Ms, idle: Ms, focusing: bool) -> bool {
        w.check(idle * M, LIMIT, at * M, focusing)
    }

    fn away(from: Ms, to: Ms) -> Away {
        Away {
            from_ms: from * M,
            to_ms: to * M,
        }
    }

    #[test]
    fn nothing_is_asked_while_input_stays_away() {
        let mut w = IdleWatch::default();
        assert!(!check(&mut w, 20, 5, true));
        // That it began is worth saving.
        assert!(check(&mut w, 25, 10, true));
        assert!(w.in_progress());
        assert!(!check(&mut w, 34, 19, true));
        assert!(w.pending().is_empty());
    }

    #[test]
    fn coming_back_asks_once() {
        let mut w = IdleWatch::default();
        check(&mut w, 30, 12, true);
        assert!(check(&mut w, 32, 1, true));
        assert_eq!(w.pending(), [away(18, 31)]);
        assert!(!w.in_progress());
        assert!(!check(&mut w, 33, 0, true));
        assert_eq!(w.answer(), [away(18, 31)]);
        assert!(w.answer().is_empty());
    }

    #[test]
    fn a_short_pause_is_not_worth_a_question() {
        let mut w = IdleWatch::default();
        assert!(!check(&mut w, 30, 9, true));
        assert!(!check(&mut w, 31, 0, true));
        assert!(w.pending().is_empty());
    }

    #[test]
    fn a_second_absence_is_kept_apart_from_the_first() {
        let mut w = IdleWatch::default();
        check(&mut w, 30, 12, true);
        for minute in 31..=130 {
            check(&mut w, minute, (minute - 120).max(0), true);
        }
        assert_eq!(w.pending(), [away(18, 31)]);
        assert!(check(&mut w, 140, 0, true));
        assert_eq!(w.pending(), [away(18, 31), away(120, 140)]);
    }

    #[test]
    fn an_absence_goes_on_after_the_phase_until_input_returns() {
        let mut w = IdleWatch::default();
        check(&mut w, 20, 12, true);
        assert!(!check(&mut w, 25, 17, false));
        assert!(!check(&mut w, 30, 22, true));
        assert!(!check(&mut w, 39, 31, false));
        assert!(check(&mut w, 40, 0, false));
        assert_eq!(w.pending(), [away(8, 40)]);
    }

    #[test]
    fn an_absence_can_reach_the_limit_just_as_the_phase_ends() {
        let mut w = IdleWatch::default();
        check(&mut w, 24, 9, true);
        check(&mut w, 25, 10, false);
        assert!(check(&mut w, 40, 0, false));
        assert_eq!(w.pending(), [away(15, 40)]);
    }

    #[test]
    fn an_open_question_outlives_the_focus_phase() {
        let mut w = IdleWatch::default();
        check(&mut w, 20, 12, true);
        check(&mut w, 21, 0, true);
        check(&mut w, 25, 0, false);
        check(&mut w, 60, 30, false);
        assert_eq!(w.pending(), [away(8, 21)]);
    }

    #[test]
    fn an_answer_is_only_about_the_absence_that_was_asked_about() {
        let mut w = IdleWatch::default();
        check(&mut w, 30, 12, true);
        for minute in 31..=180 {
            check(&mut w, minute, (minute - 120).max(0), true);
        }
        assert_eq!(w.answer(), [away(18, 31)]);
        assert!(check(&mut w, 181, 0, true));
        assert_eq!(w.answer(), [away(120, 181)]);
    }

    fn restarted(w: &IdleWatch) -> IdleWatch {
        serde_json::from_str(&serde_json::to_string(w).unwrap()).unwrap()
    }

    #[test]
    fn an_absence_is_asked_about_after_a_restart() {
        // The app closed or crashed at 90 with an open question and nobody there.
        let mut w = IdleWatch::default();
        check(&mut w, 30, 12, true);
        for minute in 31..=90 {
            check(&mut w, minute, (minute - 70).max(0), true);
        }
        let mut w = restarted(&w);
        w.stop(90 * M);
        assert!(!check(&mut w, 600, 0, false));
        assert_eq!(w.pending(), [away(18, 31), away(70, 90)]);
        assert_eq!(restarted(&w).answer(), [away(18, 31), away(70, 90)]);
    }

    #[test]
    fn time_while_the_app_was_closed_is_no_absence() {
        let mut w = IdleWatch::default();
        check(&mut w, 30, 0, true);
        let mut w = restarted(&w);
        assert!(!check(&mut w, 600, 0, true));
    }

    #[test]
    fn an_absence_that_was_stopped_is_not_noticed_again() {
        let mut w = IdleWatch::default();
        check(&mut w, 30, 12, true);
        w.stop(30 * M);
        assert!(!check(&mut w, 31, 13, false));
        assert!(!check(&mut w, 32, 0, false));
        assert_eq!(w.pending(), [away(18, 30)]);
    }

    #[test]
    fn a_gap_between_checks_is_an_absence_from_the_last_input_before_it() {
        // The computer slept from minute 60 to 540, and a key press woke it.
        let mut w = IdleWatch::default();
        assert!(!check(&mut w, 60, 5, true));
        assert!(check(&mut w, 540, 0, true));
        assert_eq!(w.pending(), [away(55, 540)]);

        // The same with nobody there yet when it wakes.
        let mut w = IdleWatch::default();
        check(&mut w, 60, 5, true);
        assert!(check(&mut w, 540, 485, true));
        assert!(check(&mut w, 545, 0, true));
        assert_eq!(w.pending(), [away(55, 545)]);
    }

    #[test]
    fn sleep_adds_to_the_time_away_before_it() {
        // Last input at 5; asleep from `sleep` until the key press at `wake`.
        for (limit, sleep, wake) in [(10, 10, 19), (10, 14, 23), (60, 35, 90)] {
            let mut w = IdleWatch::default();
            assert!(!w.check((sleep - 5) * M, limit * M, sleep * M, true));
            assert!(w.check(0, limit * M, wake * M, true));
            assert_eq!(w.pending(), [away(5, wake)]);
        }

        // Not enough together.
        let mut w = IdleWatch::default();
        check(&mut w, 10, 5, true);
        assert!(!check(&mut w, 14, 0, true));
        assert!(w.pending().is_empty());
    }

    #[test]
    fn a_gap_counts_when_the_phase_ended_during_it() {
        let mut w = IdleWatch::default();
        check(&mut w, 10, 0, true);
        assert!(check(&mut w, 540, 0, false));
        assert_eq!(w.pending(), [away(10, 540)]);
    }

    #[test]
    fn absence_outside_focus_is_nobodys_business() {
        let mut w = IdleWatch::default();
        assert!(!check(&mut w, 10, 0, true));
        assert!(!check(&mut w, 11, 0, false));
        assert!(!check(&mut w, 40, 29, false));
        assert!(!w.in_progress());
        assert!(!check(&mut w, 300, 0, false));
        // Nor does the time before a phase count as a gap in it.
        assert!(!check(&mut w, 600, 0, true));
        assert!(w.pending().is_empty());
    }

    #[test]
    fn a_watch_that_was_off_starts_afresh() {
        let mut w = IdleWatch::default();
        check(&mut w, 10, 0, true);
        assert!(!w.forget());
        assert!(!check(&mut w, 300, 0, true));

        check(&mut w, 320, 15, true);
        assert!(w.forget());
        assert!(!check(&mut w, 330, 0, true));
        assert!(w.pending().is_empty());
    }

    #[test]
    fn a_clock_set_back_never_ends_an_absence_before_its_start() {
        let mut w = IdleWatch::default();
        check(&mut w, 100, 12, true);
        check(&mut w, 41, 0, true);
        assert_eq!(w.pending(), [away(88, 88)]);

        let mut w = IdleWatch::default();
        check(&mut w, 100, 12, true);
        w.stop(41 * M);
        assert_eq!(w.pending(), [away(88, 88)]);
    }
}
