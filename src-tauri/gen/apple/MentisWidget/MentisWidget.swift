import AppIntents
import SwiftUI
import WidgetKit

/// Android's home-screen widget and Quick Settings tile (`QuickCapture.kt`): each
/// opens Mentis straight into capture, with the same words. Nothing here reads a
/// vault or the app group, so this extension has no entitlements.
@main
struct MentisWidgets: WidgetBundle {
  var body: some Widget {
    CaptureWidget()
    if #available(iOS 18.0, *) {
      CaptureControl()
    }
  }
}

/// On the home screen. A tap opens the app's own link, which `inbox.rs` turns into
/// the entry the web app takes.
struct CaptureWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "ink.mentis.app.captureWidget", provider: CaptureProvider()) { _ in
      CaptureView()
    }
    .configurationDisplayName("Capture")
    .description("Open Mentis straight into capture")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}

/// In Control Center, on the lock screen and on the Action button. A control can
/// only run an intent, not open a link.
@available(iOS 18.0, *)
struct CaptureControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "ink.mentis.app.captureControl") {
      ControlWidgetButton(action: CaptureIntent()) {
        Label("Capture", systemImage: "plus.circle")
      }
    }
    .displayName("Capture")
    .description("Open Mentis straight into capture")
  }
}

private struct CaptureView: View {
  var body: some View {
    VStack(spacing: 8) {
      Image("MentisBrain")
        .resizable()
        .scaledToFit()
        .frame(width: 48, height: 48)
        .accessibilityHidden(true)
      Text("Capture")
        .font(.headline)
        .foregroundStyle(.primary)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .containerBackground(.background, for: .widget)
    .widgetURL(URL(string: "mentis://launch/capture"))
  }
}

private struct CaptureEntry: TimelineEntry {
  let date: Date
}

/// One entry, never replaced: the widget always shows the same.
private struct CaptureProvider: TimelineProvider {
  func placeholder(in context: Context) -> CaptureEntry {
    CaptureEntry(date: .now)
  }

  func getSnapshot(in context: Context, completion: @escaping (CaptureEntry) -> Void) {
    completion(CaptureEntry(date: .now))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<CaptureEntry>) -> Void) {
    completion(Timeline(entries: [CaptureEntry(date: .now)], policy: .never))
  }
}
