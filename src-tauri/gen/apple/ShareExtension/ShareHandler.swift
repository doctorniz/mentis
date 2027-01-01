import Foundation

/// Mentis in the share sheet. It shows nothing: what was shared is put in the
/// app's inbox, which the app takes when it is next opened. iOS lets no share
/// extension open its app.
@objc(ShareHandler)
final class ShareHandler: NSObject, NSExtensionRequestHandling {
  func beginRequest(with context: NSExtensionContext) {
    let items = context.inputItems.compactMap { $0 as? NSExtensionItem }
    Task {
      await SharedContent.keep(items)
      // Only now: iOS may stop the extension as soon as this is called.
      context.completeRequest(returningItems: [], completionHandler: nil)
    }
  }
}
