//! Shared data types. These serialize to the JSON the UI receives, so field
//! names and enum spellings here are the Rust <-> UI contract.

use serde::{Deserialize, Serialize};

/// Unix time in milliseconds, UTC.
pub type Ms = i64;
pub type Id = u64;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    #[default]
    Focus,
    ShortBreak,
    LongBreak,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    /// The phase has not been started yet; `start` begins it.
    #[default]
    Idle,
    Running,
    Paused,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum TimerMode {
    /// Fixed-length focus phases that count down.
    #[default]
    Pomodoro,
    /// Focus counts up with no end; the break is a fifth of the time worked.
    Flow,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug, Default)]
#[serde(default)]
pub struct TimerState {
    pub phase: Phase,
    pub status: Status,
    /// Mode the current phase was started in. A settings change applies from
    /// the next phase.
    pub mode: TimerMode,
    /// Set while a countdown phase is running.
    pub ends_at_ms: Option<Ms>,
    /// Time left in a paused countdown phase. None for one that waits to be
    /// started: its length is still up to the settings.
    pub remaining_ms: Option<Ms>,
    /// Start of the current running stretch; None unless running.
    pub segment_started_at_ms: Option<Ms>,
    /// When the phase was started; None while it waits.
    pub phase_started_at_ms: Option<Ms>,
    /// Time already run in this phase before the current stretch.
    pub elapsed_ms: Ms,
    /// Focus phases completed since the last long break or reset.
    pub cycle: u32,
    pub task_id: Option<Id>,
}

/// One uninterrupted stretch of focus. A pause ends a session and resuming
/// starts another.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Session {
    pub start_ms: Ms,
    pub end_ms: Ms,
    #[serde(default)]
    pub task_id: Option<Id>,
    /// The task's title when the time was logged. Tasks leave the list, the
    /// history has to go on naming them.
    #[serde(default)]
    pub task: Option<String>,
    #[serde(default)]
    pub subject: Option<String>,
}

