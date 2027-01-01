//! What iOS asked the app to show, kept on disk until the web app takes it
//! (`src/components/shell/launch-inbox.ts`): a link can start the app before the
//! web view has loaded, and an extension runs while the app does not. Android
//! keeps the same entries in memory (`Inbox.kt`).
//!
//! The inbox is a folder in the app group's container, which the app and its
//! extensions share:
//!
//! - `<stamp>-<random>.json`: one entry each. The stamp only ever grows, so the
//!   names sort in the order the entries arrived. Each is written under another
//!   name and then renamed, so a reader never sees half an entry and no writer
//!   touches another's.
//! - `shared/`: files an entry refers to, the only ones `inbox_read_file` reads.
//!
//! `Reminders.swift` (`plugins/shell`) adds an entry too, when a reminder is
//! tapped: iOS may stop the app before this side is up, so Swift writes the file
//! itself, under the same kind of name. Snooze and Done go to a folder of their
//! own, `reminder-actions/`, because something else takes them
//! ([`take_actions`]).
//!
//! `ShareInbox.swift` (`gen/apple/ShareExtension`) adds what was shared to
//! Mentis, and copies shared images into `shared/`, mostly while the app is not
//! running. It is a program of its own, so it has its own copy of that writer:
//! change all three together (tested below).

use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};
use tauri::Url;

/// The app group. It must match the entitlements in `gen/apple` (tested below).
pub const APP_GROUP: &str = "group.ink.mentis.app";

/// Unread entries kept. Past it the oldest go first, but never a sign-in
/// callback: those are always kept, so only they can exceed it. A tapped
/// reminder or a share counts like any other entry, but Swift makes no room for
/// it: the next entry added here does.
const MAX_ENTRIES: usize = 100;

/// The entry a link stands for. Any other link is none of the app's business.
/// A sign-in callback keeps its link as it came; the web app checks it.
pub fn entry_for(link: &str) -> Option<Value> {
    let url = Url::parse(link).ok()?;
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return None;
    }
    match (url.scheme(), url.host_str()?, url.path()) {
        ("mentis", "auth", "/dropbox") | ("https", "mentis.ink", "/auth/dropbox") => {
            Some(json!({ "type": "oauth-callback", "url": link }))
        }
        ("mentis", "launch", "/capture") => Some(json!({ "type": "launch", "target": "capture" })),
        ("mentis", "launch", "/task") => Some(json!({ "type": "launch", "target": "task" })),
        ("mentis", "launch", "/journal") => Some(json!({ "type": "launch", "target": "journal" })),
        _ => None,
    }
}

pub struct Inbox {
    dir: PathBuf,
}

/// Held while this process adds or takes entries; the value is the last stamp
/// it used. Other processes need no lock: they only add files of their own.
static LAST_STAMP: Mutex<u64> = Mutex::new(0);

impl Inbox {
    /// The inbox in an app group's folder.
    pub fn in_group(group: &Path) -> Self {
        Self {
            dir: group.join("inbox"),
        }
    }

    /// Where the files of shared entries are.
    pub fn shared(&self) -> PathBuf {
        self.dir.join("shared")
    }

    /// Add an entry after those already there.
    pub fn append(&self, entry: &Value) -> std::io::Result<()> {
        let mut last = LAST_STAMP.lock().unwrap_or_else(|e| e.into_inner());
        std::fs::create_dir_all(&self.dir)?;
        let names = names_in(&self.dir)?;
        if !self.make_room(&names, is_callback(entry)) {
            return Err(std::io::Error::other("the inbox is full"));
        }

        // After every entry here even if the clock was set back.
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_micros() as u64);
        let newest = names.last().map_or(0, |n| stamp_of(n));
        let stamp = now
            .max(newest.saturating_add(1))
            .max(last.saturating_add(1));
        *last = stamp;

