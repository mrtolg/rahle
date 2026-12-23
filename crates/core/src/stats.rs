use std::collections::BTreeSet;

use crate::model::{
    BestHours, DayStats, Deadline, Ms, Pace, Session, Span, SubjectTotal, Task, TaskTotal,
    WeekStats,
};

const MIN_MS: Ms = 60_000;
const HOUR_MS: Ms = 60 * MIN_MS;
const DAY_MS: Ms = 24 * HOUR_MS;
const BEST_HOURS_LOOKBACK_DAYS: i64 = 14;
const BEST_HOURS_MIN_DAYS: usize = 7;

fn to_local(ms: Ms, offset_min: i32) -> Ms {
    ms + Ms::from(offset_min) * MIN_MS
}

/// Days since 1970-01-01 in local time.
pub fn local_day(ms: Ms, offset_min: i32) -> i64 {
    to_local(ms, offset_min).div_euclid(DAY_MS)
}

/// UTC ms of local midnight that starts `day`.
pub fn day_start_ms(day: i64, offset_min: i32) -> Ms {
    day * DAY_MS - Ms::from(offset_min) * MIN_MS
}

/// The part of the session inside `[from, to)`, if any.
pub(crate) fn clip(s: &Session, from: Ms, to: Ms) -> Option<Span> {
    let start_ms = s.start_ms.max(from);
    let end_ms = s.end_ms.min(to);
    (end_ms > start_ms).then_some(Span {
        start_ms,
        end_ms,
        task_id: s.task_id,
    })
}

fn clipped_to_day(s: &Session, day: i64, offset_min: i32) -> Option<Span> {
    let start = day_start_ms(day, offset_min);
    clip(s, start, start + DAY_MS)
}

/// Ignores case. İ, I, ı and i count as one letter, because Unicode doesn't
/// lowercase them the Turkish way.
pub(crate) fn same_subject(a: &str, b: &str) -> bool {
    let fold = |s: &str| s.trim().replace(['İ', 'I', 'ı'], "i").to_lowercase();
    fold(a) == fold(b)
}

pub fn day_stats(sessions: &[Session], day: i64, offset_min: i32) -> DayStats {
    let mut spans = Vec::new();
    let mut subjects: Vec<(String, Ms)> = Vec::new();
    let mut tasks: Vec<TaskTotal> = Vec::new();
    for s in sessions {
        let Some(span) = clipped_to_day(s, day, offset_min) else {
            continue;
        };
        let len = span.end_ms - span.start_ms;
        spans.push(span);
        if let Some(id) = s.task_id {
            match tasks.iter_mut().find(|t| t.task_id == id) {
                Some(t) => t.focus_ms += len,
                None => tasks.push(TaskTotal {
                    task_id: id,
                    focus_ms: len,
                }),
            }
        }
        let Some(name) = s
            .subject
            .as_deref()
            .map(str::trim)
            .filter(|n| !n.is_empty())
        else {
            continue;
        };
        match subjects.iter_mut().find(|(n, _)| same_subject(n, name)) {
            Some((_, total)) => *total += len,
            None => subjects.push((name.to_string(), len)),
        }
    }
    spans.sort_by_key(|sp| sp.start_ms);
    subjects.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    DayStats {
        focus_ms: spans.iter().map(|sp| sp.end_ms - sp.start_ms).sum(),
        spans,
        by_subject: subjects
            .into_iter()
            .map(|(subject, focus_ms)| SubjectTotal { subject, focus_ms })
            .collect(),
        by_task: tasks,
    }
}

/// Local days that have any focus, sessions crossing midnight counting for each day they touch.
fn focus_days(sessions: &[Session], offset_min: i32) -> BTreeSet<i64> {
    let mut days = BTreeSet::new();
    for s in sessions.iter().filter(|s| s.end_ms > s.start_ms) {
        let first = local_day(s.start_ms, offset_min);
        let last = local_day(s.end_ms - 1, offset_min);
        days.extend(first..=last);
    }
    days
}

