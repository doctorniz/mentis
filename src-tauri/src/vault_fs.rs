//! File access for an open vault. Every command takes the vault's root folder
//! and a vault-relative path; a root is only usable while it is the open
//! vault (granted when the user picks or reopens it), and a path can never
//! leave its root.
//!
//! A root is either a folder path or, on Android, a folder picked through the
//! Storage Access Framework (`content://…`, see `saf`); the commands take
//! both, so the window does not need to know which.
//!
//! Commands are async so they run off the UI thread.

use std::collections::HashSet;
use std::ffi::OsString;
use std::fs;
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Runtime, State};

use crate::saf::{self, Saf};

#[derive(Default)]
pub struct VaultRoots {
    folders: Mutex<HashSet<PathBuf>>,
    picked: Mutex<HashSet<String>>,
}

/// Where a vault path lives: a file on disk, or a document in a picked tree.
pub(crate) enum Target {
    Local(PathBuf),
    Saf { tree: String, path: String },
}

impl VaultRoots {
    /// Lets commands use `root`, and no other vault: one vault is open at a
    /// time. Called only for folders the user chose.
    pub fn grant(&self, root: &Path) -> io::Result<PathBuf> {
        let canonical = fs::canonicalize(root)?;
        self.picked.lock().unwrap().clear();
        let mut folders = self.folders.lock().unwrap();
        folders.clear();
        folders.insert(canonical.clone());
        Ok(canonical)
    }

    /// Lets commands use a picked SAF root, and no other vault.
    pub fn grant_picked(&self, root: &str) {
        self.folders.lock().unwrap().clear();
        let mut picked = self.picked.lock().unwrap();
        picked.clear();
        picked.insert(root.to_string());
    }

    pub fn revoke(&self, root: &str) {
        if saf::is_saf(root) {
            self.picked.lock().unwrap().remove(root);
        } else if let Ok(canonical) = fs::canonicalize(root_path(root)) {
            self.folders.lock().unwrap().remove(&canonical);
        }
    }

    pub(crate) fn resolve(&self, root: &str, rel: &str) -> Result<PathBuf, String> {
        let root = fs::canonicalize(root_path(root))
            .map_err(|e| format!("vault folder unavailable: {e}"))?;
        if !self.folders.lock().unwrap().contains(&root) {
            return Err("vault folder has not been opened".into());
        }
        resolve_in(&root, rel)
    }

    pub(crate) fn target(&self, root: &str, rel: &str) -> Result<Target, String> {
        if !saf::is_saf(root) {
            return self.resolve(root, rel).map(Target::Local);
        }
        if !self.picked.lock().unwrap().contains(root) {
            return Err("vault folder has not been opened".into());
        }
        saf::check_rel(rel)?;
        let (tree, path) = saf::split(root, rel);
        Ok(Target::Saf { tree, path })
    }
}

/// A vault root as a path. On iOS a root inside the app's own folder is
/// written from home (`~/Documents/Notes`): that folder moves when the app is
/// reinstalled or updated, so a full path would stop pointing at it.
pub fn root_path(root: &str) -> PathBuf {
    #[cfg(target_os = "ios")]
    if let (Some(rest), Some(home)) = (root.strip_prefix("~/"), std::env::var_os("HOME")) {
        return PathBuf::from(home).join(rest);
    }
    PathBuf::from(root)
}

/// `rel` joined onto `root`, refusing anything that could land outside it:
/// absolute paths, `..`, drive prefixes, alternate data streams, and symlinks
/// that point out of the vault.
pub fn resolve_in(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel = rel.trim_matches('/');
    let mut path = root.to_path_buf();
    for seg in rel.split('/').filter(|s| !s.is_empty()) {
        let bad = seg == "."
            || seg == ".."
            || seg.contains('\\')
            || seg.contains(':')
            || !matches!(
                Path::new(seg).components().next(),
                Some(Component::Normal(_))
            );
        if bad {
            return Err(format!("invalid vault path: {rel}"));
        }
        path.push(seg);
    }

    // The deepest part that exists must still be inside the root once links
    // are followed.
    let mut existing = path.as_path();
    while !existing.exists() {
        match existing.parent() {
            Some(parent) => existing = parent,
            None => break,
        }
    }
    let real = fs::canonicalize(existing).map_err(|e| e.to_string())?;
    if !real.starts_with(root) {
        return Err(format!("path leaves the vault: {rel}"));
    }

    // A link to something missing does not "exist", so the check above skips
    // it, yet writing or copying through it would create its target wherever
    // that is. Refuse any such link on the way.
    let mut walk = root.to_path_buf();
    for seg in rel.split('/').filter(|s| !s.is_empty()) {
        walk.push(seg);
        match fs::symlink_metadata(&walk) {
            Ok(meta) if meta.file_type().is_symlink() && fs::canonicalize(&walk).is_err() => {
                return Err(format!("path leaves the vault: {rel}"));
            }
            Ok(_) => {}
            Err(_) => break,
        }
    }
    Ok(path)
}

