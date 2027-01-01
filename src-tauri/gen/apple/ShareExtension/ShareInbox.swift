import Foundation

/// The app's inbox, as this extension adds to it: a folder in the app group,
/// read by `src-tauri/src/inbox.rs` when the app is next in front.
///
/// An extension cannot use the app's Swift packages, so this repeats
/// `Reminders.keep` (`plugins/shell`). Both name and write an entry exactly as
/// `Inbox::append` in `inbox.rs` does, and a test there checks that they agree:
/// change all three together.
struct ShareInbox {
  private static let appGroup = "group.ink.mentis.app"
  private static let inboxFolder = "inbox"
  /// The only folder here whose files the app reads (`inbox_read_file`).
  private static let sharedFolder = "shared"

  private let files = FileManager.default
  private let folder: URL

  /// Nil if this build is not signed for the app group.
  init?() {
    guard
      let group = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: Self.appGroup)
    else { return nil }
    folder = group.appendingPathComponent(Self.inboxFolder, isDirectory: true)
  }

  /// Copy a file for an entry to refer to. Nil if it is larger than `limit` or
  /// cannot be copied; nothing is left behind then.
  func copy(_ file: URL, named name: String, limit: Int) -> URL? {
    guard let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= limit
    else { return nil }
    return place(named: name) { try files.copyItem(at: file, to: $0) }
  }

  /// The same, for a file that is only in memory.
  func write(_ data: Data, named name: String, limit: Int) -> URL? {
    guard data.count <= limit else { return nil }
    return place(named: name) { try data.write(to: $0) }
  }

  func remove(_ file: URL) {
    try? files.removeItem(at: file)
  }

  private func place(named name: String, _ fill: (URL) throws -> Void) -> URL? {
    let shared = folder.appendingPathComponent(Self.sharedFolder, isDirectory: true)
    let file = shared.appendingPathComponent("\(UUID().uuidString.lowercased())-\(name)")
    do {
      try files.createDirectory(at: shared, withIntermediateDirectories: true)
      try fill(file)
      try sync(file)
      return file
    } catch {
      remove(file)
      return nil
    }
  }

  /// Add an entry: `<microseconds, 20 digits>-<16 hex digits>.json`, renamed
  /// into place once it is whole. As with `Reminders.swift`, no room is made for
  /// it in a full inbox; the next entry Rust adds does that.
  func keep(_ entry: [String: Any]) -> Bool {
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
      try sync(unfinished)
      try files.moveItem(at: unfinished, to: folder.appendingPathComponent(name + ".json"))
      return true
    } catch {
      remove(unfinished)
      return false
    }
  }

  private func sync(_ file: URL) throws {
    let handle = try FileHandle(forUpdating: file)
    try handle.synchronize()
    try handle.close()
  }
}