/// Monday of the week `day` is in.
pub(crate) fn monday_of(day: i64) -> i64 {
    // 1970-01-01 (day 0) was a Thursday, three days after Monday.
    day - (day + 3).rem_euclid(7)
}

pub fn week_stats(sessions: &[Session], today: i64, offset_min: i32) -> WeekStats {
    let monday = monday_of(today);
    let mut days_ms = [0; 7];
    for (i, slot) in days_ms.iter_mut().enumerate() {
        *slot = day_stats(sessions, monday + i as i64, offset_min).focus_ms;
    }

    let days = focus_days(sessions, offset_min);
    let mut day = if days.contains(&today) {
        today
    } else {
        today - 1
    };
    let mut streak_days = 0;
    while days.contains(&day) {
        streak_days += 1;
        day -= 1;
    }

    WeekStats {
        days_ms,
        total_ms: days_ms.iter().sum(),
        streak_days,
    }
}

pub fn pace(deadlines: &[Deadline], sessions: &[Session], now: Ms, offset_min: i32) -> Vec<Pace> {
    let today = local_day(now, offset_min);
    let mut open: Vec<&Deadline> = deadlines
        .iter()
        .filter(|d| d.target_hours.is_some() && d.at_ms > now)
        .collect();
    open.sort_by_key(|d| d.at_ms);

    open.into_iter()
        .map(|d| {
            let target_ms = (d.target_hours.unwrap_or(0.0) * HOUR_MS as f64).round() as Ms;
            let counted: Vec<&Session> = sessions
                .iter()
                .filter(|s| s.start_ms >= d.created_at_ms)
                .filter(|s| {
                    s.subject
                        .as_deref()
                        .is_some_and(|x| same_subject(x, &d.title))
                })
                .collect();
            let studied: Ms = counted.iter().map(|s| (s.end_ms - s.start_ms).max(0)).sum();
            let remaining_ms = (target_ms - studied).max(0);
            let done_today_ms = counted
                .iter()
                .filter_map(|s| clipped_to_day(s, today, offset_min))
                .map(|sp| sp.end_ms - sp.start_ms)
                .sum();
            let days_left = (local_day(d.at_ms, offset_min) - today + 1).max(1);
            Pace {
                deadline_id: d.id,
                remaining_ms,
                needed_today_ms: (remaining_ms + done_today_ms) / days_left,
                done_today_ms,
            }
        })
        .collect()
}

/// Rounded share of `part` in `whole`, which must not be zero.
pub(crate) fn percent_of(part: Ms, whole: Ms) -> u32 {
    ((part * 100 + whole / 2) / whole) as u32
}

pub fn best_hours(sessions: &[Session], now: Ms, offset_min: i32) -> Option<BestHours> {
    let today = local_day(now, offset_min);
    let from = day_start_ms(today - (BEST_HOURS_LOOKBACK_DAYS - 1), offset_min);
    let to = day_start_ms(today + 1, offset_min);

    let mut per_hour = [0 as Ms; 24];
    let mut days = BTreeSet::new();
    for span in sessions.iter().filter_map(|s| clip(s, from, to)) {
        let mut at = span.start_ms;
        while at < span.end_ms {
            let local = to_local(at, offset_min);
            let hour_end = (local.div_euclid(HOUR_MS) + 1) * HOUR_MS;
            let step = (hour_end - local).min(span.end_ms - at);
            per_hour[local.rem_euclid(DAY_MS).div_euclid(HOUR_MS) as usize] += step;
            days.insert(local.div_euclid(DAY_MS));
            at += step;
        }
    }
    if days.len() < BEST_HOURS_MIN_DAYS {
        return None;
    }

    let mut best = (0usize, -1 as Ms);
    for start in 0..24 {
        let total = per_hour[start] + per_hour[(start + 1) % 24];
        if total > best.1 {
            best = (start, total);
        }
    }
    Some(BestHours {
        start_hour: best.0 as u32,
        end_hour: if best.0 == 23 { 1 } else { best.0 as u32 + 2 },
        percent: percent_of(best.1, per_hour.iter().sum()),
    })
}

