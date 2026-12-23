use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};

use crate::idle::IdleWatch;
use crate::model::{Away, Deadline, Id, Ms, Note, Session, Settings, Task, TimerState};

pub const VERSION: u32 = 1;

const MAX_TEXT: usize = 200;

const STATE_FILE: &str = "state.json";
const SESSIONS_FILE: &str = "sessions.jsonl";
const AWAY_FILE: &str = "away.jsonl";
const DONE_FILE: &str = "done.jsonl";
const ALIVE_FILE: &str = "alive";
const LOCK_FILE: &str = "lock";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Persisted {
    pub version: u32,
    pub settings: Settings,
    pub timer: TimerState,
    pub idle: IdleWatch,
    pub tasks: Vec<Task>,
    pub deadlines: Vec<Deadline>,
    pub notes: Vec<Note>,
    /// The task the timer was on when it was taken off the list. Time can still be
    /// logged under it, also after a restart.
    pub removed: Option<Task>,
    pub next_id: Id,
}

impl Default for Persisted {
    fn default() -> Self {
        Self {
            version: VERSION,
            settings: Settings::default(),
            timer: TimerState::default(),
            idle: IdleWatch::default(),
            tasks: Vec::new(),
            deadlines: Vec::new(),
            notes: Vec::new(),
            removed: None,
            next_id: 1,
        }
    }
}

impl Persisted {
    pub fn fresh_id(&mut self) -> Id {
        let id = self.next_id;
        self.next_id += 1;
        id
    }

    /// Takes a task off the list. `picked` is the one the timer is on.
    pub fn remove_task(&mut self, id: Id, picked: Option<Id>) {
        if let Some(at) = self.tasks.iter().position(|t| t.id == id) {
            let task = self.tasks.remove(at);
            if picked == Some(id) {
                self.removed = Some(task);
            }
        }
    }

    /// Puts a removed task back as it was, at its old place in the list.
    pub fn restore_task(&mut self, mut task: Task, index: usize) {
        let Some(title) = clean(&task.title) else {
            return;
        };
        if self.tasks.iter().any(|t| t.id == task.id) {
            return;
        }
        task.title = title;
        task.subject = task.subject.as_deref().and_then(clean);
        self.tasks.insert(index.min(self.tasks.len()), task);
    }

    pub fn restore_deadline(&mut self, mut deadline: Deadline) {
        let Some(title) = clean(&deadline.title) else {
            return;
        };
        if self.deadlines.iter().any(|d| d.id == deadline.id) {
            return;
        }
        deadline.title = title;
        self.deadlines.push(deadline);
        self.deadlines.sort_by_key(|d| d.at_ms);
    }
}

/// Trims and caps a text from the UI; None when nothing is left of it.
pub fn clean(text: &str) -> Option<String> {
    let text: String = text.trim().chars().take(MAX_TEXT).collect();
    (!text.is_empty()).then_some(text)
}

pub struct Loaded {
    pub state: Persisted,
    /// Set when state.json existed but could not be parsed; holds the backup file's path.
    pub recovered_from: Option<PathBuf>,
}

/// Claims the folder for one copy of the app: each copy saves its whole state, so
/// two would overwrite each other. None when another copy has it. The claim lasts
/// as long as the file is open.
pub fn claim(dir: &Path) -> io::Result<Option<File>> {
    let file = File::create(dir.join(LOCK_FILE))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(e)) => Err(e),
    }
}

/// Only a missing file counts as a first start. One that is there but can't be
/// read or set aside is an error, because the next save would overwrite it.
pub fn load_state(dir: &Path) -> io::Result<Loaded> {
    let path = dir.join(STATE_FILE);
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Ok(Loaded {
                state: Persisted::default(),
                recovered_from: None,
            })
        }
        Err(e) => return Err(e),
    };
    if let Ok(mut state) = parse_state(&bytes) {
        state.version = state.version.max(VERSION);
        state.settings = state.settings.sanitized();
        return Ok(Loaded {
            state,
            recovered_from: None,
        });
    }
    let backup = (1..)
        .map(|n| dir.join(format!("{STATE_FILE}.corrupt-{n}")))
        .find(|p| !p.exists())
        .expect("unbounded range");
    fs::rename(&path, &backup)?;
    Ok(Loaded {
        state: Persisted::default(),
        recovered_from: Some(backup),
    })
}

