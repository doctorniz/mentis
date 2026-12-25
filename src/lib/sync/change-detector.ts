import type { FileSystemAdapter } from '@/lib/fs/types'
import type { SyncManifestEntry, LocalChangeSet } from './types'
import { SyncState } from './sync-state'
import type { FileHash, ManifestEntry } from '@/core/index/protocol'

/**
 * Remembers file hashes between syncs, keyed by path, size and mtime (the
 * vault index's `hashes` table). Without one, every file is read and hashed.
 */
export interface HashCache {
  /** Hashes still valid for `files`, forgetting files not listed; null = unavailable. */
  valid(files: ManifestEntry[]): Promise<Record<string, string> | null>
  put(hashes: FileHash[]): Promise<void>
}

const HASH_SAVE_BATCH = 50

export async function hashBytes(data: Uint8Array): Promise<string> {
  const buf = new Uint8Array(data).buffer as ArrayBuffer
  const digest = await crypto.subtle.digest('SHA-256', buf)
  const arr = new Uint8Array(digest)
  const hex: string[] = []
  for (let i = 0; i < arr.length; i++) {
    hex.push(arr[i].toString(16).padStart(2, '0'))
  }
  return hex.join('')
}

/** Every non-excluded file with the size and mtime `readdir` reports — no reads. */
export async function walkDir(
  fs: FileSystemAdapter,
  dir: string,
  isExcluded: (path: string) => boolean,
): Promise<ManifestEntry[]> {
  const entries = await fs.readdir(dir)
  const files: ManifestEntry[] = []
  for (const entry of entries) {
    if (isExcluded(entry.path)) continue
    if (entry.isDirectory) {
      const children = await walkDir(fs, entry.path, isExcluded)
      files.push(...children)
    } else {
      files.push({
        path: entry.path,
        size: entry.size ?? 0,
        mtime: entry.modifiedAt ? Date.parse(entry.modifiedAt) : 0,
      })
    }
  }
  return files
}

/**
 * What changed here since the last sync. A file renamed only in case is not a delete and
 * a new file, since Dropbox has one file for both names: its manifest row takes the new name.
 */
export async function detectLocalChanges(
  fs: FileSystemAdapter,
  state: SyncState,
  isExcluded: (path: string) => boolean = () => false,
  cache?: HashCache,
): Promise<LocalChangeSet> {
  const allFiles = await walkDir(fs, '', isExcluded)
  const cached = (await cache?.valid(allFiles).catch(() => null)) ?? {}
  const manifest = await state.getAllEntries()

  const manifestMap = new Map<string, SyncManifestEntry>()
  for (const entry of manifest) {
    // Stale manifest rows for now-excluded paths must not surface as
    // local deletes — sync treats excluded paths as invisible.
    if (isExcluded(entry.path)) continue
    manifestMap.set(entry.path, entry)
  }

  const created = new Set<string>()
  const modified: string[] = []
  /** Each file here by its name in lower case, and its hash. */
  const seen = new Map<string, { path: string; hash: string }>()
  const seenPaths = new Set<string>()

  let fresh: FileHash[] = []

  for (const file of allFiles) {
    const filePath = file.path
    seenPaths.add(filePath)
    // Unchanged size and mtime: reuse the cached hash instead of reading.
    let hash = cached[filePath]
    if (hash === undefined) {
      hash = await hashBytes(await fs.readFile(filePath))
      fresh.push({ ...file, hash })
      if (cache && fresh.length >= HASH_SAVE_BATCH) {
        await cache.put(fresh).catch(() => {})
        fresh = []
      }
    }
    const manifestEntry = manifestMap.get(filePath)
    seen.set(filePath.toLowerCase(), { path: filePath, hash })

    if (!manifestEntry) {
      created.add(filePath)
    } else if (manifestEntry.localHash !== hash) {
      modified.push(filePath)
    }
  }

  if (cache) await cache.put(fresh).catch(() => {})

  const deleted: string[] = []
  for (const entry of manifestMap.values()) {
    if (seenPaths.has(entry.path)) continue
    const here = seen.get(entry.path.toLowerCase())
    if (!here) {
      deleted.push(entry.path)
      continue
    }
    if (created.has(here.path)) {
      await state.setEntry({ ...entry, path: here.path })
      created.delete(here.path)
      if (entry.localHash !== here.hash) modified.push(here.path)
    }
    await state.removeEntry(entry.path)
  }

  return { created: [...created], modified, deleted }
}
