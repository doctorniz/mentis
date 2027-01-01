import AppIntents
import UIKit

/// Capture, New task and Today's journal for Shortcuts, Spotlight and Siri, as
/// Android's app shortcuts (`res/xml/shortcuts.xml`) have them.
///
/// Each brings Mentis to the front and opens one of its own links there, the
/// same `mentis://launch/…` as from anywhere else: `inbox.rs` turns it into the
/// entry the web app takes. Nothing here writes to the inbox or a vault.
///
/// Also compiled into the widget extension, whose control runs `CaptureIntent`. iOS
/// runs an intent that opens the app in the app, but both must have the type.
private enum LaunchLink: String {
  case capture, task, journal

  @MainActor
  func open() async throws {
    #if MENTIS_WIDGET
      // An extension has no `UIApplication.shared`. These run in the app (above).
      throw NotOpened()
    #else
      let link = URL(string: "mentis://launch/\(rawValue)")!
      guard await UIApplication.shared.open(link) else { throw NotOpened() }
    #endif
  }
}

private struct NotOpened: Error, CustomLocalizedStringResourceConvertible {
  let localizedStringResource: LocalizedStringResource = "Mentis could not open this."
}

// `openAppWhenRun`, not `supportedModes`, which needs iOS 26.

struct CaptureIntent: AppIntent {
  static let title: LocalizedStringResource = "Capture"
  static let description: IntentDescription? = IntentDescription("Open Mentis and capture a thought.")
  static let openAppWhenRun = true

  func perform() async throws -> some IntentResult {
    try await LaunchLink.capture.open()
    return .result()
  }
}

struct NewTaskIntent: AppIntent {
  static let title: LocalizedStringResource = "New task"
  static let description: IntentDescription? = IntentDescription("Open Mentis and add a task.")
  static let openAppWhenRun = true

  func perform() async throws -> some IntentResult {
    try await LaunchLink.task.open()
    return .result()
  }
}

struct JournalIntent: AppIntent {
  static let title: LocalizedStringResource = "Today's journal"
  static let description: IntentDescription? = IntentDescription("Open Mentis on today's journal.")
  static let openAppWhenRun = true

  func perform() async throws -> some IntentResult {
    try await LaunchLink.journal.open()
    return .result()
  }
}
