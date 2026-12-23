//! The UI is plain JavaScript, so nothing but these tests notices when a field
//! name or an enum spelling drifts. `contract/` is read by this file and by
//! `ui/js/contract.test.js`; both sides have to agree with it.

use rahle_core::model::{Away, Remark, Settings};
use serde_json::{json, Value};

fn fixture(name: &str) -> Value {
    let path = format!("{}/../../contract/{name}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    serde_json::from_str(&text).unwrap()
}

#[test]
fn default_settings_match_the_shared_fixture() {
    assert_eq!(
        serde_json::to_value(Settings::default()).unwrap(),
        fixture("default-settings.json")
    );
}

#[test]
fn every_option_the_ui_offers_is_a_value_the_core_accepts() {
    let options = fixture("options.json");
    for (field, values) in options.as_object().unwrap() {
        for value in values.as_array().unwrap() {
            let settings: Settings = serde_json::from_value(json!({ field: value }))
                .unwrap_or_else(|e| panic!("{field} = {value}: {e}"));
            assert_eq!(
                &serde_json::to_value(settings).unwrap()[field],
                value,
                "{field}"
            );
        }
    }
}

#[test]
fn remarks_match_the_shared_examples() {
    let examples = fixture("remarks.json");
    let mut kinds = std::collections::BTreeSet::new();
    for example in examples.as_array().unwrap() {
        let remark: Remark =
            serde_json::from_value(example.clone()).unwrap_or_else(|e| panic!("{example}: {e}"));
        assert_eq!(&serde_json::to_value(&remark).unwrap(), example);
        // No wildcard: a new kind has to be added here, and then to the examples.
        kinds.insert(match remark {
            Remark::LongStretch { .. } => 0,
            Remark::ExamBehind { .. } => 1,
            Remark::ExamNeglected { .. } => 2,
            Remark::VersusUsual { .. } => 3,
            Remark::ChoppedUp { .. } => 4,
            Remark::WeekChange { .. } => 5,
            Remark::TopSubject { .. } => 6,
            Remark::BestHours(_) => 7,
            Remark::Learning { .. } => 8,
        });
    }
    assert_eq!(kinds.len(), 9, "every kind needs an example");
}

#[test]
fn absences_are_spelled_the_way_the_ui_reads_them() {
    let away = Away {
        from_ms: 1,
        to_ms: 2,
    };
    let json = json!({ "from_ms": 1, "to_ms": 2 });
    assert_eq!(serde_json::to_value(away).unwrap(), json);
}
