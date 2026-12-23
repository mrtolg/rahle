//! Rule-based comments on the study log. Each rule stays quiet until there is
//! enough logged to back it up.

use crate::model::{Deadline, Ms, Remark, Session};
use crate::stats::{
    best_hours, clip, day_start_ms, day_stats, local_day, monday_of, pace, percent_of, same_subject,
};

const MIN_MS: Ms = 60_000;
const HOUR_MS: Ms = 60 * MIN_MS;
const DAY_MS: Ms = 24 * HOUR_MS;

const MAX_REMARKS: usize = 3;
/// Earlier study days needed before today is compared with them.
const ENOUGH_DAYS: usize = 4;
/// A pause shorter than this doesn't count as a break.
const PAUSE_MS: Ms = 2 * MIN_MS;
const LONG_STRETCH_MS: Ms = 100 * MIN_MS;
/// Focus phase of the shortest ready-made plan. The plan may have changed since
/// the work was done, so sittings this long never count as cut short.
const SHORTEST_PHASE_MS: Ms = 15 * MIN_MS;
/// An exam has to be on the board this long before its pace says anything.
const EXAM_SETTLED_DAYS: i64 = 3;
const EXAM_NEAR_DAYS: i64 = 21;
/// Asking for more study than this in a day helps nobody.
const MOST_PER_DAY_MS: Ms = 12 * HOUR_MS;

pub struct Facts<'a> {
    /// Finished sessions, plus the running one cut off at `now`.
    pub sessions: &'a [Session],
    pub deadlines: &'a [Deadline],
    /// Length of a focus phase in the current plan.
    pub planned_ms: Ms,
    pub now: Ms,
    pub offset_min: i32,
}

/// What is worth saying right now, most pressing first.
pub fn remarks(f: &Facts) -> Vec<Remark> {
    let behind = f.exam_behind();
    let neglected = f.exam_neglected(behind.as_ref());
    let mut found: Vec<Remark> = [
        f.long_stretch(),
        behind,
        neglected,
        f.versus_usual(),
        f.chopped_up(),
        f.week_change(),
        f.top_subject(),
        f.best_hours(),
    ]
    .into_iter()
    .flatten()
    .collect();
    if found.is_empty() {
        found.extend(f.learning());
    }
    found.truncate(MAX_REMARKS);
    found
}