fn parse_state(bytes: &[u8]) -> serde_json::Result<Persisted> {
    let mut state: Value = serde_json::from_slice(bytes)?;
    // A newer version can have saved a sound or a theme this one doesn't know.
    if let Some(settings) = state.get_mut("settings").and_then(Value::as_object_mut) {
        settings.retain(|key, value| Settings::deserialize(json!({ key: value })).is_ok());
    }
    serde_json::from_value(state)
}

pub fn save_state(dir: &Path, state: &Persisted) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!("{STATE_FILE}.tmp"));
    let mut file = File::create(&tmp)?;
    file.write_all(&serde_json::to_vec_pretty(state)?)?;
    file.flush()?;
    file.sync_all()?;
    drop(file);
    fs::rename(&tmp, dir.join(STATE_FILE))
}

pub(crate) fn append_session(dir: &Path, session: &Session) -> io::Result<()> {
    append_line(dir, SESSIONS_FILE, session)
}

/// The sessions as they were written, with the time from `load_away` still in them.
pub fn load_sessions(dir: &Path) -> io::Result<Vec<Session>> {
    load_lines(dir, SESSIONS_FILE)
}

pub(crate) fn append_away(dir: &Path, away: &Away) -> io::Result<()> {
    append_line(dir, AWAY_FILE, away)
}

/// Time that turned out not to be study.
pub fn load_away(dir: &Path) -> io::Result<Vec<Away>> {
    load_lines(dir, AWAY_FILE)
}

/// Archives a finished task that is leaving the list.
pub fn append_done(dir: &Path, task: &Task) -> io::Result<()> {
    append_line(dir, DONE_FILE, task)
}

pub fn load_done(dir: &Path) -> io::Result<Vec<Task>> {
    let mut tasks: Vec<Task> = Vec::new();
    for task in load_lines::<Task>(dir, DONE_FILE)? {
        // Written twice when the app stops before the shortened list is saved.
        if !tasks.contains(&task) {
            tasks.push(task);
        }
    }
    Ok(tasks)
}

/// Leaves a mark that the app was still running at `now`.
pub fn save_alive(dir: &Path, now: Ms) -> io::Result<()> {
    let mut file = File::create(dir.join(ALIVE_FILE))?;
    file.write_all(now.to_string().as_bytes())?;
    file.sync_all()
}

/// Reads the mark and removes it, so that one crash is not made good twice.
pub fn take_alive(dir: &Path) -> io::Result<Option<Ms>> {
    let path = dir.join(ALIVE_FILE);
    let mark = match fs::read(&path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        read => read?,
    };
    let _ = fs::remove_file(path);
    Ok(serde_json::from_slice(&mark).ok())
}

fn append_line<T: Serialize>(dir: &Path, file: &str, value: &T) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let mut file = OpenOptions::new()
        .read(true)
        .append(true)
        .create(true)
        .open(dir.join(file))?;

    let mut line = serde_json::to_vec(value)?;
    line.push(b'\n');
    // A crash can leave a last line without its newline; start on a fresh line so
    // the new entry is not glued onto the broken one.
    if file.metadata()?.len() > 0 {
        let mut last = [0u8; 1];
        file.seek(SeekFrom::End(-1))?;
        file.read_exact(&mut last)?;
        if last[0] != b'\n' {
            line.insert(0, b'\n');
        }
    }
    file.write_all(&line)
}

