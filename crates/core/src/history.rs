use crate::model::{DayLog, LogEntry, Ms, Session, Task, WeekLog};
use crate::stats::{clip, day_start_ms, day_stats, local_day, monday_of};

fn day_log(sessions: &[Session], done: &[Task], day: i64, offset_min: i32) -> DayLog {
    let start_ms = day_start_ms(day, offset_min);
    let end_ms = day_start_ms(day + 1, offset_min);
    let mut entries: Vec<LogEntry> = sessions
        .iter()
        .filter_map(|s| {
            let span = clip(s, start_ms, end_ms)?;
            Some(LogEntry {
                start_ms: span.start_ms,
                end_ms: span.end_ms,
                task: s.task.clone(),
                subject: s.subject.clone(),
            })
        })
        .collect();
    entries.sort_by_key(|e| e.start_ms);

    let mut done: Vec<&Task> = done
        .iter()
        .filter(|t| {
            t.done_at_ms
                .is_some_and(|at| local_day(at, offset_min) == day)
        })
        .collect();
    done.sort_by_key(|t| t.done_at_ms);

    let totals = day_stats(sessions, day, offset_min);
    DayLog {
        start_ms,
        focus_ms: totals.focus_ms,
        longest_ms: entries
            .iter()
            .map(|e| e.end_ms - e.start_ms)
            .max()
            .unwrap_or(0),
        by_subject: totals.by_subject,
        entries,
        done: done.into_iter().map(|t| t.title.clone()).collect(),
    }
}

