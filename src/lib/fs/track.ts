import type { FileSystemAdapter } from './types'

export interface PathChangeListeners {
  /** After a file or folder moved from `from` to `to`. */
  onRename?: (from: string, to: string) => void
  /** After a file or folder at `path` was deleted. */
  onRemove?: (path: string) => void
}

/** How long a change that never ends (a lost native call) holds up the next. */
const STUCK_MS = 30_000

const overlap = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)

/**
 * Wraps an adapter so listeners hear about every successful rename and
 * delete made through it, whichever feature made them. Writes to one file land
 * in the order they were made: storage may finish two at once the other way
 * round, and an autosave would then replace the newer text saved on closing.
 * Renames and deletes take their turn too, or a write still going would bring
 * the old file back; and `stat` answers once the writes ahead of it are in.
 */
export function trackPathChanges(
  inner: FileSystemAdapter,
  listeners: PathChangeListeners,
): FileSystemAdapter {
  const changes = new Set<{ paths: string[]; done: Promise<void> }>()
  const ahead = (paths: string[]) =>
    [...changes]
      .filter((c) => c.paths.some((a) => paths.some((b) => overlap(a, b))))
      .map((c) => c.done)
  const inTurn = (paths: string[], change: () => Promise<void>): Promise<void> => {
    const before = ahead(paths)
    let free = () => {}
    const mine = { paths, done: new Promise<void>((resolve) => (free = resolve)) }
    changes.add(mine)
    const end = () => {
      changes.delete(mine)
      free()
    }
    const start = () => {
      const stuck = setTimeout(end, STUCK_MS)
      return change().finally(() => {
        clearTimeout(stuck)
        end()
      })
    }
    return before.length > 0 ? Promise.all(before).then(start) : start()
  }

  return {
    type: inner.type,
    init: () => inner.init(),
    readFile: (path) => inner.readFile(path),
    readTextFile: (path) => inner.readTextFile(path),
    writeFile: (path, data) => inTurn([path], () => inner.writeFile(path, data)),
    writeTextFile: (path, content) => inTurn([path], () => inner.writeTextFile(path, content)),
    exists: (path) => inner.exists(path),
    mkdir: (path) => inner.mkdir(path),
    readdir: (path) => inner.readdir(path),
    copy: (from, to) => inner.copy(from, to),

    async stat(path) {
      await Promise.all(ahead([path]))
      return inner.stat(path)
    },
    async rename(from, to) {
      await inTurn([from, to], () => inner.rename(from, to))
      listeners.onRename?.(from, to)
    },
    async remove(path) {
      await inTurn([path], () => inner.remove(path))
      listeners.onRemove?.(path)
    },
    async removeDir(path) {
      await inTurn([path], () => inner.removeDir(path))
      listeners.onRemove?.(path)
    },

    ...(inner.watch ? { watch: (path, callback) => inner.watch!(path, callback) } : {}),
  }
}
