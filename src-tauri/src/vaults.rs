//! Which folders are vaults: the folder dialog, creating a vault folder, and
//! the recent-vaults list. A folder becomes usable by the `vault_*` file
//! commands only through here, so web content can never name its own folder.
//!
//! On Android a vault is a folder picked through the Storage Access Framework
//! (see `saf`); its root is a `content://` URI with no readable name, so the
//! recent list keeps the name to show alongside it.
//!
//! On iOS a vault is the app's own folder or one picked in Files; a picked
//! folder is reopened at launch through a bookmark (`mentis-folders`).
//!
//! The recent list is app state, not user data: it lives in the app's data
//! folder, and losing it only means picking the folder again.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, State};
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;

use crate::saf::{self, Saf};
use crate::vault_fs::{VaultRoots, root_path};

const RECENT_FILE: &str = "recent-vaults.json";
const MAX_RECENT: usize = 20;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecentEntry {
    pub path: String,
    pub opened_at: u64,
    /// The name to show, for roots whose path does not read as one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentVault {
    path: String,
    name: String,
    available: bool,
}

/// The recent list, most recent first, backed by a JSON file.
pub struct Recents {
    file: PathBuf,
    entries: Mutex<Vec<RecentEntry>>,
}

impl Recents {
    pub fn load(file: PathBuf) -> Self {
        let entries = fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice::<Vec<RecentEntry>>(&b).ok())
            .unwrap_or_default();
        Self {
            file,
            entries: Mutex::new(entries),
        }
    }

    pub fn paths(&self) -> Vec<String> {
        self.entries
            .lock()
            .unwrap()
            .iter()
            .map(|e| e.path.clone())
            .collect()
    }

    fn name_of(&self, path: &str) -> Option<String> {
        self.entries
            .lock()
            .unwrap()
            .iter()
            .find(|e| same_path(&e.path, path))
            .and_then(|e| e.name.clone())
    }

    fn contains(&self, path: &str) -> bool {
        self.entries
            .lock()
            .unwrap()
            .iter()
            .any(|e| same_path(&e.path, path))
    }

    fn touch(&self, path: &str) {
        let name = self.name_of(path);
        self.touch_named(path, name);
    }

    fn touch_named(&self, path: &str, name: Option<String>) {
        let mut entries = self.entries.lock().unwrap();
        entries.retain(|e| !same_path(&e.path, path));
        entries.insert(
            0,
            RecentEntry {
                path: path.to_string(),
                opened_at: now_ms(),
                name,
            },
        );
        entries.truncate(MAX_RECENT);
        self.save(&entries);
    }

    /// A folder that moved keeps its place and name under its new path.
    #[cfg_attr(not(target_os = "ios"), allow(dead_code))]
    fn rename(&self, from: &str, to: &str) {
        let mut entries = self.entries.lock().unwrap();
        for e in entries.iter_mut().filter(|e| same_path(&e.path, from)) {
            e.path = to.to_string();
        }
        self.save(&entries);
    }

    fn forget(&self, path: &str) {
        let mut entries = self.entries.lock().unwrap();
        entries.retain(|e| !same_path(&e.path, path));
        self.save(&entries);
    }

    fn save(&self, entries: &[RecentEntry]) {
        if let Some(dir) = self.file.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_vec_pretty(entries) {
            let _ = fs::write(&self.file, json);
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn same_path(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        a.eq_ignore_ascii_case(b)
    } else {
        a == b
    }
}

/// A canonical path without Windows' `\\?\` prefix, for storage and display.
pub fn display_path(path: &Path) -> String {
    let s = path.to_string_lossy();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

fn folder_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string())
}

/// A name that is safe as a single folder name on every desktop OS.
pub fn valid_folder_name(name: &str) -> Result<String, String> {
    let name = name.trim().trim_end_matches('.').trim();
    let bad = name.is_empty()
        || name == "."
        || name == ".."
        || name
            .chars()
            .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c));
    let reserved = {
        let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
        matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || ((stem.starts_with("COM") || stem.starts_with("LPT"))
                && stem.len() == 4
                && stem.as_bytes()[3].is_ascii_digit())
    };
    if bad || reserved {
        return Err(format!("\"{name}\" cannot be used as a folder name."));
    }
    Ok(name.to_string())
}

/// Make a picked SAF folder usable and put it first in the recent list.
fn open_picked(roots: &VaultRoots, recents: &Recents, picked: saf::Picked) -> String {
    roots.grant_picked(&picked.root);
    recents.touch_named(&picked.root, Some(picked.name));
    picked.root
}

fn open(roots: &VaultRoots, recents: &Recents, folder: &Path) -> Result<String, String> {
    let canonical = roots.grant(folder).map_err(|e| e.to_string())?;
    let path = root_string(&canonical);
    recents.touch(&path);
    Ok(path)
}

/// The root to keep for a folder: on iOS, one inside the app's home is written
/// from home (see `root_path`).
fn root_string(folder: &Path) -> String {
    #[cfg(target_os = "ios")]
    if let Some(home) = std::env::var_os("HOME").and_then(|h| fs::canonicalize(h).ok()) {
        if let Ok(rest) = folder.strip_prefix(&home) {
            return format!("~/{}", rest.to_string_lossy());
        }
    }
    display_path(folder)
}

