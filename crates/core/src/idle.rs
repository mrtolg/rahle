use crate::model::Ms;

/// Notices long stretches without input, and asks about them once input returns.
#[derive(Default, Debug)]
pub struct IdleWatch {
    since: Option<Ms>,
    asked: bool,
}

impl IdleWatch {
    /// Takes the time since the last input. True when it is time to ask.
    pub fn check(&mut self, idle_ms: Ms, threshold_ms: Ms, now: Ms) -> bool {
        if idle_ms >= threshold_ms {
            self.since.get_or_insert(now - idle_ms);
            return false;
        }
        let ask = self.since.is_some() && !self.asked;
        self.asked |= ask;
        ask
    }

    /// Forgets the absence and returns when it began.
    pub fn settle(&mut self) -> Option<Ms> {
        self.asked = false;
        self.since.take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const M: Ms = 60_000;
    const LIMIT: Ms = 10 * M;

    #[test]
    fn nothing_is_asked_while_input_stays_away() {
        let mut w = IdleWatch::default();
        assert!(!w.check(5 * M, LIMIT, 20 * M));
        assert!(!w.check(10 * M, LIMIT, 25 * M));
        assert!(!w.check(20 * M, LIMIT, 35 * M));
    }

    #[test]
    fn coming_back_asks_once() {
        let mut w = IdleWatch::default();
        w.check(12 * M, LIMIT, 30 * M);
        assert!(w.check(0, LIMIT, 31 * M));
        assert!(!w.check(0, LIMIT, 32 * M));
    }

    #[test]
    fn a_short_pause_is_not_worth_a_question() {
        let mut w = IdleWatch::default();
        assert!(!w.check(9 * M, LIMIT, 30 * M));
        assert!(!w.check(0, LIMIT, 31 * M));
        assert_eq!(w.settle(), None);
    }

    #[test]
    fn the_start_is_kept_until_the_question_is_answered() {
        let mut w = IdleWatch::default();
        w.check(12 * M, LIMIT, 30 * M);
        w.check(0, LIMIT, 31 * M);
        // The answer can take a while, or the person leaves again without giving one.
        w.check(M, LIMIT, 35 * M);
        w.check(11 * M, LIMIT, 50 * M);
        assert_eq!(w.settle(), Some(18 * M));
    }

    #[test]
    fn the_next_absence_is_asked_about_again() {
        let mut w = IdleWatch::default();
        w.check(12 * M, LIMIT, 30 * M);
        w.check(0, LIMIT, 31 * M);
        w.settle();
        w.check(10 * M, LIMIT, 60 * M);
        assert!(w.check(0, LIMIT, 61 * M));
        assert_eq!(w.settle(), Some(50 * M));
    }
}