impl Facts<'_> {
    fn today(&self) -> i64 {
        local_day(self.now, self.offset_min)
    }

    fn day_start(&self, day: i64) -> Ms {
        day_start_ms(day, self.offset_min)
    }

    fn days_until(&self, exam: &Deadline) -> i64 {
        local_day(exam.at_ms, self.offset_min) - self.today()
    }

    fn days_since_added(&self, exam: &Deadline) -> i64 {
        self.today() - local_day(exam.created_at_ms, self.offset_min)
    }

    fn focus_between(&self, from: Ms, to: Ms) -> Ms {
        self.sessions
            .iter()
            .filter_map(|s| clip(s, from, to))
            .map(|sp| sp.end_ms - sp.start_ms)
            .sum()
    }

    /// Sessions logged for `subject`.
    fn on<'s>(&'s self, subject: &'s str) -> impl Iterator<Item = &'s Session> {
        self.sessions.iter().filter(move |s| {
            s.subject
                .as_deref()
                .is_some_and(|x| same_subject(x, subject))
        })
    }

    /// Whether anything in the last two weeks was logged under a subject. Someone who
    /// doesn't tag tasks may well have studied for an exam all the same.
    fn uses_subjects(&self) -> bool {
        let fortnight = self.day_start(self.today() - 13);
        self.sessions
            .iter()
            .any(|s| s.subject.is_some() && s.end_ms > fortnight)
    }

    /// The work since `from` as (end, focus), one item for each sitting.
    fn sittings(&self, from: Ms) -> Vec<(Ms, Ms)> {
        let mut spans: Vec<_> = self
            .sessions
            .iter()
            .filter_map(|s| clip(s, from, self.now))
            .collect();
        spans.sort_by_key(|sp| sp.start_ms);
        let mut sittings: Vec<(Ms, Ms)> = Vec::new();
        for sp in spans {
            let len = sp.end_ms - sp.start_ms;
            match sittings.last_mut() {
                Some((end, focus)) if sp.start_ms - *end < PAUSE_MS => {
                    *end = sp.end_ms;
                    *focus += len;
                }
                _ => sittings.push((sp.end_ms, len)),
            }
        }
        sittings
    }

    fn long_stretch(&self) -> Option<Remark> {
        let (end, focus_ms) = self.sittings(self.now - DAY_MS).pop()?;
        (focus_ms >= LONG_STRETCH_MS && self.now - end < 10 * MIN_MS)
            .then_some(Remark::LongStretch { focus_ms })
    }

    fn exam_behind(&self) -> Option<Remark> {
        if !self.uses_subjects() {
            return None;
        }
        let today = self.today();
        pace(self.deadlines, self.sessions, self.now, self.offset_min)
            .into_iter()
            .find_map(|p| {
                let exam = self.deadlines.iter().find(|d| d.id == p.deadline_id)?;
                let age = self.days_since_added(exam);
                let needed_ms = p.needed_today_ms;
                if age < EXAM_SETTLED_DAYS
                    || self.days_until(exam) == 0
                    || p.done_today_ms >= needed_ms
                    || needed_ms > MOST_PER_DAY_MS.min(exam.at_ms - self.now)
                {
                    return None;
                }
                // Whole days since the exam was added, a week at most.
                let days = (age - 1).min(7);
                let from = self.day_start(today - days);
                let recent: Ms = self
                    .on(&exam.title)
                    .filter_map(|s| clip(s, from, self.day_start(today)))
                    .map(|sp| sp.end_ms - sp.start_ms)
                    .sum();
                // Today isn't over, so it may raise the average but not lower it.
                let average_ms = (recent / days).max((recent + p.done_today_ms) / (days + 1));
                (needed_ms * 4 > average_ms * 5 && needed_ms - average_ms >= 10 * MIN_MS).then(
                    || Remark::ExamBehind {
                        title: exam.title.clone(),
                        needed_ms,
                        average_ms,
                    },
                )
            })
    }

    /// Passes over the exam that `behind` already names.
    fn exam_neglected(&self, behind: Option<&Remark>) -> Option<Remark> {
        if !self.uses_subjects() {
            return None;
        }
        let named = match behind {
            Some(Remark::ExamBehind { title, .. }) => Some(title),
            _ => None,
        };
        let mut near: Vec<&Deadline> = self
            .deadlines
            .iter()
            .filter(|d| (1..=EXAM_NEAR_DAYS).contains(&self.days_until(d)))
            .filter(|d| self.days_since_added(d) >= EXAM_SETTLED_DAYS)
            .filter(|d| !named.is_some_and(|title| same_subject(title, &d.title)))
            .collect();
        near.sort_by_key(|d| d.at_ms);
        near.into_iter().find_map(|d| {
            let last = self.on(&d.title).map(|s| s.end_ms).max();
            let days_since = last.map(|end| self.today() - local_day(end - 1, self.offset_min));
            days_since
                .is_none_or(|days| days >= 3)
                .then(|| Remark::ExamNeglected {
                    title: d.title.clone(),
                    days_left: self.days_until(d),
                    days_since,
                })
        })
    }

    fn versus_usual(&self) -> Option<Remark> {
        let today = self.today();
        let by_now: Vec<Ms> = (1..=14)
            .filter(|back| {
                let day = today - back;
                self.focus_between(self.day_start(day), self.day_start(day + 1)) > 0
            })
            .map(|back| self.focus_between(self.day_start(today - back), self.now - back * DAY_MS))
            .collect();
        if by_now.len() < ENOUGH_DAYS {
            return None;
        }
        let usual_ms = by_now.iter().sum::<Ms>() / by_now.len() as Ms;
        let today_ms = self.focus_between(self.day_start(today), self.now);
        let gap = (today_ms - usual_ms).abs();
        (usual_ms >= 15 * MIN_MS && gap >= 15 * MIN_MS && gap * 4 >= usual_ms)
            .then_some(Remark::VersusUsual { today_ms, usual_ms })
    }

    fn chopped_up(&self) -> Option<Remark> {
        let sittings = self.sittings(self.day_start(self.today()));
        let count = sittings.len();
        if count < 5 {
            return None;
        }
        let average_ms = sittings.iter().map(|(_, focus)| focus).sum::<Ms>() / count as Ms;
        (average_ms < SHORTEST_PHASE_MS && average_ms * 2 < self.planned_ms).then_some(
            Remark::ChoppedUp {
                count: count as u32,
                average_ms,
            },
        )
    }

    fn week_change(&self) -> Option<Remark> {
        let monday = monday_of(self.today());
        if monday == self.today() {
            return None;
        }
        let this_ms = self.focus_between(self.day_start(monday), self.now);
        let last_ms = self.focus_between(self.day_start(monday - 7), self.now - 7 * DAY_MS);
        let gap = (this_ms - last_ms).abs();
        (last_ms >= HOUR_MS && gap >= 30 * MIN_MS && gap * 5 >= last_ms)
            .then_some(Remark::WeekChange { this_ms, last_ms })
    }

    fn top_subject(&self) -> Option<Remark> {
        let monday = monday_of(self.today());
        let mut whole = 0;
        let mut totals: Vec<(String, Ms)> = Vec::new();
        for day in monday..=self.today() {
            let stats = day_stats(self.sessions, day, self.offset_min);
            whole += stats.focus_ms;
            for s in stats.by_subject {
                match totals.iter_mut().find(|(n, _)| same_subject(n, &s.subject)) {
                    Some((_, total)) => *total += s.focus_ms,
                    None => totals.push((s.subject, s.focus_ms)),
                }
            }
        }
        if totals.len() < 2 || whole < 3 * HOUR_MS {
            return None;
        }
        let (subject, ms) = totals.into_iter().max_by_key(|(_, ms)| *ms)?;
        let percent = percent_of(ms, whole);
        (percent >= 65).then_some(Remark::TopSubject { subject, percent })
    }

    fn best_hours(&self) -> Option<Remark> {
        best_hours(self.sessions, self.now, self.offset_min)
            .filter(|b| b.percent >= 25)
            .map(Remark::BestHours)
    }

    fn learning(&self) -> Option<Remark> {
        let mut days: Vec<i64> = self
            .sessions
            .iter()
            .map(|s| local_day(s.start_ms, self.offset_min))
            .filter(|day| *day < self.today())
            .collect();
        days.sort_unstable();
        days.dedup();
        (!self.sessions.is_empty() && days.len() < ENOUGH_DAYS).then(|| Remark::Learning {
            days_left: (ENOUGH_DAYS - days.len()) as u32,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::BestHours;

    const MIN: Ms = 60_000;
    const H: Ms = 60 * MIN;
    const D: Ms = 24 * H;
    // Day 18 is a Monday; today is the Saturday after it, 18:00.
    const TODAY: i64 = 23;
    const NOW: Ms = TODAY * D + 18 * H;

    /// `minutes` of study that began `days` days ago at `hour`.
    fn study(days: i64, hour: Ms, minutes: Ms, subject: Option<&str>) -> Session {
        let start = (TODAY - days) * D + hour * H;
        Session {
            start_ms: start,
            end_ms: start + minutes * MIN,
            task_id: None,
            task: None,
            subject: subject.map(str::to_string),
        }
    }

    fn exam(title: &str, days: i64, hours: Option<f64>, created_days_ago: i64) -> Deadline {
        Deadline {
            id: 1,
            title: title.into(),
            at_ms: (TODAY + days) * D + 10 * H,
            target_hours: hours,
            created_at_ms: (TODAY - created_days_ago) * D,
        }
    }

    /// What is said at local time `now` on a plan of `planned` minutes. The same
    /// clock readings have to give the same remarks in every time zone.
    fn on_plan(planned: Ms, now: Ms, sessions: &[Session], deadlines: &[Deadline]) -> Vec<Remark> {
        let in_zone = |offset_min: i32| {
            let utc = |local: Ms| local - Ms::from(offset_min) * MIN;
            let sessions: Vec<_> = sessions
                .iter()
                .map(|s| Session {
                    start_ms: utc(s.start_ms),
                    end_ms: utc(s.end_ms),
                    ..s.clone()
                })
                .collect();
            let deadlines: Vec<_> = deadlines
                .iter()
                .map(|d| Deadline {
                    at_ms: utc(d.at_ms),
                    created_at_ms: utc(d.created_at_ms),
                    ..d.clone()
                })
                .collect();
            remarks(&Facts {
                sessions: &sessions,
                deadlines: &deadlines,
                planned_ms: planned * MIN,
                now: utc(now),
                offset_min,
            })
        };
        let found = in_zone(0);
        for offset_min in [180, 720, -600] {
            assert_eq!(in_zone(offset_min), found, "{offset_min} minutes from UTC");
        }
        found
    }

    fn at(now: Ms, sessions: &[Session], deadlines: &[Deadline]) -> Vec<Remark> {
        on_plan(25, now, sessions, deadlines)
    }

    fn say(sessions: &[Session], deadlines: &[Deadline]) -> Vec<Remark> {
        at(NOW, sessions, deadlines)
    }

    fn says(found: &[Remark], kind: &str) -> bool {
        found
            .iter()
            .any(|r| serde_json::to_value(r).unwrap()["kind"] == kind)
    }

    /// The same hour of study at 09:00 on each of the last `days` days, today left out.
    fn habit(days: i64, minutes: Ms) -> Vec<Session> {
        (1..=days).map(|d| study(d, 9, minutes, None)).collect()
    }

    #[test]
    fn an_empty_log_gets_no_remark() {
        assert_eq!(say(&[], &[]), []);
    }

    #[test]
    fn a_young_log_counts_down_to_the_first_comparison() {
        assert_eq!(say(&habit(3, 60), &[]), [Remark::Learning { days_left: 1 }]);
        // Today is no day to compare with yet, so it doesn't count.
        for (before, days_left) in [(0, 4), (1, 3), (2, 2), (3, 1)] {
            let mut sessions = habit(before, 60);
            sessions.push(study(0, 9, 150, None));
            assert_eq!(say(&sessions, &[]), [Remark::Learning { days_left }]);
        }
        let mut sessions = habit(4, 60);
        sessions.push(study(0, 9, 150, None));
        assert!(matches!(say(&sessions, &[])[0], Remark::VersusUsual { .. }));
    }

    #[test]
    fn a_long_stretch_counts_across_short_pauses() {
        let sessions = [study(0, 16, 60, None), {
            // One minute's pause, then on until 18:00.
            let mut s = study(0, 17, 59, None);
            s.start_ms += MIN;
            s
        }];
        assert_eq!(
            say(&sessions, &[])[0],
            Remark::LongStretch {
                focus_ms: 118 * MIN
            }
        );
    }

    #[test]
    fn a_long_stretch_carries_on_over_midnight() {
        let night = [study(1, 22, 180, None)];
        assert_eq!(
            at(TODAY * D + H, &night, &[])[0],
            Remark::LongStretch {
                focus_ms: 180 * MIN
            }
        );
    }

    #[test]
    fn a_real_break_or_a_while_ago_is_no_long_stretch() {
        let broken = [study(0, 16, 55, None), study(0, 17, 60, None)];
        assert!(!matches!(say(&broken, &[])[0], Remark::LongStretch { .. }));
        let earlier = [study(0, 14, 150, None)];
        assert!(!matches!(say(&earlier, &[])[0], Remark::LongStretch { .. }));
    }

    #[test]
    fn an_exam_falling_behind_is_named_with_both_paces() {
        // 13 of 20 hours still to go in 5 days, today included, against 7 in the last week.
        let sessions: Vec<_> = (1..=6).map(|d| study(d, 9, 70, Some("Fizik II"))).collect();
        let exams = [exam("Fizik II", 4, Some(20.0), 10)];
        assert_eq!(
            say(&sessions, &exams)[0],
            Remark::ExamBehind {
                title: "Fizik II".into(),
                needed_ms: 156 * MIN,
                average_ms: H,
            }
        );
    }

    #[test]
    fn an_exam_on_pace_just_added_or_done_for_today_is_left_alone() {
        let behind = |r: Vec<Remark>| r.iter().any(|r| matches!(r, Remark::ExamBehind { .. }));
        let steady: Vec<_> = (0..=6)
            .map(|d| study(d, 9, 120, Some("Fizik II")))
            .collect();
        assert!(!behind(say(
            &steady,
            &[exam("Fizik II", 4, Some(20.0), 10)]
        )));
        let other = [study(1, 9, 60, Some("Olasılık"))];
        assert!(!behind(say(&other, &[exam("Fizik II", 4, Some(20.0), 1)])));
        let caught_up = [study(0, 9, 300, Some("fizik ii"))];
        assert!(!behind(say(
            &caught_up,
            &[exam("Fizik II", 4, Some(20.0), 10)]
        )));
        assert!(!behind(say(&other, &[exam("Fizik II", 4, None, 10)])));
    }

    #[test]
    fn keeping_exactly_to_the_pace_is_never_behind() {
        // Twenty hours over ten days, added in the evening, then two hours each evening.
        for age in 3..=8 {
            let exam = Deadline {
                created_at_ms: (TODAY - age) * D + 20 * H,
                ..exam("Fizik II", 10 - age, Some(20.0), age)
            };
            let evenings: Vec<_> = (1..age)
                .map(|d| study(d, 19, 120, Some("Fizik II")))
                .collect();
            let morning = at(TODAY * D + 9 * H, &evenings, &[exam]);
            assert!(!says(&morning, "exam_behind"), "day {age}: {morning:?}");
        }
    }

    #[test]
    fn work_done_today_shows_in_the_average() {
        // Seven days without any, then a first hour today.
        let first = [study(0, 9, 60, Some("Fizik II"))];
        assert_eq!(
            say(&first, &[exam("Fizik II", 4, Some(11.0), 10)])[0],
            Remark::ExamBehind {
                title: "Fizik II".into(),
                needed_ms: 132 * MIN,
                average_ms: H / 8,
            }
        );
    }

    #[test]
    fn a_daily_amount_that_cannot_be_done_is_not_asked_for() {
        let sessions = [study(1, 9, 60, Some("Fizik II"))];
        let behind =
            |hour, exam| says(&at(TODAY * D + hour * H, &sessions, &[exam]), "exam_behind");
        // The day of the exam.
        assert!(!behind(8, exam("Fizik II", 0, Some(2.0), 10)));
        // Eleven hours before an exam tomorrow, then half a day at the most.
        assert!(behind(23, exam("Fizik II", 1, Some(1.0 + 22.0), 10)));
        assert!(!behind(23, exam("Fizik II", 1, Some(1.0 + 22.1), 10)));
        assert!(behind(9, exam("Fizik II", 4, Some(1.0 + 60.0), 10)));
        assert!(!behind(9, exam("Fizik II", 4, Some(1.0 + 60.1), 10)));
    }

    #[test]
    fn an_exam_pace_needs_subjects_in_the_log() {
        let exams = [exam("Fizik II", 4, Some(20.0), 10)];
        assert!(!says(&say(&habit(9, 240), &exams), "exam_behind"));
        let mut tagged = habit(9, 240);
        tagged.push(study(3, 14, 60, Some("Olasılık")));
        assert!(says(&say(&tagged, &exams), "exam_behind"));
    }

    #[test]
    fn a_neglected_exam_says_how_long_it_has_been() {
        let sessions = [
            study(1, 9, 60, Some("Fizik II")),
            study(5, 9, 60, Some("Olasılık")),
        ];
        assert_eq!(
            say(&sessions, &[exam("Olasılık", 11, None, 10)])[0],
            Remark::ExamNeglected {
                title: "Olasılık".into(),
                days_left: 11,
                days_since: Some(5),
            }
        );
        assert_eq!(
            say(&sessions, &[exam("Kimya", 3, None, 10)])[0],
            Remark::ExamNeglected {
                title: "Kimya".into(),
                days_left: 3,
                days_since: None,
            }
        );
    }

    #[test]
    fn one_exam_is_named_once() {
        let sessions = [study(1, 9, 60, Some("Fizik II"))];
        let kimya = exam("Kimya", 4, Some(20.0), 10);
        let found = say(&sessions, std::slice::from_ref(&kimya));
        assert!(says(&found, "exam_behind") && !says(&found, "exam_neglected"));

        let found = say(&sessions, &[kimya, exam("Olasılık", 9, None, 10)]);
        assert!(matches!(&found[1], Remark::ExamNeglected { title, .. } if title == "Olasılık"));
    }

    #[test]
    fn neglect_is_not_brought_up_on_the_day_of_the_exam() {
        let sessions = [study(1, 9, 60, Some("Fizik II"))];
        let morning = |days| {
            let exams = [exam("Kimya", days, None, 10)];
            says(&at(TODAY * D + 8 * H, &sessions, &exams), "exam_neglected")
        };
        assert!(morning(1) && !morning(0));
    }

    #[test]
    fn neglect_needs_subjects_in_the_log_and_an_exam_that_is_near() {
        let neglected =
            |r: Vec<Remark>| r.iter().any(|r| matches!(r, Remark::ExamNeglected { .. }));
        // Without a single subject logged, there is no telling what was studied.
        assert!(!neglected(say(
            &habit(6, 60),
            &[exam("Kimya", 3, None, 10)]
        )));
        let tagged = [study(1, 9, 60, Some("Fizik II"))];
        assert!(!neglected(say(&tagged, &[exam("Kimya", 40, None, 10)])));
        assert!(!neglected(say(&tagged, &[exam("Kimya", 3, None, 1)])));
        assert!(!neglected(say(&tagged, &[exam("Fizik II", 3, None, 10)])));
        assert!(!neglected(say(&tagged, &[exam("Kimya", -1, None, 10)])));
    }

    #[test]
    fn today_is_measured_against_the_same_hour_on_study_days() {
        let mut sessions = habit(5, 60);
        // Work after 18:00 on earlier days must not count as "by now".
        sessions.push(study(1, 20, 120, None));
        sessions.push(study(0, 9, 150, None));
        assert_eq!(
            say(&sessions, &[])[0],
            Remark::VersusUsual {
                today_ms: 150 * MIN,
                usual_ms: H,
            }
        );
        assert_eq!(
            say(&habit(5, 60), &[])[0],
            Remark::VersusUsual {
                today_ms: 0,
                usual_ms: H,
            }
        );
    }

    #[test]
    fn an_ordinary_day_or_a_short_log_is_not_compared() {
        let compared = |r: Vec<Remark>| r.iter().any(|r| matches!(r, Remark::VersusUsual { .. }));
        let mut ordinary = habit(5, 60);
        ordinary.push(study(0, 9, 65, None));
        assert!(!compared(say(&ordinary, &[])));
        assert!(!compared(say(&habit(3, 60), &[])));
    }

    #[test]
    fn a_day_of_false_starts_is_noticed_only_against_the_plan() {
        let chopped = |r: Vec<Remark>| {
            r.into_iter()
                .find(|r| matches!(r, Remark::ChoppedUp { .. }))
        };
        let starts: Vec<_> = (9..15).map(|h| study(0, h, 8, None)).collect();
        assert_eq!(
            chopped(say(&starts, &[])),
            Some(Remark::ChoppedUp {
                count: 6,
                average_ms: 8 * MIN,
            })
        );
        assert_eq!(chopped(say(&starts[..4], &[])), None);
        assert_eq!(chopped(on_plan(15, NOW, &starts, &[])), None);
    }

    #[test]
    fn full_sessions_of_a_shorter_plan_are_no_false_starts() {
        let done: Vec<_> = (9..15).map(|h| study(0, h, 25, None)).collect();
        assert!(!says(&on_plan(90, NOW, &done, &[]), "chopped_up"));
    }

    #[test]
    fn the_week_is_compared_with_the_same_point_of_the_last_one() {
        let change = |r: Vec<Remark>| {
            r.into_iter()
                .find(|r| matches!(r, Remark::WeekChange { .. }))
        };
        // Two hours by last Saturday 18:00, and more that evening; four hours this week.
        let sessions = [
            study(8, 9, 120, None),
            study(7, 20, 120, None),
            study(2, 9, 240, None),
        ];
        assert_eq!(
            change(say(&sessions, &[])),
            Some(Remark::WeekChange {
                this_ms: 4 * H,
                last_ms: 2 * H,
            })
        );
        let monday = (TODAY - 5) * D + 18 * H;
        assert_eq!(change(at(monday, &sessions[..1], &[])), None);
        let alike = [study(8, 9, 120, None), study(2, 9, 130, None)];
        assert_eq!(change(say(&alike, &[])), None);
    }

    #[test]
    fn one_subject_taking_over_the_week_is_named() {
        let top = |r: Vec<Remark>| {
            r.into_iter()
                .find(|r| matches!(r, Remark::TopSubject { .. }))
        };
        let sessions = [
            study(3, 9, 180, Some("Fizik II")),
            study(2, 9, 60, Some("Olasılık")),
        ];
        assert_eq!(
            top(say(&sessions, &[])),
            Some(Remark::TopSubject {
                subject: "Fizik II".into(),
                percent: 75,
            })
        );
        assert_eq!(top(say(&sessions[..1], &[])), None);
        // The share is of all the study time, not only of the part with a subject.
        let untagged = [&sessions[..], &[study(4, 9, 60, None)]].concat();
        assert_eq!(top(say(&untagged, &[])), None);
    }

    #[test]
    fn best_hours_come_with_their_share() {
        let mut sessions: Vec<_> = (0..8).map(|d| study(d, 9, 60, None)).collect();
        sessions.push(study(0, 14, 60, None));
        sessions.push(study(1, 14, 60, None));
        let found = say(&sessions, &[])
            .into_iter()
            .find(|r| matches!(r, Remark::BestHours(_)));
        assert_eq!(
            found,
            Some(Remark::BestHours(BestHours {
                start_hour: 8,
                end_hour: 10,
                percent: 80,
            }))
        );
    }

    #[test]
    fn at_most_three_remarks_and_exams_come_before_habits() {
        let mut sessions: Vec<_> = (1..=9).map(|d| study(d, 9, 60, Some("Fizik II"))).collect();
        sessions.push(study(6, 14, 60, Some("Olasılık")));
        let exams = [
            exam("Fizik II", 4, Some(40.0), 12),
            exam("Olasılık", 9, None, 12),
        ];
        let kinds = say(&sessions, &exams);
        assert_eq!(kinds.len(), 3);
        assert!(matches!(kinds[0], Remark::ExamBehind { .. }));
        assert!(matches!(kinds[1], Remark::ExamNeglected { .. }));
        assert!(matches!(kinds[2], Remark::VersusUsual { .. }));
    }

    /// One sitting of `minutes` that ended `ago` minutes before now.
    fn sitting(minutes: Ms, ago: Ms) -> Session {
        let end = NOW - ago * MIN;
        Session {
            start_ms: end - minutes * MIN,
            end_ms: end,
            ..study(0, 0, 0, None)
        }
    }

    #[test]
    fn limits_of_a_long_stretch() {
        let long = |s: &[Session]| says(&say(s, &[]), "long_stretch");
        assert!(long(&[sitting(100, 0)]) && !long(&[sitting(99, 0)]));
        assert!(long(&[sitting(100, 9)]) && !long(&[sitting(100, 10)]));
        // A pause of one minute, then one of two.
        assert!(long(&[sitting(60, 61), sitting(60, 0)]));
        assert!(!long(&[sitting(60, 62), sitting(60, 0)]));
    }

    #[test]
    fn a_long_stretch_comes_before_everything_else() {
        let sessions = [sitting(100, 0), study(1, 9, 60, Some("Olasılık"))];
        let found = say(&sessions, &[exam("Fizik II", 4, Some(40.0), 10)]);
        assert!(matches!(
            found[..2],
            [Remark::LongStretch { .. }, Remark::ExamBehind { .. }]
        ));
    }

    #[test]
    fn limits_of_falling_behind() {
        // Five days are left, today included; `per_day` minutes on each would do it.
        let behind = |sessions: &[Session], per_day: f64, age| {
            let done: Ms = sessions
                .iter()
                .filter(|s| s.subject.as_deref() == Some("Fizik II"))
                .map(|s| s.end_ms - s.start_ms)
                .sum();
            let target = (per_day * 5.0 + (done / MIN) as f64) / 60.0;
            let found = say(sessions, &[exam("Fizik II", 4, Some(target), age)]);
            found.into_iter().find_map(|r| match r {
                Remark::ExamBehind { average_ms, .. } => Some(average_ms / MIN),
                _ => None,
            })
        };
        let hour: Vec<_> = (1..=7).map(|d| study(d, 9, 60, Some("Fizik II"))).collect();
        assert_eq!(behind(&hour, 75.0, 10), None);
        assert_eq!(behind(&hour, 76.0, 10), Some(60));
        let other = [study(1, 9, 60, Some("Olasılık"))];
        assert_eq!(behind(&other, 9.0, 10), None);
        assert_eq!(behind(&other, 10.0, 10), Some(0));
        assert_eq!(behind(&other, 60.0, 2), None);
        assert_eq!(behind(&other, 60.0, 3), Some(0));

        // The average is over a week, or over the whole days a younger exam has had.
        let older = [
            study(8, 9, 70, Some("Fizik II")),
            study(7, 9, 70, Some("Fizik II")),
        ];
        assert_eq!(behind(&older, 60.0, 10), Some(10));
        let young = [
            study(3, 9, 60, Some("Fizik II")),
            study(2, 9, 60, Some("Fizik II")),
        ];
        assert_eq!(behind(&young, 60.0, 3), Some(30));
    }

    #[test]
    fn limits_of_neglect() {
        let neglected = |last: Session, days, age| {
            let sessions = [last, study(1, 9, 60, Some("Fizik II"))];
            says(
                &say(&sessions, &[exam("Kimya", days, None, age)]),
                "exam_neglected",
            )
        };
        let kimya = |days, hour| study(days, hour, 60, Some("Kimya"));
        assert!(neglected(kimya(3, 9), 21, 3));
        assert!(!neglected(kimya(2, 9), 21, 3));
        assert!(!neglected(kimya(3, 9), 22, 3));
        assert!(!neglected(kimya(3, 9), 21, 2));
        // Up to midnight still belongs to the day before.
        assert!(neglected(kimya(3, 23), 21, 3));

        let tagged = |days| {
            let sessions = [study(days, 9, 60, Some("Fizik II"))];
            says(
                &say(&sessions, &[exam("Kimya", 3, None, 10)]),
                "exam_neglected",
            )
        };
        assert!(tagged(13) && !tagged(14));
    }

    #[test]
    fn the_nearest_neglected_exam_is_the_one_named() {
        let sessions = [study(1, 9, 60, Some("Fizik II"))];
        let exams = [exam("Kimya", 9, None, 10), exam("Olasılık", 3, None, 10)];
        assert!(matches!(
            &say(&sessions, &exams)[0],
            Remark::ExamNeglected { title, .. } if title == "Olasılık"
        ));
    }

    #[test]
    fn limits_of_an_unusual_day() {
        let unusual = |mut sessions: Vec<Session>, today| {
            sessions.push(study(0, 9, today, None));
            says(&say(&sessions, &[]), "versus_usual")
        };
        // Off by a quarter, by 15 minutes, from a usual 15 minutes.
        assert!(unusual(habit(5, 80), 100) && !unusual(habit(5, 80), 99));
        assert!(unusual(habit(5, 20), 35) && !unusual(habit(5, 20), 34));
        assert!(unusual(habit(5, 15), 60) && !unusual(habit(5, 14), 60));
        // Four study days within the last fourteen.
        let four_from = |first| (first..first + 4).map(|d| study(d, 9, 60, None)).collect();
        assert!(unusual(four_from(11), 200) && !unusual(four_from(12), 200));
    }

    #[test]
    fn limits_of_a_chopped_up_day() {
        let chopped = |count, minutes, planned| {
            let mut sessions: Vec<_> = (0..count).map(|i| study(0, 9 + i, minutes, None)).collect();
            sessions.push(study(1, 9, minutes, None));
            says(&on_plan(planned, NOW, &sessions, &[]), "chopped_up")
        };
        assert!(chopped(5, 8, 25) && !chopped(4, 8, 25));
        assert!(chopped(5, 12, 25) && !chopped(5, 13, 25));
        assert!(chopped(5, 14, 50) && !chopped(5, 15, 50));
    }

    #[test]
    fn limits_of_a_different_week() {
        let differs = |last, this| {
            let sessions = [study(8, 9, last, None), study(2, 9, this, None)];
            says(&say(&sessions, &[]), "week_change")
        };
        assert!(differs(60, 90) && !differs(60, 89) && !differs(59, 200));
        assert!(differs(300, 360) && !differs(300, 359));
        let monday = (TODAY - 5) * D + 18 * H;
        let last_monday = [study(12, 9, 120, None)];
        assert!(!says(&at(monday, &last_monday, &[]), "week_change"));
    }

    #[test]
    fn limits_of_a_leading_subject() {
        let leads = |first, second| {
            let sessions = [
                study(3, 9, first, Some("Fizik II")),
                study(2, 9, second, Some("Kimya")),
            ];
            says(&say(&sessions, &[]), "top_subject")
        };
        assert!(leads(117, 63) && !leads(116, 64));
        assert!(leads(120, 60) && !leads(119, 60));
        let spelled_two_ways = [
            study(3, 9, 60, Some("Fizik II")),
            study(2, 9, 60, Some("fizik ii")),
            study(1, 9, 60, Some("Kimya")),
        ];
        assert!(says(&say(&spelled_two_ways, &[]), "top_subject"));
    }

    #[test]
    fn best_hours_need_a_quarter_of_the_time() {
        // Two of eight single hours share a window, then two of nine.
        let mut spread: Vec<_> = (1..=7).map(|d| study(d, 3 * d, 60, None)).collect();
        spread.push(study(1, 3, 60, None));
        assert!(says(&say(&spread, &[]), "best_hours"));
        spread.push(study(1, 0, 60, None));
        assert!(!says(&say(&spread, &[]), "best_hours"));
    }
}