/// iOS: reopen the folders picked in Files, which need their bookmarks after
/// a restart, and follow any that moved.
#[cfg(target_os = "ios")]
pub fn restore_picked<R: Runtime>(app: &AppHandle<R>, recents: &Recents) {
    let Some(folders) = app.try_state::<mentis_folders::Folders<R>>() else {
        return;
    };
    let picked: Vec<String> = recents
        .paths()
        .into_iter()
        .filter(|p| !p.starts_with("~/"))
        .collect();
    if picked.is_empty() {
        return;
    }
    for found in folders.restore(&picked).unwrap_or_default() {
        if let Some(now) = found.path.filter(|now| *now != found.saved) {
            recents.rename(&found.saved, &now);
        }
    }
}

/// Whether a vault could be in iCloud Drive: one in the app's own folder is not.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn may_be_in_icloud(root: &str) -> bool {
    !root.starts_with("~/")
}

/// iOS: ask iCloud for the files of a vault being opened that are not on the
/// device. They arrive later; coming back to the app picks them up.
fn download_vault<R: Runtime>(app: &AppHandle<R>, root: &str) {
    #[cfg(target_os = "ios")]
    if may_be_in_icloud(root)
        && let Some(folders) = app.try_state::<mentis_folders::Folders<R>>()
    {
        let _ = folders.download_folder(root);
    }
    let _ = (app, root);
}

/// iOS: ask iCloud for a file or folder about to be read, in case it is not on
/// the device. Does not wait: the read goes ahead, and fails as it would have.
pub(crate) fn download_item<R: Runtime>(app: &AppHandle<R>, root: &str, item: &Path) {
    #[cfg(target_os = "ios")]
    if may_be_in_icloud(root)
        && let Some(folders) = app.try_state::<mentis_folders::Folders<R>>()
    {
        let _ = folders.download_item(&item.to_string_lossy());
    }
    let _ = (app, root, item);
}

pub fn recents_file<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("mentis"))
        .join(RECENT_FILE)
}

#[tauri::command]
pub async fn vault_recent(
    recents: State<'_, Recents>,
    saf: State<'_, Saf>,
) -> Result<Vec<RecentVault>, String> {
    Ok(recents
        .paths()
        .into_iter()
        .map(|path| {
            if saf::is_saf(&path) {
                let tree = saf::split(&path, "").0;
                return RecentVault {
                    name: recents.name_of(&path).unwrap_or_else(|| "Vault".into()),
                    available: saf.get().is_ok_and(|b| b.available(&tree)),
                    path,
                };
            }
            RecentVault {
                name: folder_name(&path),
                available: root_path(&path).is_dir(),
                path,
            }
        })
        .collect())
}

/// Asks for a folder. `None` when the user cancels.
#[tauri::command]
pub async fn vault_pick_folder<R: Runtime>(
    app: AppHandle<R>,
    roots: State<'_, VaultRoots>,
    recents: State<'_, Recents>,
    saf: State<'_, Saf>,
) -> Result<Option<String>, String> {
    if cfg!(target_os = "android") {
        let _ = app;
        return Ok(saf
            .get()?
            .pick_folder()?
            .map(|p| open_picked(&roots, &recents, p)));
    }
    let _ = &saf;
    pick_folder_dialog(&app, "Open a folder as a vault".into())?
        .map(|folder| open(&roots, &recents, &folder))
        .transpose()
        .inspect(|root| {
            if let Some(root) = root {
                download_vault(&app, root);
            }
        })
}

/// The desktop folder dialog: the folder chosen, or None if cancelled.
#[cfg(desktop)]
fn pick_folder_dialog<R: Runtime>(
    app: &AppHandle<R>,
    title: String,
) -> Result<Option<PathBuf>, String> {
    Ok(app
        .dialog()
        .file()
        .set_title(title)
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok()))
}

/// The Files folder picker, which keeps access to the folder chosen.
#[cfg(target_os = "ios")]
fn pick_folder_dialog<R: Runtime>(
    app: &AppHandle<R>,
    _: String,
) -> Result<Option<PathBuf>, String> {
    let folders = app
        .try_state::<mentis_folders::Folders<R>>()
        .ok_or("The folder picker is not ready.")?;
    Ok(folders.pick()?.map(|p| PathBuf::from(p.path)))
}

#[cfg(target_os = "android")]
fn pick_folder_dialog<R: Runtime>(_: &AppHandle<R>, _: String) -> Result<Option<PathBuf>, String> {
    Ok(None)
}

/// Where a new vault goes: on iOS the app's own folder, which Files shows as
/// On My iPhone › Mentis; elsewhere a folder the user chooses.
fn new_vault_parent<R: Runtime>(app: &AppHandle<R>, name: &str) -> Result<Option<PathBuf>, String> {
    #[cfg(target_os = "ios")]
    {
        let _ = (app, name);
        let documents = root_path("~/Documents");
        fs::create_dir_all(&documents).map_err(|e| e.to_string())?;
        Ok(Some(documents))
    }
    #[cfg(not(target_os = "ios"))]
    pick_folder_dialog(app, format!("Choose where to create \"{name}\""))
}