        // `Reminders.swift` and `ShareInbox.swift` name theirs the same way:
        // change all three.
        let name = format!("{stamp:020}-{:016x}", random());
        let unfinished = self.dir.join(format!("{name}.tmp"));
        let written = std::fs::File::create(&unfinished)
            .and_then(|mut file| {
                file.write_all(entry.to_string().as_bytes())?;
                file.sync_all()
            })
            .and_then(|()| std::fs::rename(&unfinished, self.dir.join(format!("{name}.json"))));
        if written.is_err() {
            let _ = std::fs::remove_file(&unfinished);
        }
        written
    }

    /// Every entry, oldest first. Each is removed, and handed over only if it
    /// was: no entry is ever returned twice.
    pub fn take(&self) -> std::io::Result<Vec<Value>> {
        drain(&self.dir, |entry| entry["type"].is_string())
    }

    /// Drop the oldest entries that are not sign-in callbacks until one more
    /// fits. False when only callbacks are left and the new one is not.
    fn make_room(&self, names: &[String], for_callback: bool) -> bool {
        let mut excess = (names.len() + 1).saturating_sub(MAX_ENTRIES);
        for name in names {
            if excess == 0 {
                break;
            }
            let path = self.dir.join(name);
            let Ok(bytes) = std::fs::read(&path) else {
                continue;
            };
            let entry = serde_json::from_slice::<Value>(&bytes).unwrap_or_default();
            if is_callback(&entry) || std::fs::remove_file(&path).is_err() {
                continue;
            }
            excess -= 1;
            // Its files have no other way out.
            for file in entry["files"].as_array().into_iter().flatten() {
                if let Some(path) = file["path"].as_str() {
                    let _ = take_file(Path::new(path), &[self.shared()]);
                }
            }
        }
        excess == 0 || for_callback
    }
}

/// Snooze and Done chosen on notifications, kept in an app group's folder by
/// `Reminders.swift`, oldest first and each returned once: `{action, whenMs,
/// untilMs?, item}`, as Android's `Reminders.kt` has them.
pub fn take_actions(group: &Path) -> std::io::Result<Vec<Value>> {
    drain(&group.join("reminder-actions"), |entry| {
        matches!(entry["action"].as_str(), Some("done" | "snooze"))
            && entry["whenMs"].is_i64()
            && ["kind", "path", "title", "at"]
                .iter()
                .all(|key| entry["item"][key].is_string())
    })
}

/// Every entry in a folder, oldest first. Each is removed, and handed over only
/// if it was; one that is not `wanted` is only removed.
fn drain(dir: &Path, wanted: fn(&Value) -> bool) -> std::io::Result<Vec<Value>> {
    let _lock = LAST_STAMP.lock().unwrap_or_else(|e| e.into_inner());
    let mut taken = Vec::new();
    for name in names_in(dir)? {
        let path = dir.join(name);
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        if std::fs::remove_file(&path).is_err() {
            continue;
        }
        if let Ok(entry) = serde_json::from_slice::<Value>(&bytes)
            && wanted(&entry)
        {
            taken.push(entry);
        }
    }
    Ok(taken)
}

/// The names of the entries in a folder, oldest first.
fn names_in(dir: &Path) -> std::io::Result<Vec<String>> {
    let listing = match std::fs::read_dir(dir) {
        Ok(listing) => listing,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut names: Vec<String> = listing
        .filter_map(|file| file.ok()?.file_name().into_string().ok())
        .filter(|name| name.ends_with(".json"))
        .collect();
    names.sort();
    Ok(names)
}

fn is_callback(entry: &Value) -> bool {
    entry["type"] == "oauth-callback"
}

fn stamp_of(name: &str) -> u64 {
    name.split('-')
        .next()
        .and_then(|stamp| stamp.parse().ok())
        .unwrap_or(0)
}

/// Keeps two processes that picked the same stamp apart.
fn random() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    std::hash::RandomState::new().build_hasher().finish()
}

/// The bytes of a file in one of the `roots`, once: it is removed. Nothing
/// outside them, whatever the path says or links to.
pub fn take_file(path: &Path, roots: &[PathBuf]) -> Result<Vec<u8>, String> {
    let file = std::fs::canonicalize(path).map_err(|e| e.to_string())?;
    let shared = roots
        .iter()
        .filter_map(|root| std::fs::canonicalize(root).ok())
        .any(|root| file.starts_with(root));
    if !shared {
        return Err("not a shared file".into());
    }
    let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&file);
    Ok(bytes)
}