/// Takes the tasks that were completed on a local day before `today` off the
/// list and returns them.
pub fn rollover_tasks(tasks: &mut Vec<Task>, today: i64, offset_min: i32) -> Vec<Task> {
    let (gone, kept) = tasks.drain(..).partition(|t| {
        t.done
            && t.done_at_ms
                .is_some_and(|at| local_day(at, offset_min) < today)
    });
    *tasks = kept;
    gone
}

#[cfg(test)]
mod tests {
    use super::*;

    const H: Ms = HOUR_MS;
    const D: Ms = DAY_MS;

    fn sess(start: Ms, end: Ms, subject: Option<&str>) -> Session {
        Session {
            start_ms: start,
            end_ms: end,
            task_id: None,
            task: None,
            subject: subject.map(str::to_string),
        }
    }

    fn deadline(id: u64, title: &str, at: Ms, hours: Option<f64>, created: Ms) -> Deadline {
        Deadline {
            id,
            title: title.into(),
            at_ms: at,
            target_hours: hours,
            created_at_ms: created,
        }
    }

    #[test]
    fn local_day_handles_offsets_and_negatives() {
        assert_eq!(local_day(0, 0), 0);
        assert_eq!(local_day(D - 1, 0), 0);
        assert_eq!(local_day(D, 0), 1);
        assert_eq!(local_day(-1, 0), -1);
        // UTC+3: 21:00 UTC is already the next local day.
        assert_eq!(local_day(21 * H, 180), 1);
        assert_eq!(local_day(21 * H - 1, 180), 0);
        // UTC-5: 04:59 UTC is still the previous local day.
        assert_eq!(local_day(5 * H - 1, -300), -1);
        assert_eq!(local_day(5 * H, -300), 0);
    }

    #[test]
    fn day_start_is_inverse_of_local_day() {
        for off in [-300, 0, 180, 330] {
            for day in [-3, 0, 19_000] {
                let start = day_start_ms(day, off);
                assert_eq!(local_day(start, off), day);
                assert_eq!(local_day(start - 1, off), day - 1);
            }
        }
        assert_eq!(day_start_ms(1, 180), D - 3 * H);
    }

    #[test]
    fn session_across_midnight_is_split() {
        let s = [sess(22 * H, 26 * H, None)];
        let d0 = day_stats(&s, 0, 0);
        let d1 = day_stats(&s, 1, 0);
        assert_eq!(d0.focus_ms, 2 * H);
        assert_eq!(
            d0.spans,
            vec![Span {
                start_ms: 22 * H,
                end_ms: D,
                task_id: None,
            }]
        );
        assert_eq!(d1.focus_ms, 2 * H);
        assert_eq!(
            d1.spans,
            vec![Span {
                start_ms: D,
                end_ms: 26 * H,
                task_id: None,
            }]
        );
        assert_eq!(day_stats(&s, 2, 0).focus_ms, 0);
    }

    #[test]
    fn day_boundary_follows_offset() {
        // 22:00-23:00 UTC is 01:00-02:00 on day 1 at UTC+3.
        let s = [sess(22 * H, 23 * H, None)];
        assert_eq!(day_stats(&s, 0, 180).focus_ms, 0);
        assert_eq!(day_stats(&s, 1, 180).focus_ms, H);
        // 01:00-02:00 UTC is 20:00-21:00 on day -1 at UTC-5.
        let s = [sess(H, 2 * H, None)];
        assert_eq!(day_stats(&s, -1, -300).focus_ms, H);
        assert_eq!(day_stats(&s, 0, -300).focus_ms, 0);
    }

