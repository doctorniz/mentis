import AppIntents

/// Offers the actions in `QuickCaptureIntents.swift` to Shortcuts, Spotlight and Siri.
/// In the app's target only: the widget extension has the actions too, and must not
/// offer them a second time.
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
