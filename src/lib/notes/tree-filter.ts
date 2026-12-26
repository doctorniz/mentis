import { isFolderConfig, type FileEntry } from '@/types/files'
import type { TreeRow } from '@/core/index/protocol'
import { fileTypes } from '@/core/registries'

/** Hide app-internal dirs, and folders' `_config.md`, from the Notes sidebar. */
export function isNotesTreeHidden(entry: FileEntry): boolean {
  if (entry.name === '_mentis' || entry.name === '_assets' || isFolderConfig(entry.path)) {
    return true
  }
  const parts = entry.path.split('/')
  return parts.some((p) => p === '_mentis' || p === '_assets')
}

/** Folders always (if not hidden). Files: any type a module registers. */
export function isNotesTreeEntry(entry: FileEntry): boolean {
  if (isNotesTreeHidden(entry)) return false
  if (entry.isDirectory) return true
  return fileTypes.resolve(entry.path) !== undefined
}

/** An entry as the index keeps it. Here, as the index is built at launch and the tree lists later. */
export function toTreeRow(e: FileEntry): TreeRow {
  return {
    name: e.name,
    path: e.path,
    isDirectory: e.isDirectory,
    size: e.size ?? 0,
    mtime: e.modifiedAt ? Date.parse(e.modifiedAt) || 0 : 0,
  }
}

export function sortTreeEntries(a: FileEntry, b: FileEntry): number {
  if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
}