    #[test]
    fn spans_come_back_in_start_order() {
        let s = [sess(5 * H, 6 * H, None), sess(H, 2 * H, None)];
        let st = day_stats(&s, 0, 0);
        assert_eq!(st.spans[0].start_ms, H);
        assert_eq!(st.focus_ms, 2 * H);
    }

    #[test]
    fn spans_carry_the_task_they_were_spent_on() {
        let s = [
            Session {
                task_id: Some(7),
                ..sess(H, 2 * H, None)
            },
            sess(3 * H, 4 * H, None),
        ];
        let st = day_stats(&s, 0, 0);
        assert_eq!(st.spans[0].task_id, Some(7));
        assert_eq!(st.spans[1].task_id, None);
    }

    #[test]
    fn by_subject_groups_sorts_and_skips_blank() {
        let s = [
            sess(0, H, Some("Math")),
            sess(H, 2 * H, Some(" physics ")),
            sess(2 * H, 4 * H, Some("physics")),
            sess(4 * H, 5 * H, Some("math")),
            sess(5 * H, 6 * H, Some("Art")),
            sess(6 * H, 7 * H, Some("  ")),
            sess(7 * H, 8 * H, None),
        ];
        let st = day_stats(&s, 0, 0);
        assert_eq!(st.focus_ms, 8 * H);
        assert_eq!(
            st.by_subject,
            vec![
                SubjectTotal {
                    subject: "physics".into(),
                    focus_ms: 3 * H
                },
                SubjectTotal {
                    subject: "Math".into(),
                    focus_ms: 2 * H
                },
                SubjectTotal {
                    subject: "Art".into(),
                    focus_ms: H
                },
            ]
        );
    }

    #[test]
    fn by_task_sums_today_only_and_skips_taskless_sessions() {
        let day = 100;
        let start = day_start_ms(day, 0);
        let with_task = |from: Ms, to: Ms, id| Session {
            task_id: Some(id),
            ..sess(from, to, None)
        };
        let sessions = [
            with_task(start + HOUR_MS, start + HOUR_MS + 20 * MIN_MS, 7),
            with_task(start + 3 * HOUR_MS, start + 3 * HOUR_MS + 10 * MIN_MS, 9),
            with_task(start + 5 * HOUR_MS, start + 5 * HOUR_MS + 5 * MIN_MS, 7),
            with_task(start - 2 * HOUR_MS, start - HOUR_MS, 7),
            sess(start + 8 * HOUR_MS, start + 9 * HOUR_MS, None),
        ];
        let stats = day_stats(&sessions, day, 0);
        assert_eq!(
            stats.by_task,
            vec![
                TaskTotal {
                    task_id: 7,
                    focus_ms: 25 * MIN_MS
                },
                TaskTotal {
                    task_id: 9,
                    focus_ms: 10 * MIN_MS
                },
            ]
        );
    }

    #[test]
    fn by_subject_ties_break_by_name() {
        let s = [sess(0, H, Some("b")), sess(H, 2 * H, Some("a"))];
        let names: Vec<_> = day_stats(&s, 0, 0)
            .by_subject
            .into_iter()
            .map(|t| t.subject)
            .collect();
        assert_eq!(names, ["a", "b"]);
    }

    #[test]
    fn week_starts_on_monday() {
        // Day 4 is Monday 1970-01-05; day 10 is the following Sunday.
        let s = [
            sess(4 * D, 4 * D + H, None),
            sess(10 * D, 10 * D + 2 * H, None),
        ];
        for today in [4, 7, 10] {
            let w = week_stats(&s, today, 0);
            assert_eq!(w.days_ms[0], H);
            assert_eq!(w.days_ms[6], 2 * H);
            assert_eq!(w.total_ms, 3 * H);
        }
        // Day 11 is the next Monday: the old week is out.
        assert_eq!(week_stats(&s, 11, 0).total_ms, 0);
        // Day 3 is the Sunday before.
        assert_eq!(week_stats(&s, 3, 0).total_ms, 0);
    }

