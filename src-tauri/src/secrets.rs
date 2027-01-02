//! API keys in the operating system's credential store: Credential Manager on
//! Windows, the Keychain on macOS and iOS, the Secret Service (GNOME Keyring,
//! KWallet) on Linux. One entry per name, per user of this machine; the OS encrypts
//! it under the login. Nothing is written to the vault or to a file of ours.
//!
//! The web app and the Android app keep keys another way, and the iOS app falls
//! back to it (`src/lib/chat/key-store.ts`).

#[cfg(desktop)]
use keyring::Entry;
#[cfg(target_os = "ios")]
use keyring_core::Entry;

const SERVICE: &str = "app.mentis.llm-keys";

/// Only chat keys live here: the page cannot use this as a general safe.
fn entry(name: &str) -> Result<Entry, String> {
    let ok = name.starts_with("llm:")
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'-' | b'_' | b'.'));
    if !ok {
        return Err("invalid secret name".into());
    }
    open(name).map_err(|e| e.to_string())
}

#[cfg(desktop)]
fn open(name: &str) -> keyring::Result<Entry> {
    Entry::new(SERVICE, name)
}

/// `keyring::Entry` refuses iOS, so this uses the store beneath it. Made without
/// options that store is the local one, so a key never goes to iCloud, and no access
/// group is named, so it stays in the app's own. The policy lets a key be read from
/// the first unlock after a restart, with the phone locked too, and keeps it from
/// moving to another device.
#[cfg(target_os = "ios")]
fn open(name: &str) -> keyring::Result<Entry> {
    use apple_native_keyring_store::protected::Store;

    if keyring_core::get_default_store().is_none() {
        keyring_core::set_default_store(Store::new()?);
    }
    let policy = [("access-policy", "AfterFirstUnlockThisDeviceOnly")];
    Entry::new_with_modifiers(SERVICE, name, &policy.into())
}

/// The saved secret, or none where nothing was saved.
#[tauri::command]
pub fn secret_get(name: String) -> Result<Option<String>, String> {
    match entry(&name)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn secret_set(name: String, value: String) -> Result<(), String> {
    entry(&name)?
        .set_password(&value)
        .map_err(|e| e.to_string())
}

/// Forgets the secret; none saved is not an error.
#[tauri::command]
pub fn secret_delete(name: String) -> Result<(), String> {
    match entry(&name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_chat_key_names_are_accepted() {
        for ok in ["llm:openai", "llm:openrouter", "llm:llamacpp"] {
            assert!(entry(ok).is_ok(), "{ok}");
        }
        for bad in [
            "",
            "openai",
            "llm",
            "other:openai",
            "llm:a b",
            "llm:../x",
            &format!("llm:{}", "a".repeat(80)),
        ] {
            assert!(entry(bad).is_err(), "{bad}");
        }
    }

    /// Talks to the real credential store, which a CI machine may not have:
    /// `cargo test -- --ignored` on a desktop.
    #[cfg(desktop)]
    #[test]
    #[ignore]
    fn a_secret_round_trips_through_the_os_store() {
        let name = "llm:mentis-test-roundtrip".to_string();
        let _ = secret_delete(name.clone());
        assert_eq!(secret_get(name.clone()).unwrap(), None);
        secret_set(name.clone(), "sk-test-123".into()).unwrap();
        assert_eq!(
            secret_get(name.clone()).unwrap().as_deref(),
            Some("sk-test-123")
        );
        secret_set(name.clone(), "sk-test-456".into()).unwrap();
        assert_eq!(
            secret_get(name.clone()).unwrap().as_deref(),
            Some("sk-test-456")
        );
        secret_delete(name.clone()).unwrap();
        assert_eq!(secret_get(name.clone()).unwrap(), None);
        secret_delete(name).unwrap();
    }

    /// CI builds the iOS app but not its Rust tests, so neither of these is
    /// compiled or run there.
    #[cfg(target_os = "ios")]
    #[test]
    fn a_keychain_entry_stays_on_the_device_and_in_the_app() {
        use apple_native_keyring_store::protected::{AccessPolicy, Cred};

        let entry = entry("llm:mentis-test-options").unwrap();
        let cred = entry.as_any().downcast_ref::<Cred>().unwrap();
        assert_eq!(
            cred.access_policy,
            AccessPolicy::AfterFirstUnlockThisDeviceOnly
        );
        assert!(!cred.cloud_synchronize);
        assert_eq!(cred.access_group, None);
    }

    /// Needs the Keychain, so a signed app on a device.
    #[cfg(target_os = "ios")]
    #[test]
    #[ignore]
    fn a_secret_round_trips_through_the_keychain() {
        let name = "llm:mentis-test-roundtrip".to_string();
        let _ = secret_delete(name.clone());
        assert_eq!(secret_get(name.clone()).unwrap(), None);
        secret_set(name.clone(), "sk-test-123".into()).unwrap();
        assert_eq!(
            secret_get(name.clone()).unwrap().as_deref(),
            Some("sk-test-123")
        );
        secret_set(name.clone(), "sk-test-456".into()).unwrap();
        assert_eq!(
            secret_get(name.clone()).unwrap().as_deref(),
            Some("sk-test-456")
        );
        secret_delete(name.clone()).unwrap();
        assert_eq!(secret_get(name.clone()).unwrap(), None);
        secret_delete(name).unwrap();
    }
}