fn load_lines<T: DeserializeOwned>(dir: &Path, file: &str) -> io::Result<Vec<T>> {
    let bytes = match fs::read(dir.join(file)) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Vec::new(),
        read => read?,
    };
    Ok(bytes
        .split(|b| *b == b'\n')
        .filter_map(|line| serde_json::from_slice(line).ok())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Phase, Status};
    use tempfile::tempdir;

    fn session(start: i64) -> Session {
        Session {
            start_ms: start,
            end_ms: start + 1000,
            task_id: Some(2),
            task: Some("Chapter 3".into()),
            subject: Some("Math".into()),
        }
    }

    #[test]
    fn defaults_start_ids_at_one() {
        let mut p = Persisted::default();
        assert_eq!(p.version, VERSION);
        assert_eq!(p.fresh_id(), 1);
        assert_eq!(p.fresh_id(), 2);
        assert_eq!(p.next_id, 3);
    }

    #[test]
    fn a_folder_is_claimed_once_at_a_time() {
        let dir = tempdir().unwrap();
        let other = tempdir().unwrap();
        let claimed = claim(dir.path()).unwrap();
        assert!(claimed.is_some());
        assert!(claim(dir.path()).unwrap().is_none());
        assert!(claim(other.path()).unwrap().is_some());
        drop(claimed);
        assert!(claim(dir.path()).unwrap().is_some());
        assert!(claim(&dir.path().join("nope")).is_err());
    }

    fn task(id: Id, title: &str) -> Task {
        Task {
            id,
            title: title.into(),
            subject: None,
            done: false,
            done_at_ms: None,
        }
    }

    #[test]
    fn a_removed_task_keeps_its_name_for_the_timer_across_a_restart() {
        let dir = tempdir().unwrap();
        let mut p = Persisted {
            tasks: vec![task(1, "a"), task(2, "b"), task(3, "c")],
            ..Persisted::default()
        };
        p.remove_task(2, Some(2));
        p.remove_task(3, Some(2));
        p.remove_task(4, Some(4));
        save_state(dir.path(), &p).unwrap();
        let loaded = load_state(dir.path()).unwrap().state;
        assert_eq!(loaded.tasks, [task(1, "a")]);
        assert_eq!(loaded.removed, Some(task(2, "b")));
    }

    #[test]
    fn a_restored_task_is_the_same_one_at_the_same_place() {
        let mut p = Persisted::default();
        let done = Task {
            subject: Some("Fizik II".into()),
            done: true,
            done_at_ms: Some(5),
            ..task(2, "özet")
        };
        p.tasks = vec![task(1, "a"), done.clone(), task(3, "c")];
        let before = p.clone();
        p.tasks.remove(1);
        p.restore_task(done.clone(), 1);
        assert_eq!(p, before);
        // A second undo of the same removal, or one that comes after the list got shorter.
        p.restore_task(done.clone(), 0);
        assert_eq!(p, before);
        p.tasks.clear();
        p.restore_task(done.clone(), 1);
        assert_eq!(p.tasks, [done]);
    }

    #[test]
    fn a_restored_exam_keeps_the_hours_studied_for_it() {
        const H: Ms = 3_600_000;
        let exam = |id, title: &str, at_ms| Deadline {
            id,
            title: title.into(),
            at_ms,
            target_hours: Some(20.0),
            created_at_ms: 0,
        };
        let physics = exam(1, "Fizik II", 100 * H);
        let mut p = Persisted {
            deadlines: vec![physics.clone(), exam(2, "Kimya", 200 * H)],
            ..Persisted::default()
        };
        let log = [Session {
            end_ms: 14 * H,
            subject: Some("Fizik II".into()),
            ..session(H)
        }];
        let pace = |p: &Persisted| crate::stats::pace(&p.deadlines, &log, 20 * H, 0);
        let before = (p.clone(), pace(&p));
        assert_eq!(before.1[0].remaining_ms, 7 * H);

        p.deadlines.remove(0);
        p.restore_deadline(physics.clone());
        assert_eq!((p.clone(), pace(&p)), before);
        p.restore_deadline(physics);
        assert_eq!(p, before.0);
    }

    #[test]
    fn restored_texts_are_held_to_the_same_rules_as_new_ones() {
        let mut p = Persisted::default();
        let long = Task {
            subject: Some("  ".into()),
            ..task(1, &format!(" {}", "ş".repeat(300)))
        };
        p.restore_task(long, 0);
        p.restore_task(task(2, "  "), 0);
        assert_eq!(p.tasks, [task(1, &"ş".repeat(200))]);
        p.restore_deadline(Deadline {
            id: 3,
            title: " ".into(),
            at_ms: 1,
            target_hours: None,
            created_at_ms: 0,
        });
        assert!(p.deadlines.is_empty());
    }

    #[test]
    fn missing_dir_gives_defaults() {
        let dir = tempdir().unwrap();
        let loaded = load_state(&dir.path().join("nope")).unwrap();
        assert_eq!(loaded.state, Persisted::default());
        assert!(loaded.recovered_from.is_none());
        assert_eq!(load_sessions(&dir.path().join("nope")).unwrap(), []);
    }

    #[test]
    fn state_round_trips_and_creates_dir() {
        let dir = tempdir().unwrap();
        let sub = dir.path().join("a").join("b");
        let mut p = Persisted::default();
        p.settings.focus_min = 50;
        p.timer.phase = Phase::LongBreak;
        p.timer.status = Status::Paused;
        p.tasks.push(Task {
            id: 1,
            title: "x".into(),
            subject: None,
            done: true,
            done_at_ms: Some(5),
        });
        p.notes.push(Note {
            id: 2,
            text: "n".into(),
            at_ms: 9,
        });
        p.next_id = 10;
        p.idle.check(600_000, 600_000, 1_000_000, true);
        p.idle.stop(1_000_000);
        save_state(&sub, &p).unwrap();

        let loaded = load_state(&sub).unwrap();
        assert_eq!(loaded.state, p);
        assert!(loaded.recovered_from.is_none());
        assert!(!sub.join("state.json.tmp").exists());
    }

    #[test]
    fn save_overwrites_previous_state() {
        let dir = tempdir().unwrap();
        let mut p = Persisted::default();
        save_state(dir.path(), &p).unwrap();
        p.next_id = 42;
        save_state(dir.path(), &p).unwrap();
        assert_eq!(load_state(dir.path()).unwrap().state.next_id, 42);
    }

    #[test]
    fn corrupt_file_is_backed_up_and_next_one_gets_next_number() {
        let dir = tempdir().unwrap();
        let state = dir.path().join("state.json");

        fs::write(&state, "{ not json").unwrap();
        let first = load_state(dir.path()).unwrap();
        assert_eq!(first.state, Persisted::default());
        let b1 = first.recovered_from.unwrap();
        assert!(b1.ends_with("state.json.corrupt-1"));
        assert_eq!(fs::read_to_string(&b1).unwrap(), "{ not json");
        assert!(!state.exists());

        fs::write(&state, "also bad").unwrap();
        let second = load_state(dir.path()).unwrap();
        assert!(second
            .recovered_from
            .unwrap()
            .ends_with("state.json.corrupt-2"));
        assert!(b1.exists());
    }

    #[test]
    fn a_damaged_byte_is_backed_up_like_any_other_corrupt_file() {
        let dir = tempdir().unwrap();
        let bytes = b"{\"next_id\":42,\"extra\":\"\xff\"}";
        fs::write(dir.path().join("state.json"), bytes).unwrap();
        let backup = load_state(dir.path()).unwrap().recovered_from.unwrap();
        assert!(backup.ends_with("state.json.corrupt-1"));
        assert_eq!(fs::read(backup).unwrap(), bytes);
    }

    #[test]
    fn a_state_that_cannot_be_read_is_not_taken_for_a_missing_one() {
        let dir = tempdir().unwrap();
        fs::create_dir(dir.path().join("state.json")).unwrap();
        assert!(load_state(dir.path()).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn a_state_another_program_holds_is_left_alone() {
        use std::os::windows::fs::OpenOptionsExt;
        const SHARE_READ: u32 = 1;

        let dir = tempdir().unwrap();
        let path = dir.path().join("state.json");
        for (text, share) in [("{\"next_id\":42}", 0), ("{ not json", SHARE_READ)] {
            fs::write(&path, text).unwrap();
            let held = OpenOptions::new()
                .read(true)
                .share_mode(share)
                .open(&path)
                .unwrap();
            assert!(load_state(dir.path()).is_err(), "{text}");
            drop(held);
            assert_eq!(fs::read_to_string(&path).unwrap(), text);
        }
    }

    #[test]
    fn partial_json_takes_defaults_and_ignores_unknown_fields() {
        let dir = tempdir().unwrap();
        fs::write(
            dir.path().join("state.json"),
            r#"{"version":0,"next_id":7,"settings":{"focus_min":40,"future":true},"extra":1}"#,
        )
        .unwrap();
        let loaded = load_state(dir.path()).unwrap();
        assert!(loaded.recovered_from.is_none());
        let s = loaded.state;
        assert_eq!(s.version, VERSION);
        assert_eq!(s.next_id, 7);
        assert_eq!(s.settings.focus_min, 40);
        assert_eq!(
            s.settings.short_break_min,
            Settings::default().short_break_min
        );
        assert!(s.tasks.is_empty());
    }

    #[test]
    fn out_of_range_settings_in_the_file_are_pulled_back() {
        let dir = tempdir().unwrap();
        fs::write(
            dir.path().join("state.json"),
            r#"{"settings":{"volume":9.0,"day_start_hour":8,"day_end_hour":3,"idle_minutes":0}}"#,
        )
        .unwrap();
        let s = load_state(dir.path()).unwrap().state.settings;
        assert_eq!(s.volume, 1.0);
        assert_eq!((s.day_start_hour, s.day_end_hour), (8, 9));
        assert_eq!(s.idle_minutes, 1);
    }

    #[test]
    fn newer_version_loads_best_effort() {
        let dir = tempdir().unwrap();
        fs::write(
            dir.path().join("state.json"),
            r#"{"version":9,"next_id":3}"#,
        )
        .unwrap();
        let s = load_state(dir.path()).unwrap().state;
        assert_eq!(s.version, 9);
        assert_eq!(s.next_id, 3);
    }

    #[test]
    fn a_setting_with_an_unknown_value_is_the_only_thing_dropped() {
        let dir = tempdir().unwrap();
        fs::write(
            dir.path().join("state.json"),
            r#"{"next_id":3,"settings":{"focus_min":40,"sound":"whales"}}"#,
        )
        .unwrap();
        let loaded = load_state(dir.path()).unwrap();
        assert_eq!(loaded.recovered_from, None);
        assert_eq!(loaded.state.next_id, 3);
        assert_eq!(loaded.state.settings.focus_min, 40);
        assert_eq!(loaded.state.settings.sound, Settings::default().sound);
    }

    #[test]
    fn a_save_that_cannot_finish_leaves_the_last_one_readable() {
        let dir = tempdir().unwrap();
        let mut p = Persisted {
            next_id: 5,
            ..Persisted::default()
        };
        save_state(dir.path(), &p).unwrap();
        fs::create_dir(dir.path().join("state.json.tmp")).unwrap();
        p.next_id = 6;
        assert!(save_state(dir.path(), &p).is_err());
        assert_eq!(load_state(dir.path()).unwrap().state.next_id, 5);
    }

    #[test]
    fn leftover_tmp_file_does_not_break_loading_or_saving() {
        let dir = tempdir().unwrap();
        let mut p = Persisted {
            next_id: 5,
            ..Persisted::default()
        };
        save_state(dir.path(), &p).unwrap();
        fs::write(dir.path().join("state.json.tmp"), "{ half").unwrap();
        assert_eq!(load_state(dir.path()).unwrap().state.next_id, 5);
        p.next_id = 6;
        save_state(dir.path(), &p).unwrap();
        assert_eq!(load_state(dir.path()).unwrap().state.next_id, 6);
    }

    #[test]
    fn sessions_append_in_order() {
        let dir = tempdir().unwrap();
        let sub = dir.path().join("new");
        append_session(&sub, &session(1)).unwrap();
        append_session(&sub, &session(2)).unwrap();
        assert_eq!(load_sessions(&sub).unwrap(), vec![session(1), session(2)]);
    }

    #[test]
    fn a_log_that_cannot_be_read_is_not_taken_for_a_missing_one() {
        let dir = tempdir().unwrap();
        assert_eq!(load_sessions(dir.path()).unwrap(), []);
        assert_eq!(load_away(dir.path()).unwrap(), []);
        assert_eq!(load_done(dir.path()).unwrap(), []);
        for file in ["sessions.jsonl", "away.jsonl", "done.jsonl"] {
            fs::create_dir(dir.path().join(file)).unwrap();
        }
        assert!(load_sessions(dir.path()).is_err());
        assert!(load_away(dir.path()).is_err());
        assert!(load_done(dir.path()).is_err());
    }

    #[test]
    fn truncated_and_blank_lines_are_skipped() {
        let dir = tempdir().unwrap();
        append_session(dir.path(), &session(1)).unwrap();
        let path = dir.path().join("sessions.jsonl");
        let mut f = OpenOptions::new().append(true).open(&path).unwrap();
        f.write_all(b"\n   \nnot json\n{\"start_ms\":5,\"end_")
            .unwrap();
        drop(f);
        assert_eq!(load_sessions(dir.path()).unwrap(), vec![session(1)]);
    }

    #[test]
    fn append_after_a_truncated_line_starts_a_new_line() {
        let dir = tempdir().unwrap();
        append_session(dir.path(), &session(1)).unwrap();
        let path = dir.path().join("sessions.jsonl");
        let mut f = OpenOptions::new().append(true).open(&path).unwrap();
        f.write_all(b"{\"start_ms\":5,\"end_").unwrap();
        drop(f);
        append_session(dir.path(), &session(3)).unwrap();
        assert_eq!(
            load_sessions(dir.path()).unwrap(),
            vec![session(1), session(3)]
        );
    }

    #[test]
    fn a_line_cut_inside_a_letter_hides_only_itself() {
        let dir = tempdir().unwrap();
        append_session(dir.path(), &session(1)).unwrap();
        let line = r#"{"start_ms":5,"end_ms":6,"subject":"Işık"}"#;
        let cut = line.find('ş').unwrap() + 1;
        let path = dir.path().join("sessions.jsonl");
        let mut f = OpenOptions::new().append(true).open(&path).unwrap();
        f.write_all(&line.as_bytes()[..cut]).unwrap();
        drop(f);
        append_session(dir.path(), &session(3)).unwrap();
        append_session(dir.path(), &session(4)).unwrap();
        assert_eq!(
            load_sessions(dir.path()).unwrap(),
            [session(1), session(3), session(4)]
        );
    }

    #[test]
    fn session_lines_with_missing_optional_fields_load() {
        let dir = tempdir().unwrap();
        fs::write(
            dir.path().join("sessions.jsonl"),
            "{\"start_ms\":1,\"end_ms\":2}\n",
        )
        .unwrap();
        let got = load_sessions(dir.path()).unwrap();
        assert_eq!(
            got,
            vec![Session {
                start_ms: 1,
                end_ms: 2,
                task_id: None,
                task: None,
                subject: None
            }]
        );
    }

    #[test]
    fn the_sign_of_life_is_read_once() {
        let dir = tempdir().unwrap();
        assert_eq!(take_alive(dir.path()).unwrap(), None);
        save_alive(dir.path(), 1_000).unwrap();
        save_alive(dir.path(), 61_000).unwrap();
        assert_eq!(take_alive(dir.path()).unwrap(), Some(61_000));
        assert_eq!(take_alive(dir.path()).unwrap(), None);
    }

    #[test]
    fn a_damaged_mark_counts_as_none() {
        let dir = tempdir().unwrap();
        for mark in [&b""[..], b"\0\0\0\0", b"\xff\xfe"] {
            fs::write(dir.path().join("alive"), mark).unwrap();
            assert_eq!(take_alive(dir.path()).unwrap(), None);
            assert!(!dir.path().join("alive").exists());
        }
    }

    #[test]
    fn a_mark_that_cannot_be_read_is_not_taken_for_a_missing_one() {
        let dir = tempdir().unwrap();
        fs::create_dir(dir.path().join("alive")).unwrap();
        assert!(take_alive(dir.path()).is_err());
    }

    #[test]
    fn finished_tasks_are_kept_once_each() {
        let dir = tempdir().unwrap();
        let done = |id, at| Task {
            id,
            title: "özet".into(),
            subject: Some("Olasılık".into()),
            done: true,
            done_at_ms: Some(at),
        };
        assert!(load_done(dir.path()).unwrap().is_empty());
        append_done(dir.path(), &done(1, 10)).unwrap();
        append_done(dir.path(), &done(2, 20)).unwrap();
        // The app can stop after writing the history and before saving the
        // list, and then archives the same task again on the next start.
        append_done(dir.path(), &done(1, 10)).unwrap();
        assert_eq!(load_done(dir.path()).unwrap(), [done(1, 10), done(2, 20)]);
    }
}