    #[test]
    fn week_start_for_negative_days() {
        // Day -3 is Monday 1969-12-29.
        let s = [sess(-3 * D, -3 * D + H, None)];
        let w = week_stats(&s, -1, 0);
        assert_eq!(w.days_ms[0], H);
    }

    #[test]
    fn streak_counts_through_today() {
        let s: Vec<_> = (7..=10).map(|d| sess(d * D, d * D + H, None)).collect();
        assert_eq!(week_stats(&s, 10, 0).streak_days, 4);
    }

    #[test]
    fn streak_without_focus_today_ends_yesterday() {
        let s: Vec<_> = (7..=9).map(|d| sess(d * D, d * D + H, None)).collect();
        assert_eq!(week_stats(&s, 10, 0).streak_days, 3);
    }

    #[test]
    fn streak_breaks_on_a_gap() {
        let s = [
            sess(5 * D, 5 * D + H, None),
            sess(6 * D, 6 * D + H, None),
            sess(8 * D, 8 * D + H, None),
            sess(9 * D, 9 * D + H, None),
        ];
        assert_eq!(week_stats(&s, 9, 0).streak_days, 2);
        assert_eq!(week_stats(&s, 11, 0).streak_days, 0);
    }

    #[test]
    fn streak_counts_both_days_of_a_midnight_session() {
        let s = [sess(8 * D + 23 * H, 9 * D + H, None)];
        assert_eq!(week_stats(&s, 9, 0).streak_days, 2);
    }

    #[test]
    fn streak_follows_local_days() {
        // 01:00 to 02:00 on day 8 at UTC+3 is still day 7 in UTC.
        let s = [sess(8 * D - 2 * H, 8 * D - H, None)];
        assert_eq!(week_stats(&s, 8, 180).streak_days, 1);
        assert_eq!(week_stats(&s, 9, 180).streak_days, 1);
        assert_eq!(week_stats(&s, 7, 180).streak_days, 0);
    }

    #[test]
    fn stopping_at_midnight_is_no_work_on_the_next_day() {
        let s = [sess(8 * D + 23 * H, 9 * D, None)];
        assert_eq!(week_stats(&s, 9, 0).streak_days, 1);
        assert_eq!(week_stats(&s, 10, 0).streak_days, 0);
    }

