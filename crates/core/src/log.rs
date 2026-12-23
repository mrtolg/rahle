use std::collections::VecDeque;
use std::io;
use std::path::PathBuf;

use crate::model::{Away, Session};
use crate::sessions::without;
use crate::store::{append_away, append_session};

enum Entry {
    Session(Session),
    Away(Away),
}

/// The study log and its two files. Nothing in the files is ever rewritten: time
/// that was not study is noted beside the sessions and cut out of them here.
pub struct StudyLog {
    dir: PathBuf,
    /// Without the time in `away`.
    sessions: Vec<Session>,
    away: Vec<Away>,
    /// What the files don't have yet, oldest first.
    unwritten: VecDeque<Entry>,
}

impl StudyLog {
    /// Takes what `store::load_sessions` and `store::load_away` read from `dir`.
    pub fn new(dir: PathBuf, sessions: Vec<Session>, away: Vec<Away>) -> Self {
        Self {
            dir,
            sessions: without(sessions, &away),
            away,
            unwritten: VecDeque::new(),
        }
    }

    pub fn sessions(&self) -> &[Session] {
        &self.sessions
    }

    pub fn add(&mut self, session: Session) {
        for part in without(vec![session], &self.away) {
            self.unwritten.push_back(Entry::Session(part.clone()));
            self.sessions.push(part);
        }
    }

    /// Adds a stretch that a crash cut off. The log can have some of it already,
    /// when only the timer's state could not be saved.
    pub fn recover(&mut self, stretch: Session) {
        let logged: Vec<Away> = self
            .sessions
            .iter()
            .map(|s| Away {
                from_ms: s.start_ms,
                to_ms: s.end_ms,
            })
            .collect();
        for part in without(vec![stretch], &logged) {
            self.add(part);
        }
    }

    /// Takes time out that turned out not to be study.
    pub fn take_out(&mut self, away: &[Away]) {
        self.sessions = without(std::mem::take(&mut self.sessions), away);
        self.away.extend(away);
        self.unwritten.extend(away.iter().copied().map(Entry::Away));
    }

    /// Writes what the files don't have yet. After an error the rest waits for the
    /// next call.
    pub fn write(&mut self) -> io::Result<()> {
        while let Some(entry) = self.unwritten.front() {
            match entry {
                Entry::Session(session) => append_session(&self.dir, session)?,
                Entry::Away(away) => append_away(&self.dir, away)?,
            }
            self.unwritten.pop_front();
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Ms;
    use crate::store::{load_away, load_sessions};
    use std::fs;
    use std::path::Path;
    use tempfile::tempdir;

    const M: Ms = 60_000;

    fn session(from: Ms, to: Ms) -> Session {
        Session {
            start_ms: from * M,
            end_ms: to * M,
            task_id: None,
            task: None,
            subject: None,
        }
    }

    fn away(from: Ms, to: Ms) -> Away {
        Away {
            from_ms: from * M,
            to_ms: to * M,
        }
    }

    fn load(dir: &Path) -> StudyLog {
        let sessions = load_sessions(dir).unwrap();
        StudyLog::new(dir.to_path_buf(), sessions, load_away(dir).unwrap())
    }

    fn spans(log: &StudyLog) -> Vec<(Ms, Ms)> {
        log.sessions()
            .iter()
            .map(|s| (s.start_ms / M, s.end_ms / M))
            .collect()
    }

    #[test]
    fn time_away_is_cut_from_the_log_without_rewriting_it() {
        let dir = tempdir().unwrap();
        let mut log = load(dir.path());
        log.add(session(0, 60));
        log.write().unwrap();
        let written = fs::read(dir.path().join("sessions.jsonl")).unwrap();
        log.take_out(&[away(10, 20), away(50, 70)]);
        log.write().unwrap();

        let cut = [(0, 10), (20, 50)];
        assert_eq!(spans(&log), cut);
        assert_eq!(spans(&load(dir.path())), cut);
        assert_eq!(
            fs::read(dir.path().join("sessions.jsonl")).unwrap(),
            written
        );
    }

    #[test]
    fn what_could_not_be_written_waits_for_the_next_try() {
        for blocked in ["sessions.jsonl", "away.jsonl"] {
            let dir = tempdir().unwrap();
            let file = dir.path().join(blocked);
            fs::create_dir(&file).unwrap();

            let mut log = StudyLog::new(dir.path().to_path_buf(), Vec::new(), Vec::new());
            log.add(session(0, 60));
            log.take_out(&[away(10, 20)]);
            assert!(log.write().is_err(), "{blocked}");
            log.add(session(70, 80));
            log.take_out(&[away(75, 80)]);
            assert!(log.write().is_err(), "{blocked}");
            let logged = [(0, 10), (20, 60), (70, 75)];
            assert_eq!(spans(&log), logged);

            fs::remove_dir(&file).unwrap();
            log.write().unwrap();
            log.write().unwrap();
            assert_eq!(spans(&load(dir.path())), logged, "{blocked}");
            assert_eq!(load_sessions(dir.path()).unwrap().len(), 2);
            assert_eq!(load_away(dir.path()).unwrap().len(), 2);
        }
    }

    #[test]
    fn a_recovered_stretch_adds_only_what_the_log_does_not_have() {
        type Spans = &'static [(Ms, Ms)];
        let cases: [(Spans, (Ms, Ms), Spans); 5] = [
            (&[], (0, 60), &[(0, 60)]),
            // The pause or the end of the phase was logged, but not saved.
            (&[(0, 60)], (0, 60), &[(0, 60)]),
            (&[(0, 25)], (0, 24), &[(0, 25)]),
            // So was the first half under another task.
            (&[(0, 30)], (0, 50), &[(0, 30), (30, 50)]),
            // Logged while the clock was wrong.
            (&[(500, 510)], (0, 50), &[(500, 510), (0, 50)]),
        ];
        for (logged, (from, to), expected) in cases {
            let dir = tempdir().unwrap();
            let mut log = load(dir.path());
            for &(from, to) in logged {
                log.add(session(from, to));
            }
            log.recover(session(from, to));
            log.write().unwrap();
            assert_eq!(spans(&log), expected);
            assert_eq!(spans(&load(dir.path())), expected);
        }
    }

    #[test]
    fn a_recovered_stretch_does_not_bring_back_time_that_was_taken_out() {
        let dir = tempdir().unwrap();
        let mut log = load(dir.path());
        log.add(session(0, 60));
        log.take_out(&[away(20, 30)]);
        log.recover(session(0, 60));
        assert_eq!(spans(&log), [(0, 20), (30, 60)]);
    }
}