/// The week `weeks_back` weeks before the one `today` is in, day by day.
/// `done` holds finished tasks, both the archived ones and today's.
pub fn week_log(
    sessions: &[Session],
    done: &[Task],
    today: i64,
    weeks_back: u32,
    offset_min: i32,
) -> WeekLog {
    let monday = monday_of(today) - 7 * i64::from(weeks_back);
    let days: Vec<DayLog> = (monday..monday + 7)
        .map(|day| day_log(sessions, done, day, offset_min))
        .collect();
    let monday_ms: Ms = day_start_ms(monday, offset_min);
    WeekLog {
        total_ms: days.iter().map(|d| d.focus_ms).sum(),
        has_earlier: sessions.iter().any(|s| s.start_ms < monday_ms),
        days,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{LogEntry, SubjectTotal};

    const MIN: Ms = 60_000;
    const H: Ms = 60 * MIN;
    const D: Ms = 24 * H;
    // Day 0 was a Thursday, so day 18 is a Monday and 21 the Thursday after it.
    const MONDAY: i64 = 18;
    const TODAY: i64 = 21;

    fn sess(start: Ms, end: Ms, task: Option<&str>, subject: Option<&str>) -> Session {
        Session {
            start_ms: start,
            end_ms: end,
            task_id: None,
            task: task.map(str::to_string),
            subject: subject.map(str::to_string),
        }
    }

    fn done(id: u64, title: &str, at: Ms) -> Task {
        Task {
            id,
            title: title.into(),
            subject: None,
            done: true,
            done_at_ms: Some(at),
        }
    }

    #[test]
    fn a_day_lists_what_was_worked_on_in_order() {
        let day = TODAY * D;
        let log = week_log(
            &[
                sess(day + 14 * H, day + 15 * H, None, None),
                sess(
                    day + 9 * H,
                    day + 9 * H + 25 * MIN,
                    Some("3. bölüm"),
                    Some("Fizik II"),
                ),
            ],
            &[],
            TODAY,
            0,
            0,
        );
        let thursday = &log.days[3];
        assert_eq!(thursday.start_ms, day);
        assert_eq!(thursday.focus_ms, 85 * MIN);
        assert_eq!(thursday.longest_ms, H);
        assert_eq!(
            thursday.entries,
            [
                LogEntry {
                    start_ms: day + 9 * H,
                    end_ms: day + 9 * H + 25 * MIN,
                    task: Some("3. bölüm".into()),
                    subject: Some("Fizik II".into()),
                },
                LogEntry {
                    start_ms: day + 14 * H,
                    end_ms: day + 15 * H,
                    task: None,
                    subject: None,
                },
            ]
        );
        assert_eq!(
            thursday.by_subject,
            [SubjectTotal {
                subject: "Fizik II".into(),
                focus_ms: 25 * MIN,
            }]
        );
    }

    #[test]
    fn one_subject_typed_two_ways_is_one_row() {
        let day = TODAY * D;
        let sessions = [
            sess(day + 9 * H, day + 10 * H, None, Some("İngilizce")),
            sess(day + 11 * H, day + 12 * H, None, Some("ingilizce")),
        ];
        assert_eq!(
            week_log(&sessions, &[], TODAY, 0, 0).days[3].by_subject,
            [SubjectTotal {
                subject: "İngilizce".into(),
                focus_ms: 2 * H,
            }]
        );
    }

    #[test]
    fn a_week_runs_from_monday_and_can_be_a_past_one() {
        let sessions = [
            sess((MONDAY - 1) * D + H, (MONDAY - 1) * D + 2 * H, None, None),
            sess(MONDAY * D + H, MONDAY * D + 3 * H, None, None),
        ];
        let this = week_log(&sessions, &[], TODAY, 0, 0);
        assert_eq!(this.days.len(), 7);
        assert_eq!(this.days[0].focus_ms, 2 * H);
        assert_eq!(this.total_ms, 2 * H);
        assert!(this.has_earlier);

        let last = week_log(&sessions, &[], TODAY, 1, 0);
        assert_eq!(last.days[6].start_ms, (MONDAY - 1) * D);
        assert_eq!(last.days[6].focus_ms, H);
        assert_eq!(last.total_ms, H);
        assert!(!last.has_earlier);
    }

    #[test]
    fn an_hour_after_midnight_belongs_to_the_new_day() {
        // 01:00 to 02:00 on Monday at UTC+3 is still Sunday in UTC.
        let from = MONDAY * D - 2 * H;
        let sessions = [sess(from, from + H, Some("okuma"), None)];
        let this = week_log(&sessions, &[], TODAY, 0, 180);
        assert_eq!(this.days[0].start_ms, MONDAY * D - 3 * H);
        assert_eq!(this.days[0].entries.len(), 1);
        assert_eq!(this.days[0].focus_ms, H);
        assert_eq!(this.total_ms, H);
        assert!(!this.has_earlier);
        let last = week_log(&sessions, &[], TODAY, 1, 180);
        assert!(last.days[6].entries.is_empty());
    }

    #[test]
    fn paging_back_reaches_every_earlier_week() {
        let sessions = [sess(MONDAY * D + H, MONDAY * D + 2 * H, None, None)];
        let three_weeks_on = TODAY + 21;
        let total = |back| week_log(&sessions, &[], three_weeks_on, back, 0).total_ms;
        assert_eq!([0, 1, 2, 3, 4].map(total), [0, 0, 0, H, 0]);
    }

    #[test]
    fn a_session_across_midnight_shows_on_both_days() {
        let midnight = TODAY * D;
        let log = week_log(
            &[sess(midnight - H, midnight + H, Some("okuma"), None)],
            &[],
            TODAY,
            0,
            0,
        );
        assert_eq!(log.days[2].entries[0].end_ms, midnight);
        assert_eq!(log.days[3].entries[0].start_ms, midnight);
        assert_eq!(log.total_ms, 2 * H);
    }

    #[test]
    fn finished_tasks_show_on_the_local_day_they_were_ticked_off() {
        // 22:00 UTC on day 20 is already day 21 at UTC+3.
        let done = [
            done(1, "özet", 20 * D + 22 * H),
            done(2, "deneme", 20 * D + 10 * H),
        ];
        let log = week_log(&[], &done, TODAY, 0, 180);
        assert_eq!(log.days[2].done, ["deneme"]);
        assert_eq!(log.days[3].done, ["özet"]);
    }
}