    #[test]
    fn pace_spreads_remaining_over_days_left() {
        let now = 10 * D + 12 * H;
        let d = [deadline(1, "Calc", 13 * D + 9 * H, Some(10.0), 0)];
        let s = [
            sess(8 * D, 8 * D + 2 * H, Some("Calc")),
            sess(10 * D + 8 * H, 10 * D + 9 * H, Some("Calc")),
        ];
        let p = pace(&d, &s, now, 0);
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].deadline_id, 1);
        assert_eq!(p[0].remaining_ms, 7 * H);
        assert_eq!(p[0].done_today_ms, H);
        // Days 10..=13 is four days: (7h + 1h) / 4.
        assert_eq!(p[0].needed_today_ms, 2 * H);
    }

    #[test]
    fn pace_target_already_met() {
        let d = [deadline(1, "Calc", 12 * D, Some(1.0), 0)];
        let s = [sess(10 * D, 10 * D + 2 * H, Some("Calc"))];
        let p = pace(&d, &s, 10 * D + 12 * H, 0);
        assert_eq!(p[0].remaining_ms, 0);
        assert_eq!(p[0].done_today_ms, 2 * H);
        assert_eq!(p[0].needed_today_ms, 2 * H / 3);
    }

    #[test]
    fn pace_deadline_today_needs_everything_today() {
        let now = 10 * D + 8 * H;
        let d = [deadline(1, "Calc", 10 * D + 20 * H, Some(3.0), 0)];
        let p = pace(&d, &[], now, 0);
        assert_eq!(p[0].needed_today_ms, 3 * H);
    }

    #[test]
    fn pace_omits_past_deadlines_and_missing_targets() {
        let now = 10 * D;
        let d = [
            deadline(1, "Old", now - 1, Some(5.0), 0),
            deadline(2, "At now", now, Some(5.0), 0),
            deadline(3, "No target", now + D, None, 0),
            deadline(4, "Ok", now + D, Some(5.0), 0),
        ];
        let ids: Vec<_> = pace(&d, &[], now, 0)
            .iter()
            .map(|p| p.deadline_id)
            .collect();
        assert_eq!(ids, [4]);
    }

    #[test]
    fn pace_matches_subject_case_insensitively() {
        let d = [deadline(1, " Calc ", 20 * D, Some(10.0), 0)];
        let s = [sess(0, H, Some("calc")), sess(D, D + H, Some("CALC "))];
        assert_eq!(pace(&d, &s, 10 * D, 0)[0].remaining_ms, 8 * H);
    }

    #[test]
    fn turkish_i_matches_however_it_was_typed() {
        for (a, b) in [
            ("İstatistik", "istatistik"),
            ("Isı Transferi", "ısı transferi"),
            ("İNKILAP TARİHİ", "inkılap tarihi"),
            ("Fizik II", "fizik ii"),
        ] {
            assert!(same_subject(a, b), "{a} and {b}");
        }
        assert!(!same_subject("Fizik I", "Fizik II"));
    }

    #[test]
    fn pace_counts_today_only_from_creation_on() {
        let created = 10 * D + 14 * H;
        let d = [deadline(1, "Calc", 11 * D + 9 * H, Some(2.0), created)];
        let morning = sess(10 * D + 8 * H, 10 * D + 12 * H, Some("Calc"));
        let p = pace(&d, std::slice::from_ref(&morning), created, 0);
        assert_eq!(p[0].needed_today_ms, H);
        assert_eq!(p[0].done_today_ms, 0);

        let later = sess(created, created + H, Some("Calc"));
        let p = pace(&d, &[morning, later], created + H, 0);
        assert_eq!(p[0].needed_today_ms, H);
        assert_eq!(p[0].done_today_ms, H);
    }

    #[test]
    fn pace_ignores_sessions_before_creation() {
        let d = [deadline(1, "Calc", 20 * D, Some(10.0), 5 * D)];
        let s = [
            sess(4 * D, 4 * D + 3 * H, Some("Calc")),
            sess(5 * D, 5 * D + H, Some("Calc")),
            sess(6 * D, 6 * D + H, Some("Other")),
        ];
        assert_eq!(pace(&d, &s, 10 * D, 0)[0].remaining_ms, 9 * H);
    }

    #[test]
    fn pace_is_ordered_by_deadline() {
        let d = [
            deadline(1, "B", 30 * D, Some(1.0), 0),
            deadline(2, "A", 20 * D, Some(1.0), 0),
        ];
        let ids: Vec<_> = pace(&d, &[], 10 * D, 0)
            .iter()
            .map(|p| p.deadline_id)
            .collect();
        assert_eq!(ids, [2, 1]);
    }

    #[test]
    fn pace_uses_local_days_for_the_deadline() {
        // At UTC+3, 22:00 UTC on day 10 is already day 11 locally.
        let now = 10 * D + 6 * H;
        let d = [deadline(1, "X", 10 * D + 22 * H, Some(2.0), 0)];
        assert_eq!(pace(&d, &[], now, 180)[0].needed_today_ms, H);
    }

    fn week_of_evenings(hour: Ms, days: i64, end_day: i64) -> Vec<Session> {
        (0..days)
            .map(|i| {
                let d = end_day - i;
                sess(d * D + hour * H, d * D + (hour + 1) * H, None)
            })
            .collect()
    }

    #[test]
    fn best_hours_none_below_seven_days() {
        let s = week_of_evenings(9, 6, 20);
        assert_eq!(best_hours(&s, 20 * D + 12 * H, 0), None);
        assert_eq!(best_hours(&[], 20 * D, 0), None);
    }

    #[test]
    fn best_hours_finds_the_winning_window() {
        let mut s = week_of_evenings(9, 7, 20);
        s.push(sess(20 * D + 14 * H, 20 * D + 15 * H, None));
        assert_eq!(
            best_hours(&s, 20 * D + 18 * H, 0),
            Some(BestHours {
                start_hour: 8,
                end_hour: 10,
                percent: 88,
            })
        );
    }

    #[test]
    fn best_hours_ties_go_to_the_earlier_window() {
        let s = week_of_evenings(9, 7, 20);
        // Hour 9 alone: windows 8-10 and 9-11 tie.
        assert_eq!(best_hours(&s, 20 * D, 0).unwrap().start_hour, 8);
    }

    #[test]
    fn best_hours_splits_across_hour_boundaries() {
        let s: Vec<_> = (0..7)
            .map(|i| {
                sess(
                    (20 - i) * D + 9 * H + 30 * MIN_MS,
                    (20 - i) * D + 11 * H + 30 * MIN_MS,
                    None,
                )
            })
            .collect();
        // Hours 9, 10, 11 hold 30, 60, 30 minutes: 9-11 holds 90, 10-12 holds 90, 8-10 holds 30.
        assert_eq!(best_hours(&s, 20 * D, 0).unwrap().start_hour, 9);
    }

    #[test]
    fn best_hours_ignores_sessions_older_than_fourteen_days() {
        let mut s = week_of_evenings(9, 6, 20);
        s.push(sess(2 * D + 9 * H, 2 * D + 10 * H, None));
        assert_eq!(best_hours(&s, 20 * D, 0), None);
    }

    #[test]
    fn best_hours_uses_local_hours() {
        let s = week_of_evenings(6, 7, 20);
        // 06:00 UTC is 09:00 at UTC+3.
        assert_eq!(best_hours(&s, 20 * D + 12 * H, 180).unwrap().start_hour, 8);
    }

    #[test]
    fn best_hours_last_window_is_22_to_24() {
        let s = week_of_evenings(23, 7, 20);
        assert_eq!(
            best_hours(&s, 20 * D + 23 * H + 30 * MIN_MS, 0),
            Some(BestHours {
                start_hour: 22,
                end_hour: 24,
                percent: 100,
            })
        );
    }

    #[test]
    fn best_hours_can_span_midnight() {
        let s: Vec<_> = (10..17)
            .map(|d| sess(d * D + 23 * H, (d + 1) * D + H, None))
            .collect();
        assert_eq!(
            best_hours(&s, 17 * D + 12 * H, 0),
            Some(BestHours {
                start_hour: 23,
                end_hour: 1,
                percent: 100,
            })
        );
    }

    fn task(id: u64, done: bool, done_at: Option<Ms>) -> Task {
        Task {
            id,
            title: format!("t{id}"),
            subject: None,
            done,
            done_at_ms: done_at,
        }
    }

    #[test]
    fn rollover_drops_only_tasks_finished_before_today() {
        let mut tasks = vec![
            task(1, false, None),
            task(2, true, Some(9 * D + 23 * H)),
            task(3, true, Some(10 * D + H)),
            task(4, true, None),
            task(5, false, Some(3 * D)),
        ];
        let gone = rollover_tasks(&mut tasks, 10, 0);
        let ids = |tasks: &[Task]| tasks.iter().map(|t| t.id).collect::<Vec<_>>();
        assert_eq!(ids(&tasks), [1, 3, 4, 5]);
        assert_eq!(ids(&gone), [2], "what leaves the list goes to the history");
    }

    #[test]
    fn rollover_respects_offset() {
        // 22:00 UTC on day 9 is day 10 at UTC+3, so it counts as today.
        let mut tasks = vec![task(1, true, Some(9 * D + 22 * H))];
        rollover_tasks(&mut tasks, 10, 180);
        assert_eq!(tasks.len(), 1);
        rollover_tasks(&mut tasks, 10, 0);
        assert!(tasks.is_empty());
    }
}
