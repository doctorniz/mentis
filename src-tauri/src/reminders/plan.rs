//! What iOS is asked to show (`plugins/shell/ios/Sources/Reminders.swift`). Kept
//! apart from the calls themselves so that it is tested on every platform.

use std::collections::BTreeMap;

use serde::Serialize;

use super::Due;

/// Marks the notifications that are reminders; Swift replaces only those.
pub const PREFIX: &str = "mentis-reminder-";
/// Gives a notification its Snooze and Done.
pub const CATEGORY: &str = "MENTIS_REMINDERS";
/// iOS keeps this many waiting notifications for an app and drops the rest.
pub const MAX_PENDING: usize = 64;

/// One notification to show.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Planned {
    pub req_id: String,
    pub at_ms: i64,
    pub title: String,
    pub body: String,
    pub category_id: &'static str,
    /// The occurrence, which comes back with a tap, Snooze or Done.
    pub user_info: BTreeMap<&'static str, String>,
}

/// The identifier of an occurrence's notification: the same one each time, so
/// that planning it again replaces it. FNV-1a, 64 bits, needs no dependency, and
/// two alike among 64 reminders are not a practical worry.
pub fn req_id(occurrence: &str) -> String {
    let hash = occurrence
        .bytes()
        .fold(0xcbf2_9ce4_8422_2325u64, |hash, byte| {
            (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
        });
    format!("{PREFIX}{hash:016x}")
}

/// The reminders still to come, the earliest first and no more than iOS keeps.
/// The later ones get their turn when the window sends its schedule again: on
/// opening, on every change, and hourly while it runs.
pub fn plan_schedule(mut items: Vec<Due>, vault: Option<&str>, now_ms: i64) -> Vec<Planned> {
    items.retain(|d| d.at_ms > now_ms);
    items.sort_by_key(|d| d.at_ms);
    items.truncate(MAX_PENDING);
    items
        .into_iter()
        .map(|d| {
            let req_id = req_id(&d.id);
            let mut user_info = BTreeMap::from([
                ("id", d.id),
                ("kind", d.kind),
                ("path", d.path),
                ("title", d.title.clone()),
                ("at", d.at),
            ]);
            if let Some(vault) = vault {
                user_info.insert("vault", vault.into());
            }
            Planned {
                req_id,
                at_ms: d.at_ms,
                title: d.title,
                body: d.body,
                category_id: CATEGORY,
                user_info,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    fn due(n: i64) -> Due {
        let (path, at) = (format!("Notes/{n}.md"), "2026-10-11T09:45".to_string());
        Due {
            id: format!("{path}@{at}"),
            at_ms: n,
            title: format!("T{n}"),
            body: "Today".into(),
            kind: "task".into(),
            path,
            at,
        }
    }

    fn times(items: impl IntoIterator<Item = i64>, now: i64) -> Vec<i64> {
        plan_schedule(items.into_iter().map(due).collect(), None, now)
            .iter()
            .map(|p| p.at_ms)
            .collect()
    }

    #[test]
    fn an_occurrence_keeps_its_identifier() {
        // The published FNV-1a 64 values, so that no rewrite changes them unseen.
        assert_eq!(req_id(""), "mentis-reminder-cbf29ce484222325");
        assert_eq!(req_id("a"), "mentis-reminder-af63dc4c8601ec8c");
        assert_eq!(req_id("foobar"), "mentis-reminder-85944171f73967e8");
    }

    #[test]
    fn occurrences_have_identifiers_of_their_own() {
        let mut ids: Vec<String> = [
            "a.md@2026-10-11T09:45",
            "a.md@2026-10-11T09:46",
            "b.md@2026-10-11T09:45",
            "a b.md@2026-10-11T09:45",
            "a@b.md@2026-10-11T09:45",
            "Journal/日記/é.md@2026-10-11T09:45",
            "Journal/日記/e.md@2026-10-11T09:45",
        ]
        .map(String::from)
        .into();
        ids.extend((0..5_000).map(|n| due(n).id));
        let hashed: HashSet<String> = ids.iter().map(|id| req_id(id)).collect();
        assert_eq!(hashed.len(), ids.len());
        for id in hashed {
            let hex = id.strip_prefix(PREFIX).unwrap();
            assert_eq!(hex.len(), 16);
            assert!(hex.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f')));
        }
    }

    #[test]
    fn only_what_is_still_to_come_earliest_first() {
        assert_eq!(times([300, 99, 101, 100, 200], 100), [101, 200, 300]);
        assert!(times([1, 100], 100).is_empty());
        assert!(times([], 100).is_empty());
    }

    #[test]
    fn past_what_ios_keeps_the_latest_are_left_out() {
        let planned = times((1..=200).rev(), 10);
        assert_eq!(planned.len(), MAX_PENDING);
        assert_eq!(planned, (11..=74).collect::<Vec<_>>());
    }

    #[test]
    fn a_request_carries_its_occurrence_as_swift_reads_it() {
        let planned = plan_schedule(vec![due(5)], Some("My vault"), 0);
        assert_eq!(
            serde_json::to_value(&planned).unwrap(),
            serde_json::json!([{
                "reqId": req_id("Notes/5.md@2026-10-11T09:45"),
                "atMs": 5,
                "title": "T5",
                "body": "Today",
                "categoryId": "MENTIS_REMINDERS",
                "userInfo": {
                    "id": "Notes/5.md@2026-10-11T09:45",
                    "kind": "task",
                    "path": "Notes/5.md",
                    "title": "T5",
                    "at": "2026-10-11T09:45",
                    "vault": "My vault",
                },
            }])
        );
        let unnamed = plan_schedule(vec![due(5)], None, 0);
        assert!(!unnamed[0].user_info.contains_key("vault"));
    }

    #[test]
    fn swift_knows_the_same_names() {
        let swift = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("plugins/shell/ios/Sources/Reminders.swift");
        let swift = std::fs::read_to_string(swift).unwrap();
        for name in [PREFIX, CATEGORY] {
            assert!(swift.contains(&format!("\"{name}\"")), "{name}");
        }
    }
}
