//! Each `contract/data-*/` folder holds files as that version wrote them. The
//! other tests save and load with the same code, so only these notice a stored
//! field or an enum value that changes its name.

use std::path::PathBuf;

use rahle_core::store::{load_away, load_done, load_sessions, load_state};
use serde_json::{to_value, Value};

/// Checks that everything in `old` came back under its name with its value.
fn assert_kept(old: &Value, new: &Value, path: &str) {
    match old {
        Value::Object(fields) => {
            for (name, value) in fields {
                assert_kept(value, &new[name], &format!("{path}.{name}"));
            }
        }
        Value::Array(items) => {
            assert_eq!(new.as_array().map(Vec::len), Some(items.len()), "{path}");
            for (i, item) in items.iter().enumerate() {
                assert_kept(item, &new[i], &format!("{path}[{i}]"));
            }
        }
        _ => assert_eq!(new, old, "{path}"),
    }
}

fn assert_loads_whole(version: &str, settings_gone_since: &[&str]) {
    let old = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../contract")
        .join(format!("data-{version}"));
    // Loading can move a file aside, so it works on a copy.
    let dir = tempfile::tempdir().unwrap();
    for entry in std::fs::read_dir(&old).unwrap() {
        let entry = entry.unwrap();
        std::fs::copy(entry.path(), dir.path().join(entry.file_name())).unwrap();
    }

    let loaded = load_state(dir.path()).unwrap();
    assert_eq!(loaded.recovered_from, None);
    let text = std::fs::read_to_string(old.join("state.json")).unwrap();
    let mut state: Value = serde_json::from_str(&text).unwrap();
    let settings = state["settings"].as_object_mut().unwrap();
    for name in settings_gone_since {
        settings.remove(*name);
    }
    assert_kept(&state, &to_value(&loaded.state).unwrap(), "state");

    // Version 0.1.1 had only the sessions.
    let lines = |file: &str| {
        let text = std::fs::read_to_string(old.join(file)).unwrap_or_default();
        Value::Array(
            text.lines()
                .map(|l| serde_json::from_str(l).unwrap())
                .collect(),
        )
    };
    for (file, new) in [
        (
            "sessions.jsonl",
            to_value(load_sessions(dir.path()).unwrap()),
        ),
        ("away.jsonl", to_value(load_away(dir.path()).unwrap())),
        ("done.jsonl", to_value(load_done(dir.path()).unwrap())),
    ] {
        assert_kept(&lines(file), &new.unwrap(), file);
    }
}

#[test]
fn files_from_0_1_1_load_whole() {
    assert_loads_whole("0.1.1", &["best_hours"]);
}

#[test]
fn files_from_0_1_2_load_whole() {
    assert_loads_whole("0.1.2", &[]);
}