/// The folder the app shares with its extensions.
#[cfg(target_os = "ios")]
pub fn group<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.state::<mentis_shell::Shell<R>>()
        .app_group_folder(APP_GROUP)
}

/// The app's inbox.
#[cfg(target_os = "ios")]
pub fn open<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<Inbox, String> {
    group(app).map(|group| Inbox::in_group(&group))
}

/// Keep the links that opened the app, and tell the web app if it is up: a link
/// can arrive after it last looked, or while it is already in front.
#[cfg(target_os = "ios")]
pub fn keep_links<R: tauri::Runtime>(app: &tauri::AppHandle<R>, links: &[Url]) {
    use tauri::Manager;
    for entry in links.iter().filter_map(|link| entry_for(link.as_str())) {
        // Never the link itself: a sign-in callback carries a code.
        if let Err(e) = open(app).and_then(|i| i.append(&entry).map_err(|e| e.to_string())) {
            eprintln!("[inbox] could not keep a link: {e}");
        }
    }
    for view in app.webview_windows().values() {
        let _ = view.eval("window.dispatchEvent(new Event('mentis:inbox'))");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An inbox in a folder of its own, removed afterwards.
    struct Temp(PathBuf);

    impl Temp {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("mentis-inbox-{:016x}", random()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn inbox(&self) -> Inbox {
            Inbox::in_group(&self.0)
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn callback(n: usize) -> Value {
        json!({ "type": "oauth-callback", "url": format!("mentis://auth/dropbox?code={n}") })
    }

    fn text(n: usize) -> Value {
        json!({ "type": "share-text", "text": n.to_string() })
    }

    #[test]
    fn sign_in_links_are_kept_as_they_came() {
        for link in [
            "mentis://auth/dropbox?code=a%2Fb+c&state=S-1_2~3#x=%20",
            "https://mentis.ink/auth/dropbox?code=a%2Fb&state=s",
            "mentis://auth/dropbox?error=access_denied&error_description=No%20thanks",
            "mentis://auth/dropbox",
            "https://mentis.ink/auth/dropbox",
            "MENTIS://auth/dropbox?code=1",
            "HTTPS://mentis.ink/auth/dropbox?code=1",
        ] {
            assert_eq!(
                entry_for(link),
                Some(json!({ "type": "oauth-callback", "url": link })),
                "{link}"
            );
        }
    }

    #[test]
    fn launch_links_name_their_target() {
        for target in ["capture", "task", "journal"] {
            assert_eq!(
                entry_for(&format!("mentis://launch/{target}")),
                Some(json!({ "type": "launch", "target": target }))
            );
        }
    }

    #[test]
    fn other_links_are_ignored() {
        for link in [
            "",
            "mentis:",
            "mentis:auth/dropbox?code=1",
            "mentis:///auth/dropbox?code=1",
            "mentis://auth",
            "mentis://auth/",
            "mentis://auth/dropbox/",
            "mentis://auth/dropbox/more?code=1",
            "mentis://auth/dropboxes?code=1",
            "mentis://auth/Dropbox?code=1",
            "mentis://auth.evil/dropbox?code=1",
            "mentis://mentis.ink/auth/dropbox?code=1",
            "mentis://user@auth/dropbox?code=1",
            "mentis://auth:81/dropbox?code=1",
            "mentis.evil://auth/dropbox?code=1",
            "mentisx://auth/dropbox?code=1",
            "http://mentis.ink/auth/dropbox?code=1",
            "https://mentis.evil/auth/dropbox?code=1",
            "https://mentis.ink.evil.com/auth/dropbox?code=1",
            "https://www.mentis.ink/auth/dropbox?code=1",
            "https://evil.com/auth/dropbox?next=https://mentis.ink/auth/dropbox",
            "https://mentis.ink@evil.com/auth/dropbox?code=1",
            "https://user:pw@mentis.ink/auth/dropbox?code=1",
            "https://mentis.ink:8443/auth/dropbox?code=1",
            "https://mentis.ink/auth/dropbox.html?code=1",
            "https://mentis.ink/?next=/auth/dropbox",
            "https://auth/dropbox?code=1",
            "mentis://launch",
            "mentis://launch/",
            "mentis://launch/settings",
            "mentis://launch/capture/x",
            "mentis://capture",
            "https://launch/capture",
            "file:///auth/dropbox",
            "javascript:alert(1)",
        ] {
            assert_eq!(entry_for(link), None, "{link}");
        }
    }

    #[test]
    fn entries_come_back_in_order_and_once() {
        let temp = Temp::new();
        let sent: Vec<Value> = (0..50).map(text).collect();
        for entry in &sent {
            temp.inbox().append(entry).unwrap();
        }
        // A new `Inbox` has nothing in memory, as after the app was closed.
        assert_eq!(temp.inbox().take().unwrap(), sent);
        assert!(temp.inbox().take().unwrap().is_empty());
        assert_eq!(std::fs::read_dir(&temp.inbox().dir).unwrap().count(), 0);
    }

    #[test]
    fn an_inbox_never_used_is_empty() {
        let temp = Temp::new();
        assert!(temp.inbox().take().unwrap().is_empty());
    }

    #[test]
    fn an_entry_goes_after_one_from_the_future() {
        let temp = Temp::new();
        let inbox = temp.inbox();
        std::fs::create_dir_all(&inbox.dir).unwrap();
        // Written before the clock was set back.
        let future = inbox.dir.join(format!("{:020}-0.json", u64::MAX / 2));
        std::fs::write(future, text(1).to_string()).unwrap();
        inbox.append(&text(2)).unwrap();
        // The stamp is the process's own: put it back for the other tests.
        *LAST_STAMP.lock().unwrap_or_else(|e| e.into_inner()) = 0;
        assert_eq!(inbox.take().unwrap(), [text(1), text(2)]);
    }

    #[test]
    fn two_takes_at_once_share_the_entries_out() {
        let temp = Temp::new();
        for n in 0..60 {
            temp.inbox().append(&text(n)).unwrap();
        }
        let takes: Vec<_> = (0..4)
            .map(|_| {
                let inbox = temp.inbox();
                std::thread::spawn(move || inbox.take().unwrap())
            })
            .collect();
        let taken: usize = takes.into_iter().map(|t| t.join().unwrap().len()).sum();
        assert_eq!(taken, 60);
    }

    #[test]
    fn adding_while_taking_loses_and_repeats_nothing() {
        let temp = Temp::new();
        let inbox = temp.inbox();
        let adding = std::thread::spawn(move || {
            for n in 0..80 {
                inbox.append(&callback(n)).unwrap();
            }
        });
        let mut taken = Vec::new();
        while !adding.is_finished() {
            taken.extend(temp.inbox().take().unwrap());
        }
        adding.join().unwrap();
        taken.extend(temp.inbox().take().unwrap());
        assert_eq!(taken, (0..80).map(callback).collect::<Vec<_>>());
    }

    #[test]
    fn unfinished_and_broken_entries_are_not_handed_over() {
        let temp = Temp::new();
        let inbox = temp.inbox();
        inbox.append(&text(1)).unwrap();
        std::fs::write(inbox.dir.join("1-a.tmp"), "{\"type\":").unwrap();
        std::fs::write(inbox.dir.join("2-b.json"), "{\"type\":").unwrap();
        std::fs::write(inbox.dir.join("3-c.json"), "[]").unwrap();
        assert_eq!(inbox.take().unwrap(), [text(1)]);
        assert!(!inbox.dir.join("2-b.json").exists());
    }

    #[test]
    fn a_full_inbox_drops_the_oldest_but_never_a_callback() {
        let temp = Temp::new();
        let inbox = temp.inbox();
        inbox.append(&callback(0)).unwrap();
        for n in 0..MAX_ENTRIES + 5 {
            inbox.append(&text(n)).unwrap();
        }
        inbox.append(&callback(1)).unwrap();
        let taken = inbox.take().unwrap();
        assert_eq!(taken.len(), MAX_ENTRIES);
        assert_eq!(taken[0], callback(0));
        assert_eq!(taken[1], text(7));
        assert_eq!(taken[MAX_ENTRIES - 1], callback(1));
    }

    #[test]
    fn an_inbox_full_of_callbacks_takes_only_another() {
        let temp = Temp::new();
        let inbox = temp.inbox();
        for n in 0..MAX_ENTRIES {
            inbox.append(&callback(n)).unwrap();
        }
        assert!(inbox.append(&text(0)).is_err());
        inbox.append(&callback(MAX_ENTRIES)).unwrap();
        let all: Vec<Value> = (0..=MAX_ENTRIES).map(callback).collect();
        assert_eq!(inbox.take().unwrap(), all);
    }

    #[test]
    fn a_dropped_share_takes_its_files_with_it_and_no_others() {
        let temp = Temp::new();
        let inbox = temp.inbox();
        std::fs::create_dir_all(inbox.shared()).unwrap();
        let shared = inbox.shared().join("a.png");
        let outside = temp.0.join("b.png");
        std::fs::write(&shared, "a").unwrap();
        std::fs::write(&outside, "b").unwrap();
        inbox
            .append(&json!({ "type": "share-files", "files": [
                { "path": shared, "name": "a.png", "mime": "image/png" },
                { "path": outside, "name": "b.png", "mime": "image/png" },
            ] }))
            .unwrap();
        for n in 0..MAX_ENTRIES {
            inbox.append(&text(n)).unwrap();
        }
        assert!(!shared.exists());
        assert!(outside.exists());
    }

    /// The Android cache folder, the iOS one, and a file beside them.
    fn two_roots(temp: &Temp) -> (Vec<PathBuf>, PathBuf) {
        let roots = vec![temp.0.join("cache").join("shared"), temp.inbox().shared()];
        for root in &roots {
            std::fs::create_dir_all(root.join("sub")).unwrap();
        }
        let secret = temp.0.join("cache").join("secret.txt");
        std::fs::write(&secret, "secret").unwrap();
        (roots, secret)
    }

    #[test]
    fn a_shared_file_is_read_once_from_either_folder() {
        let temp = Temp::new();
        let (roots, _) = two_roots(&temp);
        for root in &roots {
            let file = root.join("sub").join("photo.png");
            std::fs::write(&file, "bytes").unwrap();
            assert_eq!(take_file(&file, &roots).unwrap(), b"bytes");
            assert!(!file.exists());
            assert!(take_file(&file, &roots).is_err());
        }
    }

    #[test]
    fn a_folder_that_is_not_there_does_not_hide_the_other() {
        let temp = Temp::new();
        let (roots, secret) = two_roots(&temp);
        let file = roots[1].join("a.png");
        std::fs::write(&file, "a").unwrap();
        let roots = [temp.0.join("missing"), roots[1].clone()];
        assert!(take_file(&secret, &roots).is_err());
        assert_eq!(take_file(&file, &roots).unwrap(), b"a");
    }

    #[test]
    fn nothing_outside_the_shared_folders_is_read() {
        let temp = Temp::new();
        let (roots, secret) = two_roots(&temp);
        // An entry itself, and a folder whose name starts like an allowed one.
        temp.inbox().append(&text(1)).unwrap();
        let entry = temp
            .inbox()
            .dir
            .join(&names_in(&temp.inbox().dir).unwrap()[0]);
        let beside = temp.0.join("cache").join("shared-not");
        std::fs::create_dir_all(&beside).unwrap();
        std::fs::write(beside.join("x"), "x").unwrap();
        let up = roots[0].join("..").join("secret.txt");
        let across = roots[1].join("sub").join("..").join("..").join("..");
        for path in [
            secret.clone(),
            entry,
            beside.join("x"),
            up,
            across.join("cache").join("secret.txt"),
        ] {
            assert!(path.exists(), "{path:?}");
            assert_eq!(
                take_file(&path, &roots).unwrap_err(),
                "not a shared file",
                "{path:?}"
            );
            assert!(path.exists(), "{path:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_folder_is_not_followed() {
        let temp = Temp::new();
        let (roots, secret) = two_roots(&temp);
        for root in &roots {
            let link = root.join("link");
            std::os::unix::fs::symlink(&secret, &link).unwrap();
            assert!(take_file(&link, &roots).is_err());
        }
        assert!(secret.exists());
    }

    /// As `Reminders.swift` writes one.
    fn write_action(temp: &Temp, stamp: u64, entry: &str) {
        let dir = temp.0.join("reminder-actions");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join(format!("{stamp:020}-{:016x}.json", random())),
            entry,
        )
        .unwrap();
    }

    fn done(path: &str) -> Value {
        json!({
            "action": "done",
            "whenMs": 1_798_000_000_000u64,
            "item": {
                "kind": "task", "path": path, "title": "T", "at": "2026-10-11T09:45", "vault": "V",
            },
        })
    }

    #[test]
    fn notification_choices_come_back_in_order_and_once() {
        let temp = Temp::new();
        let mut snooze = done("b.md");
        snooze["action"] = json!("snooze");
        snooze["untilMs"] = json!(1_798_000_600_000u64);
        write_action(&temp, 20, &done("c.md").to_string());
        write_action(&temp, 3, &done("a.md").to_string());
        write_action(&temp, 10, &snooze.to_string());
        // The inbox is beside them: neither takes the other's.
        temp.inbox().append(&text(1)).unwrap();
        assert_eq!(
            take_actions(&temp.0).unwrap(),
            [done("a.md"), snooze, done("c.md")]
        );
        assert!(take_actions(&temp.0).unwrap().is_empty());
        assert_eq!(temp.inbox().take().unwrap(), [text(1)]);
    }

    #[test]
    fn no_notification_choice_yet_is_none() {
        assert!(take_actions(&Temp::new().0).unwrap().is_empty());
    }

    #[test]
    fn a_broken_notification_choice_does_not_hold_up_the_rest() {
        let temp = Temp::new();
        let mut undated = done("x");
        undated["whenMs"] = Value::Null;
        let mut unknown = done("x");
        unknown["action"] = json!("dismiss");
        let mut nowhere = done("x");
        nowhere["item"]["path"] = Value::Null;
        for (n, entry) in [undated, unknown, nowhere, json!([]), Value::Null]
            .iter()
            .enumerate()
        {
            write_action(&temp, n as u64, &entry.to_string());
        }
        write_action(&temp, 50, "{\"action\":");
        write_action(&temp, 99, &done("a.md").to_string());
        assert_eq!(take_actions(&temp.0).unwrap(), [done("a.md")]);
        let left = std::fs::read_dir(temp.0.join("reminder-actions")).unwrap();
        assert_eq!(left.count(), 0);
    }

    #[test]
    fn a_tapped_reminder_written_by_swift_is_taken_in_turn() {
        let temp = Temp::new();
        let inbox = temp.inbox();
        inbox.append(&text(1)).unwrap();
        let first = names_in(&inbox.dir).unwrap().remove(0);
        let tapped = json!({
            "type": "open-reminder",
            "item": {
                "kind": "event", "path": "Calendar/é @ 1.md", "title": "T", "at": "2026-10-11T09:45",
            },
        });
        let name = format!("{:020}-00000000000000ff.json", stamp_of(&first) + 1);
        std::fs::write(inbox.dir.join(name), tapped.to_string()).unwrap();
        inbox.append(&text(2)).unwrap();
        assert_eq!(inbox.take().unwrap(), [text(1), tapped, text(2)]);
    }

    /// As `ShareInbox.swift` leaves them while the app is closed.
    #[test]
    fn shares_written_by_swift_are_taken_in_turn_and_their_files_once() {
        let temp = Temp::new();
        let inbox = temp.inbox();
        let shared = inbox.shared();
        std::fs::create_dir_all(&shared).unwrap();
        let names = ["IMG_1.HEIC", "é shared.png"];
        let copies = names.map(|name| {
            let copy = shared.join(format!("0f8fad5b-d9cb-469f-a165-70867728950e-{name}"));
            std::fs::write(&copy, name).unwrap();
            copy
        });
        let images = json!({
            "type": "share-files",
            "files": [
                { "path": copies[0], "name": names[0], "mime": "image/heic" },
                { "path": copies[1], "name": names[1], "mime": "image/png" },
            ],
        });
        let link = json!({
            "type": "share-text", "text": "https://example.com/", "subject": "Example Domain",
        });
        for (stamp, entry) in [
            (1_798_000_000_000_001u64, &link),
            (1_798_000_000_000_000, &images),
        ] {
            let name = format!("{stamp:020}-00000000000000ff.json");
            std::fs::write(inbox.dir.join(name), entry.to_string()).unwrap();
        }

        assert_eq!(inbox.take().unwrap(), [images.clone(), link]);
        assert!(inbox.take().unwrap().is_empty());
        for (file, name) in images["files"].as_array().unwrap().iter().zip(names) {
            let path = Path::new(file["path"].as_str().unwrap());
            let roots = [inbox.shared()];
            assert_eq!(take_file(path, &roots).unwrap(), name.as_bytes());
            assert!(take_file(path, &roots).is_err());
        }
    }

    /// Swift adds files of its own: their names must sort with these.
    #[test]
    fn entries_are_named_as_swift_names_them() {
        let temp = Temp::new();
        temp.inbox().append(&text(1)).unwrap();
        let name = names_in(&temp.inbox().dir).unwrap().remove(0);
        let (stamp, random) = name
            .strip_suffix(".json")
            .and_then(|name| name.split_once('-'))
            .unwrap();
        assert_eq!(stamp.len(), 20);
        assert!(stamp.bytes().all(|c| c.is_ascii_digit()));
        assert_eq!(random.len(), 16);
        assert!(
            random
                .bytes()
                .all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'))
        );

        let writer = [
            APP_GROUP,
            "%020llu-%016llx",
            // Microseconds, as `append` counts them.
            "timeIntervalSince1970, 0) * 1_000_000)",
            "newest == .max ? newest : newest + 1",
            "\".tmp\"",
            "\".json\"",
            "\"inbox\"",
        ];
        let reminders = source("plugins/shell/ios/Sources/Reminders.swift");
        for same in
            writer
                .into_iter()
                .chain(["\"reminder-actions\"", "\"open-reminder\"", "mentis:inbox"])
        {
            assert!(reminders.contains(same), "Reminders.swift: {same}");
        }
        let share = source("gen/apple/ShareExtension/ShareInbox.swift");
        for same in writer.into_iter().chain(["\"shared\""]) {
            assert!(share.contains(same), "ShareInbox.swift: {same}");
        }
    }

    /// The entries `launch-inbox.ts` and `share-host.tsx` expect.
    #[test]
    fn the_share_extension_writes_the_entries_the_app_reads() {
        let content = source("gen/apple/ShareExtension/SharedContent.swift");
        for same in [
            "[\"type\": \"share-files\", \"files\": listed]",
            "[\"path\": $0.copy.path, \"name\": $0.name, \"mime\": $0.mime]",
            "[\"type\": \"share-text\", \"text\": text, \"subject\": subject]",
        ] {
            assert!(content.contains(same), "{same}");
        }
    }

    fn source(path: &str) -> String {
        std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join(path)).unwrap()
    }

    #[test]
    fn the_xcode_project_names_the_same_app_group() {
        for file in [
            "mentis_iOS/mentis_iOS.entitlements",
            "ShareExtension/ShareExtension.entitlements",
            "project.yml",
        ] {
            assert!(
                source(&format!("gen/apple/{file}")).contains(APP_GROUP),
                "{file}"
            );
        }
    }
}
