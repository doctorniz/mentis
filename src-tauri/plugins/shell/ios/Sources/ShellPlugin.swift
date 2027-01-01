import Foundation
import Tauri
import UserNotifications
import WebKit

struct AppGroupArgs: Decodable {
  let group: String
}

struct AppGroupResult: Encodable {
  let path: String?
}

struct ScheduleRemindersArgs: Decodable {
  let requests: [ReminderRequest]
}

struct PermissionResult: Encodable {
  let permissionState: String
}

/// The app's own hooks into iOS.
class ShellPlugin: Plugin {
  /// Made with the plugin, before the app has launched (see `Reminders.init`).
  private let reminders = Reminders()

  @objc public override func load(webview: WKWebView) {
    reminders.webView = webview
  }

  /// `{path}`: the folder the app shares with its extensions, or nil when the
  /// app was signed without that app group.
  @objc public func appGroupFolder(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(AppGroupArgs.self)
    let folder = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: args.group)
    invoke.resolve(AppGroupResult(path: folder?.path))
  }

  /// Replace the reminders iOS will show; none clears them.
  @objc public func scheduleReminders(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ScheduleRemindersArgs.self)
    reminders.schedule(args.requests) { invoke.resolve() }
  }

  /// `{permissionState}`: whether the app may notify. Quiet (provisional)
  /// delivery counts as granted.
  @objc public override func checkPermissions(_ invoke: Invoke) {
    UNUserNotificationCenter.current().getNotificationSettings { settings in
      let state: String
      switch settings.authorizationStatus {
      case .authorized, .ephemeral, .provisional:
        state = "granted"
      case .denied:
        state = "denied"
      default:
        state = "prompt"
      }
      invoke.resolve(PermissionResult(permissionState: state))
    }
  }

  @objc public override func requestPermissions(_ invoke: Invoke) {
    UNUserNotificationCenter.current().requestAuthorization(options: [.badge, .alert, .sound]) {
      granted, error in
      if let error = error {
        invoke.reject(error.localizedDescription)
        return
      }
      invoke.resolve(PermissionResult(permissionState: granted ? "granted" : "denied"))
    }
  }
}

@_cdecl("init_plugin_shell")
public func initPlugin() -> Plugin {
  return ShellPlugin()
}
