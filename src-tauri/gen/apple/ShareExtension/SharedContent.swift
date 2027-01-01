import ImageIO
import UIKit
import UniformTypeIdentifiers

/// What an app shared, turned into the one inbox entry Android makes of the same
/// share (`Inbox.kt`): `share-files` for images, else `share-text` for a link or
/// text. Anything else that came along is ignored.
///
/// Only counts are logged: names, links and text are the user's.
enum SharedContent {
  /// As many as the share sheet offers Mentis for (`Info.plist`). Android has no
  /// limit, but iOS gives an extension little memory and time.
  private static let maxImages = 10
  /// Photos and screenshots are well under this. A larger image is left out.
  private static let maxImageBytes = 25 * 1024 * 1024
  /// Longer text is left out, not cut: a cut copy would look whole.
  private static let maxTextLength = 1_000_000
  private static let maxLinkLength = 10_000
  /// Longer than this, the text beside a link is not the page's title.
  private static let maxTitleLength = 500

  /// Returns once everything is on disk, or could not be put there.
  static func keep(_ items: [NSExtensionItem]) async {
    guard let inbox = ShareInbox() else {
      NSLog("[share] no shared folder to keep a share in")
      return
    }
    let providers = items.flatMap { $0.attachments ?? [] }

    let images = providers.filter { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }
    var files: [(copy: URL, name: String, mime: String)] = []
    // One at a time, to hold no more than one in memory.
    for provider in images.prefix(maxImages) {
      if let file = await copyImage(provider, into: inbox) { files.append(file) }
    }
    if files.count < images.count {
      NSLog("[share] left out %d of %d images", images.count - files.count, images.count)
    }

    // Images win over a caption or link shared with them, as one share is one entry.
    if !files.isEmpty {
      let listed = files.map { ["path": $0.copy.path, "name": $0.name, "mime": $0.mime] }
      if !inbox.keep(["type": "share-files", "files": listed]) {
        files.forEach { inbox.remove($0.copy) }
        NSLog("[share] could not keep %d images", files.count)
      }
      return
    }

    guard let (text, subject) = await text(in: items, providers) else {
      NSLog("[share] nothing to keep in %d attachments", providers.count)
      return
    }
    if !inbox.keep(["type": "share-text", "text": text, "subject": subject]) {
      NSLog("[share] could not keep a text")
    }
  }

  // MARK: Images

  private static func copyImage(
    _ provider: NSItemProvider, into inbox: ShareInbox
  ) async -> (copy: URL, name: String, mime: String)? {
    let type =
      provider.registeredTypeIdentifiers.compactMap { UTType($0) }
      .first { $0.conforms(to: .image) } ?? .image

    typealias Loaded = (copy: URL?, name: String, mime: String)
    let loaded: Loaded? = await withCheckedContinuation { done in
      provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { file, _ in
        guard let file, let type = exactType(type, of: file) else {
          return done.resume(returning: nil)
        }
        // An image shared as a file has no suggested name, but the file has its own.
        let name = imageName(provider.suggestedName ?? file.lastPathComponent, type)
        // The file is deleted when this returns: copy it here.
        done.resume(
          returning: (
            inbox.copy(file, named: name, limit: maxImageBytes), name,
            type.preferredMIMEType ?? "application/octet-stream"
          ))
      }
    }
    if let loaded { return loaded.copy.map { ($0, loaded.name, loaded.mime) } }

    // Some apps share a picture that is no file yet, such as a new screenshot.
    let png = imageName(provider.suggestedName, .png)
    let drawn: URL? = await withCheckedContinuation { done in
      provider.loadItem(forTypeIdentifier: type.identifier) { item, _ in
        let data = (item as? UIImage)?.pngData()
        done.resume(
          returning: data.flatMap { inbox.write($0, named: png, limit: maxImageBytes) })
      }
    }
    return drawn.map { ($0, png, "image/png") }
  }

  /// Some apps say only that it is an image: then the file itself says which kind.
  /// Nil if it is no image file.
  private static func exactType(_ type: UTType, of file: URL) -> UTType? {
    if type.preferredFilenameExtension != nil { return type }
    return CGImageSourceCreateWithURL(file as CFURL, nil)
      .flatMap { CGImageSourceGetType($0) }.flatMap { UTType($0 as String) }
  }

  /// The name the image is saved under in the vault: its own, with characters no
  /// file name can hold replaced as on Android. iOS often gives one without an
  /// extension, so that is added.
  private static func imageName(_ suggested: String?, _ type: UTType) -> String {
    let unsafe = CharacterSet(charactersIn: "\\/:*?\"<>|")
      .union(.controlCharacters).union(.newlines)
    let safe = (suggested ?? "").components(separatedBy: unsafe).joined(separator: "_")
    // A leading dot would hide the file.
    var stem = String(safe.drop { $0 == "." || $0 == " " })
    if stem.isEmpty { stem = "shared" }

    var ending = type.preferredFilenameExtension.map { "." + $0 } ?? ""
    let own = (stem as NSString).pathExtension
    if !own.isEmpty, UTType(filenameExtension: own)?.conforms(to: .image) == true {
      ending = "." + own
      stem = (stem as NSString).deletingPathExtension
    }
    // A file name holds 255 bytes, and a UUID goes before this one.
    while stem.utf8.count > 180 { stem.removeLast() }
    return stem + ending
  }

  // MARK: Text and links

  /// A link alone is the text, with the page's title as the subject: the app
  /// finds the link and offers a bookmark with that title.
  private static func text(
    in items: [NSExtensionItem], _ providers: [NSItemProvider]
  ) async -> (text: String, subject: String)? {
    var link: String?
    for provider in providers where link == nil {
      link = await webLink(provider)
    }
    var plain: String?
    for provider in providers where plain == nil {
      plain = kept(await plainText(provider))
    }

    if let link {
      let titles =
        [plain] + items.flatMap { [$0.attributedTitle?.string, $0.attributedContentText?.string] }
      let title = titles.lazy.compactMap { $0 }
        .map { $0.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
        .first { !$0.isEmpty && $0 != link && $0.count < maxTitleLength }
      return (link, title ?? "")
    }
    // Some apps give the text only as the item's own.
    let text = plain ?? items.lazy.compactMap { kept($0.attributedContentText?.string) }.first
    return text.map { ($0, "") }
  }

  private static func webLink(_ provider: NSItemProvider) async -> String? {
    guard provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) else { return nil }
    let url: URL? = await withCheckedContinuation { done in
      _ = provider.loadObject(ofClass: URL.self) { url, _ in done.resume(returning: url) }
    }
    guard let url, !url.isFileURL, url.absoluteString.count <= maxLinkLength else { return nil }
    return url.absoluteString
  }

  /// Not with `loadObject(ofClass: String.self)`: the share sheet hands a string
  /// over in a form it does not read. A text file (a URL here) is not text.
  private static func plainText(_ provider: NSItemProvider) async -> String? {
    guard provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) else {
      return nil
    }
    return await withCheckedContinuation { done in
      provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) { item, _ in
        switch item {
        case let text as String: done.resume(returning: text)
        case let text as NSAttributedString: done.resume(returning: text.string)
        case let data as Data: done.resume(returning: String(data: data, encoding: .utf8))
        default: done.resume(returning: nil)
        }
      }
    }
  }

  /// Exactly as shared, unless there is nothing in it or too much.
  private static func kept(_ text: String?) -> String? {
    guard let text, text.contains(where: { !$0.isWhitespace }) else { return nil }
    guard text.count <= maxTextLength else {
      NSLog("[share] left out a text that is too long")
      return nil
    }
    return text
  }
}
