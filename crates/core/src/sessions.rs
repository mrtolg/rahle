use crate::model::{Away, Ms, Session, Task};
use crate::timer::MIN_SESSION_MS;

/// Copies the task's title and subject onto the session.
pub fn named<'a>(mut session: Session, tasks: impl IntoIterator<Item = &'a Task>) -> Session {
    let task = tasks.into_iter().find(|t| Some(t.id) == session.task_id);
    session.task = task.map(|t| t.title.clone());
    session.subject = task.and_then(|t| t.subject.clone());
    session
}

pub(crate) fn total_ms(sessions: &[Session]) -> Ms {
    sessions.iter().map(|s| s.end_ms - s.start_ms).sum()
}

/// The log with the time `away` taken out. A session around an absence becomes two.
pub fn without(sessions: Vec<Session>, away: &[Away]) -> Vec<Session> {
    sessions
        .into_iter()
        .flat_map(|session| {
            let (start, end) = (session.start_ms, session.end_ms);
            away.iter()
                .filter(|a| a.from_ms < end && a.to_ms > start)
                .fold(vec![session], |parts, a| {
                    parts.into_iter().flat_map(|s| cut(s, a)).collect()
                })
        })
        .collect()
}

fn cut(session: Session, away: &Away) -> Vec<Session> {
    let from = away.from_ms.max(session.start_ms);
    let to = away.to_ms.min(session.end_ms);
    if from >= to {
        return vec![session];
    }
    [(session.start_ms, from), (to, session.end_ms)]
        .into_iter()
        .filter(|(start, end)| end - start >= MIN_SESSION_MS)
        .map(|(start_ms, end_ms)| Session {
            start_ms,
            end_ms,
            ..session.clone()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Id;

    fn task(id: Id, title: &str, subject: Option<&str>) -> Task {
        Task {
            id,
            title: title.into(),
            subject: subject.map(str::to_string),
            done: false,
            done_at_ms: None,
        }
    }

    fn session(task_id: Option<Id>) -> Session {
        Session {
            start_ms: 0,
            end_ms: 1000,
            task_id,
            task: None,
            subject: None,
        }
    }

    #[test]
    fn a_session_is_named_after_its_task_wherever_that_task_is_now() {
        let list = [task(1, "özet", None)];
        let archive = [task(2, "3. bölüm", Some("Fizik II"))];
        let removed = Some(task(3, "deneme", Some("Kimya")));
        let name = |id| {
            let tasks = list.iter().chain(&archive).chain(&removed);
            let s = named(session(id), tasks);
            (s.task, s.subject)
        };
        assert_eq!(name(Some(1)), (Some("özet".into()), None));
        let physics = (Some("3. bölüm".into()), Some("Fizik II".into()));
        assert_eq!(name(Some(2)), physics);
        assert_eq!(name(Some(3)), (Some("deneme".into()), Some("Kimya".into())));
        assert_eq!(name(Some(4)), (None, None));
        assert_eq!(name(None), (None, None));
    }

    fn cut_all(log: &[(Ms, Ms)], away: &[(Ms, Ms)]) -> Vec<(Ms, Ms)> {
        let log = log.iter().map(|&(start_ms, end_ms)| Session {
            start_ms,
            end_ms,
            ..session(Some(1))
        });
        let away: Vec<Away> = away
            .iter()
            .map(|&(from_ms, to_ms)| Away { from_ms, to_ms })
            .collect();
        without(log.collect(), &away)
            .iter()
            .map(|s| (s.start_ms, s.end_ms))
            .collect()
    }

    #[test]
    fn an_absence_inside_a_session_leaves_the_parts_around_it() {
        assert_eq!(
            cut_all(&[(0, 90_000)], &[(20_000, 30_000), (40_000, 80_000)]),
            [(0, 20_000), (30_000, 40_000), (80_000, 90_000)]
        );
    }

    #[test]
    fn an_absence_over_several_sessions_cuts_each_of_them() {
        let log = [(0, 10_000), (20_000, 30_000), (40_000, 50_000)];
        assert_eq!(
            cut_all(&log, &[(5_000, 45_000)]),
            [(0, 5_000), (45_000, 50_000)]
        );
    }

    #[test]
    fn sessions_an_absence_only_touches_stay_whole() {
        let log = [(0, 10_000), (20_000, 30_000), (40_000, 40_500)];
        assert_eq!(cut_all(&log, &[(10_000, 20_000), (25_000, 25_000)]), log);
        assert_eq!(cut_all(&log, &[]), log);
    }

    #[test]
    fn leftovers_under_a_second_go() {
        assert_eq!(cut_all(&[(0, 10_000)], &[(999, 9_001)]), []);
        assert_eq!(cut_all(&[(0, 10_000)], &[(1_000, 9_500)]), [(0, 1_000)]);
    }

    #[test]
    fn both_parts_keep_the_task() {
        let whole = Session {
            end_ms: 9_000,
            task: Some("özet".into()),
            ..session(Some(4))
        };
        let away = Away {
            from_ms: 3_000,
            to_ms: 6_000,
        };
        let parts = without(vec![whole.clone()], &[away]);
        let first = Session {
            end_ms: 3_000,
            ..whole.clone()
        };
        let second = Session {
            start_ms: 6_000,
            ..whole
        };
        assert_eq!(parts, [first, second]);
    }
}