/// A stretch without keyboard or mouse input.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub struct Away {
    pub from_ms: Ms,
    pub to_ms: Ms,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Task {
    pub id: Id,
    pub title: String,
    /// Matched against `Deadline::title` (case-insensitive) for pacing.
    #[serde(default)]
    pub subject: Option<String>,
    #[serde(default)]
    pub done: bool,
    #[serde(default)]
    pub done_at_ms: Option<Ms>,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Deadline {
    pub id: Id,
    pub title: String,
    pub at_ms: Ms,
    /// Total hours the user wants to study for this before `at_ms`.
    #[serde(default)]
    pub target_hours: Option<f64>,
    pub created_at_ms: Ms,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Note {
    pub id: Id,
    pub text: String,
    pub at_ms: Ms,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum SoundKind {
    #[default]
    Off,
    Rain,
    Fire,
    Stream,
    Waves,
    Wind,
    Birds,
    Night,
    Cafe,
    Train,
    Brown,
    Pink,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum WindowMode {
    #[default]
    Board,
    Mini,
}

/// How the large display draws its digits.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum ClockFace {
    #[default]
    Plain,
    /// Split-flap cards.
    Flip,
    /// Digits that roll like an odometer.
    Roll,
    /// The time written out in words.
    Words,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum Theme {
    /// Follow the operating system.
    #[default]
    System,
    Light,
    Dark,
}

/// The colour of the focus phase. Each one brings its own break colour.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum Accent {
    #[default]
    Amber,
    Blue,
    Teal,
    Green,
    Purple,
    Graphite,
}

/// When the board shows the task and exam lists.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum ListsMode {
    Always,
    /// Hidden while the timer is running, in a focus phase or a break.
    #[default]
    Idle,
    Hidden,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct Settings {
    pub timer_mode: TimerMode,
    pub focus_min: u32,
    pub short_break_min: u32,
    pub long_break_min: u32,
    /// A long break follows every this many focus phases.
    pub long_every: u32,
    /// Start the next phase without waiting for the user.
    pub auto_advance: bool,
    pub hour24: bool,
    pub show_seconds: bool,
    pub clock_face: ClockFace,
    /// While a phase is running or paused, the large display shows the timer
    /// instead of the time of day.
    pub hero_timer: bool,
    /// While a focus phase runs, the board shows only the large display.
    pub quiet_focus: bool,
    pub theme: Theme,
    pub accent: Accent,
    pub lists: ListsMode,
    pub sound: SoundKind,
    /// 0.0 to 1.0
    pub volume: f64,
    pub duck_on_break: bool,
    pub chime: bool,
    pub notify: bool,
    pub idle_check: bool,
    pub idle_minutes: u32,
    pub night_dim: bool,
    pub break_scene: bool,
    /// Comment on the study log, at breaks and in the history.
    pub remarks: bool,
    pub autostart: bool,
    pub window_mode: WindowMode,
    /// Local hours the day line spans, e.g. 7 to 24.
    pub day_start_hour: u32,
    pub day_end_hour: u32,
    /// False until the first-run setup has been finished or skipped.
    pub setup_done: bool,
}

impl Settings {
    /// Pulls every number into the range the app can work with. Settings come
    /// from the UI and from files on disk, so neither is trusted.
    pub fn sanitized(mut self) -> Self {
        self.focus_min = self.focus_min.clamp(1, 180);
        self.short_break_min = self.short_break_min.clamp(1, 60);
        self.long_break_min = self.long_break_min.clamp(1, 120);
        self.long_every = self.long_every.clamp(1, 12);
        self.idle_minutes = self.idle_minutes.clamp(1, 120);
        self.volume = if self.volume.is_finite() {
            self.volume.clamp(0.0, 1.0)
        } else {
            0.0
        };
        self.day_start_hour = self.day_start_hour.min(23);
        self.day_end_hour = self.day_end_hour.clamp(self.day_start_hour + 1, 24);
        self
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            timer_mode: TimerMode::Pomodoro,
            focus_min: 25,
            short_break_min: 5,
            long_break_min: 15,
            long_every: 4,
            auto_advance: false,
            hour24: true,
            show_seconds: false,
            clock_face: ClockFace::Plain,
            hero_timer: false,
            quiet_focus: true,
            theme: Theme::System,
            accent: Accent::Amber,
            lists: ListsMode::Idle,
            sound: SoundKind::Off,
            volume: 0.4,
            duck_on_break: true,
            chime: true,
            notify: true,
            idle_check: true,
            idle_minutes: 10,
            night_dim: true,
            break_scene: false,
            remarks: true,
            autostart: false,
            window_mode: WindowMode::Board,
            day_start_hour: 0,
            day_end_hour: 24,
            setup_done: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Span {
    pub start_ms: Ms,
    pub end_ms: Ms,
    /// The task the time was spent on, so the day line can name it.
    pub task_id: Option<Id>,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct SubjectTotal {
    pub subject: String,
    pub focus_ms: Ms,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct TaskTotal {
    pub task_id: Id,
    pub focus_ms: Ms,
}

/// Finished sessions only. While focus is running the UI adds
/// `now - segment_started_at_ms` itself.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug, Default)]
pub struct DayStats {
    pub focus_ms: Ms,
    /// Session spans clipped to the day, in start order, for the day line.
    pub spans: Vec<Span>,
    /// Largest first. Sessions without a subject are left out.
    pub by_subject: Vec<SubjectTotal>,
    /// Time per task today, in first-seen order.
    pub by_task: Vec<TaskTotal>,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug, Default)]
pub struct WeekStats {
    /// Monday first.
    pub days_ms: [Ms; 7],
    pub total_ms: Ms,
    /// Consecutive days with any focus, ending today; if today has none yet,
    /// ending yesterday.
    pub streak_days: u32,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Pace {
    pub deadline_id: Id,
    /// Target minus everything studied for this subject since the deadline
    /// was created, floored at zero.
    pub remaining_ms: Ms,
    /// What today's share has to be to finish on time.
    pub needed_today_ms: Ms,
    pub done_today_ms: Ms,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub struct BestHours {
    /// Local hour, inclusive start and exclusive end of a two-hour window.
    pub start_hour: u32,
    pub end_hour: u32,
    /// Share of the study time in the window looked at.
    pub percent: u32,
}

/// One stretch of focus as the history lists it.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct LogEntry {
    pub start_ms: Ms,
    pub end_ms: Ms,
    pub task: Option<String>,
    pub subject: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct DayLog {
    /// Local midnight.
    pub start_ms: Ms,
    pub focus_ms: Ms,
    pub longest_ms: Ms,
    /// Largest first. Sessions without a subject are left out.
    pub by_subject: Vec<SubjectTotal>,
    /// In start order, clipped to the day.
    pub entries: Vec<LogEntry>,
    /// Titles of the tasks ticked off that day.
    pub done: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct WeekLog {
    /// Monday first.
    pub days: Vec<DayLog>,
    pub total_ms: Ms,
    /// Whether anything was logged before this week.
    pub has_earlier: bool,
}

/// What the history sheet shows for one week.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct History {
    pub week: WeekLog,
    pub remarks: Vec<Remark>,
}

/// An observation about the study log. The core decides what is worth saying,
/// the UI puts it into words.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Remark {
    /// Worked until just now with no real break.
    LongStretch {
        focus_ms: Ms,
    },
    /// Recent study falls short of what the exam's target asks per day.
    ExamBehind {
        title: String,
        needed_ms: Ms,
        average_ms: Ms,
    },
    /// An exam is coming and its subject hasn't been studied for days;
    /// `days_since` is None if it never was.
    ExamNeglected {
        title: String,
        days_left: i64,
        days_since: Option<i64>,
    },
    /// Today against the same time of day on other study days.
    VersusUsual {
        today_ms: Ms,
        usual_ms: Ms,
    },
    /// Many starts today, each far shorter than planned.
    ChoppedUp {
        count: u32,
        average_ms: Ms,
    },
    /// This week against the same point of last week.
    WeekChange {
        this_ms: Ms,
        last_ms: Ms,
    },
    /// Most of this week went to one subject.
    TopSubject {
        subject: String,
        percent: u32,
    },
    BestHours(BestHours),
    /// Too little logged to compare; this many more study days are needed.
    Learning {
        days_left: u32,
    },
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Snapshot {
    pub settings: Settings,
    pub timer: TimerState,
    pub tasks: Vec<Task>,
    pub deadlines: Vec<Deadline>,
    pub notes: Vec<Note>,
    pub today: DayStats,
    pub week: WeekStats,
    pub pace: Vec<Pace>,
    /// Most pressing first.
    pub remarks: Vec<Remark>,
    /// Absences during focus that the user has not said anything about yet,
    /// oldest first.
    pub away: Vec<Away>,
    pub now_ms: Ms,
    pub utc_offset_min: i32,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitized_keeps_valid_settings_as_they_are() {
        let settings = Settings::default();
        assert_eq!(settings.clone().sanitized(), settings);
    }

    #[test]
    fn sanitized_pulls_durations_into_range() {
        let s = Settings {
            focus_min: 0,
            short_break_min: 500,
            long_break_min: 0,
            long_every: 99,
            idle_minutes: 0,
            ..Settings::default()
        }
        .sanitized();
        assert_eq!(
            (s.focus_min, s.short_break_min, s.long_break_min),
            (1, 60, 1)
        );
        assert_eq!((s.long_every, s.idle_minutes), (12, 1));
    }

    #[test]
    fn sanitized_keeps_the_day_line_at_least_an_hour_long() {
        let s = Settings {
            day_start_hour: 30,
            day_end_hour: 2,
            ..Settings::default()
        }
        .sanitized();
        assert_eq!((s.day_start_hour, s.day_end_hour), (23, 24));
        let s = Settings {
            day_start_hour: 9,
            day_end_hour: 9,
            ..Settings::default()
        }
        .sanitized();
        assert_eq!((s.day_start_hour, s.day_end_hour), (9, 10));
    }

    #[test]
    fn sanitized_volume_stays_between_zero_and_one() {
        assert_eq!(
            Settings {
                volume: 7.0,
                ..Settings::default()
            }
            .sanitized()
            .volume,
            1.0
        );
        assert_eq!(
            Settings {
                volume: -1.0,
                ..Settings::default()
            }
            .sanitized()
            .volume,
            0.0
        );
        assert_eq!(
            Settings {
                volume: f64::NAN,
                ..Settings::default()
            }
            .sanitized()
            .volume,
            0.0
        );
    }

    #[test]
    fn settings_from_an_older_file_get_defaults_for_new_fields() {
        let old: Settings =
            serde_json::from_str(r#"{ "focus_min": 40, "hour24": false }"#).unwrap();
        assert_eq!(old.focus_min, 40);
        assert!(!old.hour24);
        assert!(!old.setup_done);
        assert_eq!(old.theme, Theme::System);
        assert_eq!(old.day_end_hour, 24);
    }
}
