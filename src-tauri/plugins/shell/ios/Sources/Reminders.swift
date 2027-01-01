import Foundation
import UserNotifications
import WebKit

/// One notification to show, as planned in `src-tauri/src/reminders.rs`.
struct ReminderRequest: Decodable {
  let reqId: String
  let atMs: Int64
  let title: String
  let body: String
  let categoryId: String
  /// The occurrence: `id`, `kind`, `path`, `title`, `at` and, if known, `vault`.
  let userInfo: [String: String]
}

/// Reminders as system notifications, which iOS shows while the app is not
/// running. Their Snooze and Done do not open the app, and iOS may start it in
/// the background only to hand over the choice and stop it again before the
/// Rust side or the web view is up. So each choice is on disk before iOS is told
/// it was handled, and is read from there when the app is next in front.
class Reminders: NSObject, UNUserNotificationCenterDelegate {
  // These match the Rust side, which tests that they do (`inbox.rs`, `reminders.rs`).
  private static let appGroup = "group.ink.mentis.app"
  private static let inboxFolder = "inbox"
  private static let actionsFolder = "reminder-actions"
  private static let prefix = "mentis-reminder-"
  private static let category = "MENTIS_REMINDERS"

  private static let snooze = "SNOOZE"
  private static let done = "DONE"
  private static let snoozeSeconds: TimeInterval = 10 * 60

  /// Told when a tapped reminder is in the inbox, if it is up by then.
  weak var webView: WKWebView?

  /// The system holds the delegate weakly and hands over the tap that started the
  /// app as soon as it has launched: make this early, and keep it.
  override init() {
    super.init()
    UNUserNotificationCenter.current().delegate = self
    registerCategory()
  }

  /// No option to open the app, and none to hear of a dismissal: swiping a
  /// reminder away does not settle it.
  private func registerCategory() {
    UNUserNotificationCenter.current().setNotificationCategories([
      UNNotificationCategory(
        identifier: Self.category,
        actions: [
          UNNotificationAction(identifier: Self.snooze, title: "Snooze 10 min", options: []),
          UNNotificationAction(identifier: Self.done, title: "Done", options: []),
        ],
        intentIdentifiers: [],
        options: [])
    ])
  }

  /// Make `requests` the only reminders waiting. Those already shown stay.
  func schedule(_ requests: [ReminderRequest], completion: @escaping () -> Void) {
    registerCategory()
    let center = UNUserNotificationCenter.current()
    center.getPendingNotificationRequests { pending in
      // The others are replaced by adding one with the same identifier.
      let kept = Set(requests.map(\.reqId))
      let stale = pending.map(\.identifier)
        .filter { $0.hasPrefix(Self.prefix) && !kept.contains($0) }
      center.removePendingNotificationRequests(withIdentifiers: stale)

      let adding = DispatchGroup()
      for request in requests {
        let content = UNMutableNotificationContent()
        content.title = request.title
        content.body = request.body
        content.sound = .default
        content.categoryIdentifier = request.categoryId
        content.userInfo = request.userInfo
        adding.enter()
        // One that iOS refuses does not stop the rest.
        center.add(
          UNNotificationRequest(
            identifier: request.reqId, content: content, trigger: Self.trigger(atMs: request.atMs))
        ) { _ in adding.leave() }
      }
      adding.notify(queue: .global(), execute: completion)
    }
  }

  /// A time on the clock, as in the note it came from: it follows the phone to
  /// another time zone. Where the clock cannot say it (it is less than a second
  /// away, or in an hour that comes twice), the time left is used.
  private static func trigger(atMs: Int64) -> UNNotificationTrigger {
    let date = Date(timeIntervalSince1970: Double(atMs) / 1000)
    let parts = Calendar.current.dateComponents(
      [.year, .month, .day, .hour, .minute, .second], from: date)
    let clock = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
    if let next = clock.nextTriggerDate(), abs(next.timeIntervalSince(date)) < 1 {
      return clock
    }
    return UNTimeIntervalNotificationTrigger(
      timeInterval: max(date.timeIntervalSinceNow, 1), repeats: false)
  }

