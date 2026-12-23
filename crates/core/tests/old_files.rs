//! `contract/data-0.1.1/` was written by version 0.1.1. The other tests save and
//! load with the same code, so only this one notices a stored field or an enum
//! value that changes its name.

use std::path::PathBuf;

use rahle_core::store::{load_sessions, load_state};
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

#[test]
fn files_from_0_1_1_load_whole() {
    let old = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../contract/data-0.1.1");
    // Loading can move a file aside, so it works on a copy.
    let dir = tempfile::tempdir().unwrap();
    for file in ["state.json", "sessions.jsonl"] {
        std::fs::copy(old.join(file), dir.path().join(file)).unwrap();
    }

    let loaded = load_state(dir.path()).unwrap();
    assert_eq!(loaded.recovered_from, None);
    let text = std::fs::read_to_string(old.join("state.json")).unwrap();
    let mut state: Value = serde_json::from_str(&text).unwrap();
    // A setting that is gone since.
    let settings = state["settings"].as_object_mut().unwrap();
    settings.remove("best_hours");
    assert_kept(&state, &to_value(&loaded.state).unwrap(), "state");

    let text = std::fs::read_to_string(old.join("sessions.jsonl")).unwrap();
    let sessions = text.lines().map(|l| serde_json::from_str(l).unwrap());
    assert_kept(
        &Value::Array(sessions.collect()),
        &to_value(load_sessions(dir.path()).unwrap()).unwrap(),
        "sessions",
    );
}
