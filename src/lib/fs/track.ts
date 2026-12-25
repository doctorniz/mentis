import type { FileSystemAdapter } from './types'

export interface PathChangeListeners {
  /** After a file or folder moved from `from` to `to`. */
  onRename?: (from: string, to: string) => void
  /** After a file or folder at `path` was deleted. */
  onRemove?: (path: string) => void
}

/** A successful change: the path something is now at, and the one it is gone from. */
export interface VaultChange {
  here?: string
  gone?: string
}

export interface TrackedFs extends FileSystemAdapter {
  /** The same files, for changes sync makes itself: `onChange` does not hear of those. */
  readonly quiet: FileSystemAdapter
  onChange(listener: (change: VaultChange) => void): () => void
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
): TrackedFs {
  const heardBy = new Set<(change: VaultChange) => void>()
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

  const adapter = (changed: (change: VaultChange) => void): FileSystemAdapter => ({
    type: inner.type,
    init: () => inner.init(),
    readFile: (path) => inner.readFile(path),
    readTextFile: (path) => inner.readTextFile(path),
    async writeFile(path, data) {
      await inTurn([path], () => inner.writeFile(path, data))
      changed({ here: path })
    },
    async writeTextFile(path, content) {
      await inTurn([path], () => inner.writeTextFile(path, content))
      changed({ here: path })
    },
    exists: (path) => inner.exists(path),
    mkdir: (path) => inner.mkdir(path),
    readdir: (path) => inner.readdir(path),
    async copy(from, to) {
      await inner.copy(from, to)
      changed({ here: to })
    },

    async stat(path) {
      await Promise.all(ahead([path]))
      return inner.stat(path)
    },
    async rename(from, to) {
      await inTurn([from, to], () => inner.rename(from, to))
      listeners.onRename?.(from, to)
      changed({ here: to, gone: from })
    },
    async remove(path) {
      await inTurn([path], () => inner.remove(path))
      listeners.onRemove?.(path)
      changed({ gone: path })
    },
    async removeDir(path) {
      await inTurn([path], () => inner.removeDir(path))
      listeners.onRemove?.(path)
      changed({ gone: path })
    },

    ...(inner.watch ? { watch: (path, callback) => inner.watch!(path, callback) } : {}),
  })

  return {
    ...adapter((change) => heardBy.forEach((listener) => listener(change))),
    quiet: adapter(() => {}),
    onChange(listener) {
      heardBy.add(listener)
      return () => heardBy.delete(listener)
    },
  }
}