fn err(e: io::Error) -> String {
    e.to_string()
}

/// Writes `bytes` to `path` so that a crash or power cut leaves either the old
/// file or the new one, never a mix: the bytes go to a hidden file beside it,
/// reach the disk, and then replace it in one rename. If the rename is refused
/// (another program holds the file open on Windows), the file is written in
/// place as before.
fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "not a file path"))?;
    // Unique per write, so two saves of one file at once never share a temp file.
    let mut temp_name = OsString::from(".");
    temp_name.push(name);
    temp_name.push(format!(
        ".{}.mentis-tmp",
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let temp = path.with_file_name(temp_name);

    let staged = (|| {
        let mut file = fs::File::create(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()
    })();
    if let Err(e) = staged {
        let _ = fs::remove_file(&temp);
        return Err(e);
    }
    if fs::rename(&temp, path).is_ok() {
        return Ok(());
    }
    let _ = fs::remove_file(&temp);
    fs::write(path, bytes)
}

fn millis(t: io::Result<std::time::SystemTime>) -> Option<f64> {
    t.ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_millis() as f64)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stat {
    size: u64,
    is_directory: bool,
    mtime: Option<f64>,
    birthtime: Option<f64>,
}

/// Run a SAF call on a blocking thread. Each one waits on Android's document
/// provider; on the async runtime's few workers that would cap how many the
/// indexer can keep in flight.
async fn on_saf_thread<T: Send + 'static>(
    saf: &Saf,
    f: impl FnOnce(&dyn saf::SafBackend) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let saf = saf.clone();
    tauri::async_runtime::spawn_blocking(move || f(saf.get()?))
        .await
        .map_err(|e| e.to_string())?
}

fn stat_of_saf(s: saf::SafStat) -> Stat {
    Stat {
        size: s.size,
        is_directory: s.is_directory,
        mtime: s.mtime,
        birthtime: None,
    }
}

fn not_found(path: &str) -> String {
    format!("not found: {path}")
}

fn stat_of(meta: &fs::Metadata) -> Stat {
    Stat {
        size: meta.len(),
        is_directory: meta.is_dir(),
        mtime: millis(meta.modified()),
        birthtime: millis(meta.created()),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    name: String,
    #[serde(flatten)]
    stat: Stat,
}

#[tauri::command]
pub async fn vault_read<R: Runtime>(
    app: AppHandle<R>,
    roots: State<'_, VaultRoots>,
    saf: State<'_, Saf>,
    root: String,
    path: String,
) -> Result<Response, String> {
    match roots.target(&root, &path)? {
        Target::Local(full) => {
            crate::vaults::download_item(&app, &root, &full);
            fs::read(full).map(Response::new).map_err(err)
        }
        Target::Saf { tree, path } => {
            on_saf_thread(&saf, move |b| saf::read(b, &tree, &path).map(Response::new)).await
        }
    }
}

/// The bytes travel as the raw request body; root and path as headers.
#[tauri::command]
pub async fn vault_write(
    roots: State<'_, VaultRoots>,
    saf: State<'_, Saf>,
    request: Request<'_>,
) -> Result<(), String> {
    let header = |name: &str| -> Result<String, String> {
        let raw = request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| format!("missing {name}"))?;
        urlencoding_decode(raw)
    };
    let target = roots.target(&header("x-vault-root")?, &header("x-vault-path")?)?;
    // Android's bridge delivers the bytes as a JSON array rather than raw.
    let json_bytes;
    let bytes: &[u8] = match request.body() {
        InvokeBody::Raw(bytes) => bytes,
        InvokeBody::Json(value) => {
            json_bytes = serde_json::from_value::<Vec<u8>>(value.clone())
                .map_err(|_| "expected bytes".to_string())?;
            &json_bytes
        }
    };
    match target {
        Target::Local(full) => write_atomic(&full, bytes).map_err(err),
        Target::Saf { tree, path } => {
            let bytes = bytes.to_vec();
            on_saf_thread(&saf, move |b| saf::write(b, &tree, &path, &bytes)).await
        }
    }
}

fn urlencoding_decode(s: &str) -> Result<String, String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|e| e.to_string())?;
            out.push(u8::from_str_radix(hex, 16).map_err(|e| e.to_string())?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn vault_exists(
    roots: State<'_, VaultRoots>,
    saf: State<'_, Saf>,
    root: String,
    path: String,
) -> Result<bool, String> {
    Ok(match roots.target(&root, &path) {
        Ok(Target::Local(full)) => full.exists(),
        Ok(Target::Saf { tree, path }) => on_saf_thread(&saf, move |b| b.stat(&tree, &path))
            .await?
            .is_some(),
        Err(_) => false,
    })
}

#[tauri::command]
pub async fn vault_stat(
    roots: State<'_, VaultRoots>,
    saf: State<'_, Saf>,
    root: String,
    path: String,
) -> Result<Stat, String> {
    match roots.target(&root, &path)? {
        Target::Local(full) => fs::metadata(full).map(|m| stat_of(&m)).map_err(err),
        Target::Saf { tree, path } => {
            on_saf_thread(&saf, move |b| {
                b.stat(&tree, &path)?
                    .map(stat_of_saf)
                    .ok_or_else(|| not_found(&path))
            })
            .await
        }
    }
}

#[tauri::command]
pub async fn vault_mkdir(
    roots: State<'_, VaultRoots>,
    saf: State<'_, Saf>,
    root: String,
    path: String,
) -> Result<(), String> {
    match roots.target(&root, &path)? {
        Target::Local(full) => fs::create_dir_all(full).map_err(err),
        Target::Saf { tree, path } => on_saf_thread(&saf, move |b| b.mkdirs(&tree, &path)).await,
    }
}

/// One call per folder, with each entry's size and times, so listing a folder
/// never needs a round trip per file.
#[tauri::command]
pub async fn vault_read_dir<R: Runtime>(
    app: AppHandle<R>,
    roots: State<'_, VaultRoots>,
    saf: State<'_, Saf>,
    root: String,
    path: String,
) -> Result<Vec<DirEntry>, String> {
    let full = match roots.target(&root, &path)? {
        Target::Local(full) => full,
        Target::Saf { tree, path } => {
            let entries = on_saf_thread(&saf, move |b| b.list(&tree, &path)).await?;
            return Ok(entries
                .into_iter()
                .map(|e| DirEntry {
                    name: e.name,
                    stat: stat_of_saf(e.stat),
                })
                .collect());
        }
    };
    crate::vaults::download_item(&app, &root, &full);
    let mut out = Vec::new();
    for entry in fs::read_dir(full).map_err(err)? {
        let entry = entry.map_err(err)?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        // Follows symlinks, as the browser adapters see the target.
        let Ok(meta) = fs::metadata(entry.path()) else {
            continue;
        };
        out.push(DirEntry {
            name,
            stat: stat_of(&meta),
        });
    }
    Ok(out)
}

#[tauri::command]
pub async fn vault_rename(
    roots: State<'_, VaultRoots>,
    saf: State<'_, Saf>,
    root: String,
    from: String,
    to: String,
) -> Result<(), String> {
    match (roots.target(&root, &from)?, roots.target(&root, &to)?) {
        (Target::Local(from), Target::Local(to)) => fs::rename(from, to).map_err(err),
        (Target::Saf { tree, path: from }, Target::Saf { path: to, .. }) => {
            on_saf_thread(&saf, move |b| b.rename(&tree, &from, &to)).await
        }
        _ => Err("cannot move between vaults".into()),
    }
}

#[tauri::command]
pub async fn vault_copy(
    roots: State<'_, VaultRoots>,
    saf: State<'_, Saf>,
    root: String,
    from: String,
    to: String,
) -> Result<(), String> {
    match (roots.target(&root, &from)?, roots.target(&root, &to)?) {
        (Target::Local(from), Target::Local(to)) => fs::copy(from, to).map(|_| ()).map_err(err),
        (Target::Saf { tree, path: from }, Target::Saf { path: to, .. }) => {
            on_saf_thread(&saf, move |b| {
                let bytes = saf::read(b, &tree, &from)?;
                saf::write(b, &tree, &to, &bytes)
            })
            .await
        }
        _ => Err("cannot copy between vaults".into()),
    }
}

/// A file, or an empty folder.
#[tauri::command]
pub async fn vault_remove(
    roots: State<'_, VaultRoots>,
    saf: State<'_, Saf>,
    root: String,
    path: String,
) -> Result<(), String> {
    let full = match roots.target(&root, &path)? {
        Target::Local(full) => full,
        Target::Saf { tree, path } => {
            return on_saf_thread(&saf, move |b| {
                let stat = b.stat(&tree, &path)?.ok_or_else(|| not_found(&path))?;
                // Only an empty folder, as on disk.
                if stat.is_directory && !b.list(&tree, &path)?.is_empty() {
                    return Err(format!("folder is not empty: {path}"));
                }
                b.delete(&tree, &path)
            })
            .await;
        }
    };
    if fs::symlink_metadata(&full).map_err(err)?.is_dir() {
        fs::remove_dir(full).map_err(err)
    } else {
        fs::remove_file(full).map_err(err)
    }
}

#[tauri::command]
pub async fn vault_remove_dir(
    roots: State<'_, VaultRoots>,
    saf: State<'_, Saf>,
    root: String,
    path: String,
) -> Result<(), String> {
    if path.trim_matches('/').is_empty() {
        return Err("refusing to remove the vault folder itself".into());
    }
    match roots.target(&root, &path)? {
        Target::Local(full) => fs::remove_dir_all(full).map_err(err),
        Target::Saf { tree, path } => on_saf_thread(&saf, move |b| b.delete(&tree, &path)).await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "mentis-vault-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(dir.join("notes")).unwrap();
        fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn writes_replace_the_file_and_leave_no_temp_files() {
        let root = temp_root();
        let note = root.join("notes").join("a.md");
        write_atomic(&note, b"first").unwrap();
        write_atomic(&note, b"second, longer").unwrap();
        assert_eq!(fs::read(&note).unwrap(), b"second, longer");
        write_atomic(&note, b"3").unwrap();
        assert_eq!(fs::read(&note).unwrap(), b"3");
        let names: Vec<_> = fs::read_dir(root.join("notes"))
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, vec![OsString::from("a.md")]);
    }

    #[test]
    fn a_write_into_a_missing_folder_fails_cleanly() {
        let root = temp_root();
        let missing = root.join("no-such-folder").join("a.md");
        assert!(write_atomic(&missing, b"x").is_err());
        assert!(!root.join("no-such-folder").exists());
    }

    #[test]
    fn resolves_plain_vault_paths() {
        let root = temp_root();
        assert_eq!(
            resolve_in(&root, "notes/a.md").unwrap(),
            root.join("notes").join("a.md")
        );
        assert_eq!(resolve_in(&root, "/notes/").unwrap(), root.join("notes"));
        assert_eq!(resolve_in(&root, "").unwrap(), root);
        // Parents that do not exist yet are fine; mkdir creates them.
        assert!(resolve_in(&root, "new/deeper/x.md").is_ok());
    }

    #[test]
    fn refuses_paths_that_leave_the_vault() {
        let root = temp_root();
        for bad in [
            "../x",
            "notes/../../x",
            "./x",
            "C:/Windows",
            "a\\..\\b",
            "notes/a.md:stream",
        ] {
            assert!(resolve_in(&root, bad).is_err(), "{bad} should be refused");
        }
    }

    /// A link in the vault, or None where this system will not make one
    /// (Windows without Developer Mode).
    fn link(target: &Path, at: &Path) -> Option<()> {
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(target, at);
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_file(target, at);
        made.ok()
    }

    #[test]
    fn links_to_missing_targets_are_refused() {
        let root = temp_root();
        let outside = temp_root().join("escaped.md");
        if link(&outside, &root.join("notes").join("trap.md")).is_none() {
            eprintln!("skipped: this system cannot make symlinks");
            return;
        }
        assert!(resolve_in(&root, "notes/trap.md").is_err());
        assert!(!outside.exists());
        // An ordinary missing file is still fine to create.
        assert!(resolve_in(&root, "notes/new.md").is_ok());
    }

    #[test]
    fn ungranted_roots_are_refused() {
        let roots = VaultRoots::default();
        let root = temp_root();
        let root_str = root.to_string_lossy().to_string();
        assert!(roots.resolve(&root_str, "notes").is_err());
        roots.grant(&root).unwrap();
        assert!(roots.resolve(&root_str, "notes").is_ok());
    }

    #[test]
    fn opening_a_vault_closes_the_last_one() {
        let roots = VaultRoots::default();
        let (a, b) = (temp_root(), temp_root());
        let (a_str, b_str) = (
            a.to_string_lossy().to_string(),
            b.to_string_lossy().to_string(),
        );
        roots.grant(&a).unwrap();
        roots.grant(&b).unwrap();
        assert!(roots.resolve(&a_str, "notes").is_err());
        assert!(roots.resolve(&b_str, "notes").is_ok());

        let tree = "content://com.android.externalstorage.documents/tree/primary%3ANotes";
        roots.grant_picked(tree);
        assert!(roots.resolve(&b_str, "notes").is_err());
        assert!(roots.target(tree, "notes").is_ok());
        roots.grant(&a).unwrap();
        assert!(roots.target(tree, "notes").is_err());
    }

    #[test]
    fn decodes_percent_encoded_headers() {
        assert_eq!(urlencoding_decode("a%20b%2Fc").unwrap(), "a b/c");
        assert_eq!(urlencoding_decode("%E2%9C%93").unwrap(), "✓");
        assert_eq!(urlencoding_decode("plain").unwrap(), "plain");
    }
}
