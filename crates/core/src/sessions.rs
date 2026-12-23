use crate::model::{Session, Task};

/// Copies the task's title and subject onto the session.
pub fn named<'a>(mut session: Session, tasks: impl IntoIterator<Item = &'a Task>) -> Session {
    let task = tasks.into_iter().find(|t| Some(t.id) == session.task_id);
    session.task = task.map(|t| t.title.clone());
    session.subject = task.and_then(|t| t.subject.clone());
    session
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
}
