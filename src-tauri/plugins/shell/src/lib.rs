//! The app's own hooks into iOS, the counterpart of Android's
//! `ShellPlugin.kt`. The Swift side (`ios/Sources/ShellPlugin.swift`) finds the
//! folder the app shares with its extensions; links that open the app are
//! handed to the app's own code as they arrive. `Reminders.swift` beside it
//! shows reminders, and keeps what is chosen on them.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Runtime, Url};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_shell);

/// The Swift side, once registered.
pub struct Shell<R: Runtime>(#[allow(dead_code)] Handle<R>);

#[cfg(target_os = "ios")]
type Handle<R> = tauri::plugin::PluginHandle<R>;
#[cfg(not(target_os = "ios"))]
type Handle<R> = std::marker::PhantomData<R>;

#[derive(Serialize)]
struct Group<'a> {
    group: &'a str,
}

#[derive(Deserialize)]
struct Folder {
    #[serde(default)]
    path: Option<PathBuf>,
}

#[derive(Serialize)]
struct Requests<T> {
    requests: T,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Permission {
    permission_state: String,
}

impl<R: Runtime> Shell<R> {
    /// The folder shared through an app group.
    pub fn app_group_folder(&self, group: &str) -> Result<PathBuf, String> {
        self.call::<Folder>("appGroupFolder", Group { group })?
            .path
            .ok_or_else(|| format!("the app is not signed for {group}"))
    }

    /// Ask to show notifications if the user was never asked, and wait for the
    /// answer.
    pub fn ask_to_notify(&self) -> Result<(), String> {
        let now = self.call::<Permission>("checkPermissions", ())?;
        if now.permission_state == "prompt" {
            self.call::<Permission>("requestPermissions", ())?;
        }
        Ok(())
    }

    /// Replace the reminders iOS will show; none clears them. Each request is a
    /// `ReminderRequest` of `Reminders.swift`.
    pub fn schedule_reminders<T: Serialize>(&self, requests: &[T]) -> Result<(), String> {
        self.call::<Option<()>>("scheduleReminders", Requests { requests })
            .map(|_| ())
    }

    #[cfg(target_os = "ios")]
    fn call<T: serde::de::DeserializeOwned>(
        &self,
        command: &str,
        payload: impl Serialize,
    ) -> Result<T, String> {
        self.0
            .run_mobile_plugin::<T>(command, payload)
            .map_err(|e| e.to_string())
    }

    #[cfg(not(target_os = "ios"))]
    fn call<T>(&self, _: &str, _: impl Serialize) -> Result<T, String> {
        Err("App groups are an iOS feature.".into())
    }
}

/// `on_open` gets every link that opens the app, whether it was running or
/// this started it. It runs before the web view has loaded in the second case.
pub fn init<R: Runtime>(on_open: fn(&AppHandle<R>, &[Url])) -> TauriPlugin<R> {
    Builder::new("mentis-shell")
        .setup(|app, api| {
            #[cfg(target_os = "ios")]
            {
                use tauri::Manager;
                let handle = api.register_ios_plugin(init_plugin_shell)?;
                app.manage(Shell(handle));
            }
            let _ = (app, api);
            Ok(())
        })
        .on_event(move |app, event| {
            #[cfg(target_os = "ios")]
            if let tauri::RunEvent::Opened { urls } = event {
                on_open(app, urls);
            }
            let _ = (app, event, on_open);
        })
        .build()
}
