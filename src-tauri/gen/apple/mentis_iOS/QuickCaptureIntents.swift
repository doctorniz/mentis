import AppIntents
import UIKit

/// Capture, New task and Today's journal for Shortcuts, Spotlight and Siri, as
/// Android's app shortcuts (`res/xml/shortcuts.xml`) have them.
///
/// Each brings Mentis to the front and opens one of its own links there, the
/// same `mentis://launch/…` as from anywhere else: `inbox.rs` turns it into the
/// entry the web app takes. Nothing here writes to the inbox or a vault.
private enum LaunchLink: String {
  case capture, task, journal

  @MainActor
  func open() async throws {
    let link = URL(string: "mentis://launch/\(rawValue)")!
    guard await UIApplication.shared.open(link) else { throw NotOpened() }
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

struct QuickCaptureShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: CaptureIntent(),
      phrases: ["Capture in \(.applicationName)"],
      shortTitle: "Capture",
      systemImageName: "plus.circle")
    AppShortcut(
      intent: NewTaskIntent(),
      phrases: ["New task in \(.applicationName)"],
      shortTitle: "New task",
      systemImageName: "checklist")
    AppShortcut(
      intent: JournalIntent(),
      phrases: ["Today's journal in \(.applicationName)"],
      shortTitle: "Today's journal",
      systemImageName: "book.closed")
  }
}