  /// Shown in front of the app too, as on Android, beside the app's own card.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .list, .sound, .badge])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    // UIKit wants to hear back on the main thread.
    let handled = { DispatchQueue.main.async { completionHandler() } }
    let request = response.notification.request
    guard request.identifier.hasPrefix(Self.prefix),
      let item = Self.item(in: request.content.userInfo)
    else {
      handled()
      return
    }

    let now = Date()
    switch response.actionIdentifier {
    case UNNotificationDefaultActionIdentifier:
      Self.keep(["type": "open-reminder", "item": item], in: Self.inboxFolder)
      // The app may have looked already, on coming to the front.
      DispatchQueue.main.async {
        self.webView?.evaluateJavaScript("window.dispatchEvent(new Event('mentis:inbox'))")
      }
      handled()

    case Self.done:
      Self.keep(
        ["action": "done", "whenMs": Self.ms(now), "item": item], in: Self.actionsFolder)
      handled()

    case Self.snooze:
      let until = now.addingTimeInterval(Self.snoozeSeconds)
      Self.keep(
        ["action": "snooze", "whenMs": Self.ms(now), "untilMs": Self.ms(until), "item": item],
        in: Self.actionsFolder)
      // This one was shown, so it is no longer waiting: with 64 others waiting
      // it is a 65th until the app next sends its schedule.
      let again = UNNotificationRequest(
        identifier: request.identifier, content: request.content,
        trigger: UNTimeIntervalNotificationTrigger(
          timeInterval: Self.snoozeSeconds, repeats: false))
      center.add(again) { _ in handled() }

    default:
      handled()
    }
  }

  /// The occurrence a notification is about, or nil if it does not say.
  private static func item(in userInfo: [AnyHashable: Any]) -> [String: String]? {
    var item: [String: String] = [:]
    for key in ["kind", "path", "title", "at"] {
      guard let value = userInfo[key] as? String else { return nil }
      item[key] = value
    }
    item["vault"] = userInfo["vault"] as? String
    return item
  }

  private static func ms(_ date: Date) -> Int64 {
    Int64(date.timeIntervalSince1970 * 1000)
  }

  /// Add an entry to a folder of the app group, named and written exactly as
  /// `Inbox::append` in `inbox.rs` does: `<microseconds, 20 digits>-<16 hex
  /// digits>.json`, renamed into place once it is whole. The share extension has
  /// a copy of this (`gen/apple/ShareExtension/ShareInbox.swift`).
  private static func keep(_ entry: [String: Any], in folderName: String) {
    let files = FileManager.default
    guard let group = files.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
      NSLog("[reminders] no shared folder to keep a notification's answer in")
      return
    }
    let folder = group.appendingPathComponent(folderName, isDirectory: true)

    // After every entry there, even if the clock was set back.
    let names = (try? files.contentsOfDirectory(atPath: folder.path)) ?? []
    let newest = names.filter { $0.hasSuffix(".json") }.max()
      .flatMap { UInt64($0.prefix { $0 != "-" }) } ?? 0
    let now = UInt64(max(Date().timeIntervalSince1970, 0) * 1_000_000)
    let stamp = max(now, newest == .max ? newest : newest + 1)
    let name = String(format: "%020llu-%016llx", stamp, UInt64.random(in: 0...UInt64.max))

    let unfinished = folder.appendingPathComponent(name + ".tmp")
    do {
      try files.createDirectory(at: folder, withIntermediateDirectories: true)
      try JSONSerialization.data(withJSONObject: entry).write(to: unfinished)
      let file = try FileHandle(forUpdating: unfinished)
      try file.synchronize()
      try file.close()
      try files.moveItem(at: unfinished, to: folder.appendingPathComponent(name + ".json"))
    } catch {
      try? files.removeItem(at: unfinished)
      // Not the error: it can name a note.
      NSLog("[reminders] could not keep a notification's answer")
    }
  }
}
