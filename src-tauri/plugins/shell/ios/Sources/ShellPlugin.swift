import Foundation
import Tauri

struct AppGroupArgs: Decodable {
  let group: String
}

struct AppGroupResult: Encodable {
  let path: String?
}

/// The app's own hooks into iOS.
class ShellPlugin: Plugin {
  /// `{path}`: the folder the app shares with its extensions, or nil when the
  /// app was signed without that app group.
  @objc public func appGroupFolder(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(AppGroupArgs.self)
    let folder = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: args.group)
    invoke.resolve(AppGroupResult(path: folder?.path))
  }
}

@_cdecl("init_plugin_shell")
public func initPlugin() -> Plugin {
  return ShellPlugin()
}