/// Asks where to put a new vault, then creates a folder called `name` there.
/// `None` when the user cancels.
#[tauri::command]
pub async fn vault_create<R: Runtime>(
    app: AppHandle<R>,
    roots: State<'_, VaultRoots>,
    recents: State<'_, Recents>,
    saf: State<'_, Saf>,
    name: String,
) -> Result<Option<String>, String> {
    let name = valid_folder_name(&name)?;
    if cfg!(target_os = "android") {
        return Ok(saf
            .get()?
            .create_folder(&name)?
            .map(|p| open_picked(&roots, &recents, p)));
    }
    let Some(parent) = new_vault_parent(&app, &name)? else {
        return Ok(None);
    };
    let folder = parent.join(&name);
    if folder.exists() {
        return Err(format!(
            "A folder named \"{name}\" already exists there. Open it instead, or choose another name."
        ));
    }
    fs::create_dir(&folder).map_err(|e| e.to_string())?;
    open(&roots, &recents, &folder).map(Some)
}

#[tauri::command]
pub async fn vault_open_recent<R: Runtime>(
    app: AppHandle<R>,
    roots: State<'_, VaultRoots>,
    recents: State<'_, Recents>,
    saf: State<'_, Saf>,
    path: String,
) -> Result<String, String> {
    if !recents.contains(&path) {
        return Err("That folder is not in the recent list.".into());
    }
    if saf::is_saf(&path) {
        if !saf.get()?.available(&saf::split(&path, "").0) {
            return Err(
                "Mentis can no longer reach that folder. Open it again to grant access.".into(),
            );
        }
        roots.grant_picked(&path);
        recents.touch(&path);
        return Ok(path);
    }
    let folder = root_path(&path);
    if !folder.is_dir() {
        return Err(format!("The folder {path} is no longer available."));
    }
    open(&roots, &recents, &folder).inspect(|root| download_vault(&app, root))
}

/// Removes a folder from the recent list. The folder itself is untouched.
#[tauri::command]
pub async fn vault_forget<R: Runtime>(
    app: AppHandle<R>,
    roots: State<'_, VaultRoots>,
    recents: State<'_, Recents>,
    path: String,
) -> Result<(), String> {
    recents.forget(&path);
    roots.revoke(&path);
    #[cfg(target_os = "ios")]
    if let Some(folders) = app.try_state::<mentis_folders::Folders<R>>() {
        let _ = folders.forget(&path);
    }
    let _ = app;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file() -> PathBuf {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        std::env::temp_dir()
            .join(format!(
                "mentis-recents-{}-{}-{n}",
                std::process::id(),
                now_ms()
            ))
            .join(RECENT_FILE)
    }

    #[test]
    fn recents_are_most_recent_first_deduplicated_and_persisted() {
        let file = temp_file();
        let recents = Recents::load(file.clone());
        recents.touch("C:/a");
        recents.touch("C:/b");
        recents.touch("C:/a");
        assert_eq!(recents.paths(), vec!["C:/a", "C:/b"]);

        let reloaded = Recents::load(file.clone());
        assert_eq!(reloaded.paths(), vec!["C:/a", "C:/b"]);
        reloaded.forget("C:/a");
        assert_eq!(Recents::load(file).paths(), vec!["C:/b"]);
    }

    #[test]
    fn recents_are_capped() {
        let recents = Recents::load(temp_file());
        for i in 0..(MAX_RECENT + 5) {
            recents.touch(&format!("/v{i}"));
        }
        assert_eq!(recents.paths().len(), MAX_RECENT);
        assert_eq!(recents.paths()[0], format!("/v{}", MAX_RECENT + 4));
    }

    #[test]
    fn an_unreadable_recent_file_is_an_empty_list() {
        let file = temp_file();
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, b"not json").unwrap();
        assert!(Recents::load(file).paths().is_empty());
    }

    #[test]
    fn only_picked_folders_may_be_in_icloud() {
        assert!(!may_be_in_icloud("~/Documents/Notes"));
        assert!(may_be_in_icloud(
            "/private/var/mobile/Library/Mobile Documents/com~apple~CloudDocs/Notes"
        ));
    }

    #[test]
    fn folder_names_are_checked() {
        assert_eq!(valid_folder_name("  My Vault  ").unwrap(), "My Vault");
        for bad in [
            "", "  ", ".", "..", "a/b", "a\\b", "a:b", "what?", "CON", "com1", "lpt9.txt",
        ] {
            assert!(valid_folder_name(bad).is_err(), "{bad:?} should be refused");
        }
        assert!(valid_folder_name("Console").is_ok());
        assert!(valid_folder_name("COM10").is_ok());
    }

    #[test]
    fn display_paths_drop_the_verbatim_prefix() {
        assert_eq!(
            display_path(Path::new(r"\\?\C:\Users\me\Vault")),
            r"C:\Users\me\Vault"
        );
        assert_eq!(display_path(Path::new("/home/me/Vault")), "/home/me/Vault");
    }
}
