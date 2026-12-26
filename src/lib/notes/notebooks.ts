import type { ManifestEntry } from '@/core/index/protocol'
import { calendarDir } from '@/lib/calendar/folder'
import { chatDir } from '@/lib/chat/vault-chat-ui'
import { DEFAULT_TASK_INBOX } from '@/lib/tasks/index'
import { attachmentsDir } from '@/lib/vault/attachments-dir'
import { THOUGHTS_DIR, type VaultConfig } from '@/types/vault'

/**
 * The phone shows the vault's root folders as notebooks and the folders in
 * them as sections. Files at the root are "Unfiled". Counts and dates come
 * from the index's list of files, so no folder is walked for them.
 */

export const UNFILED = 'Unfiled'

const trimSlashes = (s: string) => s.replace(/^\/+|\/+$/g, '')

/** True for a folder inside another: a section, not a notebook. */
export const isSection = (folder: string) => trimSlashes(folder).includes('/')

/** Folders with a page of their own (Calendar, Tasks, …) or the app's own: not notebooks. */
export function pageFolders(config: VaultConfig | null): string[] {
  const inbox = trimSlashes(config?.taskInbox?.trim() || DEFAULT_TASK_INBOX)
  return [
    calendarDir(config),
    inbox.includes('/') ? inbox.slice(0, inbox.lastIndexOf('/')) : '',
    trimSlashes(config?.thoughtsFolder ?? '') || THOUGHTS_DIR,
    attachmentsDir(config),
    // With their page off, these are folders like any other.
    config?.dailyNotesEnabled === false
      ? ''
      : trimSlashes(config?.dailyNotesFolder ?? '') || 'Journal',
    config?.chat?.enabled ? chatDir(config) : '',
  ].filter(Boolean)
}

/** True for `path` in one of `folders`, or in a folder that starts with `_` or `.`. */
export function isOutsideNotebooks(path: string, folders: readonly string[]): boolean {
  if (/^[_.]/.test(path) || /\/_(mentis|assets)(\/|$)/.test(path)) return true
  return folders.some((f) => path === f || path.startsWith(`${f}/`))
}

export interface FolderTally {
  count: number
  /** When the newest file in it was last changed, in ms; 0 if unknown. */
  edited: number
}

/** Files and last edit per folder, subfolders included. `''` is the files at the root only. */
export function tallyFolders(files: readonly ManifestEntry[]): Map<string, FolderTally> {
  const tally = new Map<string, FolderTally>()
  const add = (folder: string, mtime: number) => {
    const t = tally.get(folder) ?? { count: 0, edited: 0 }
    t.count++
    t.edited = Math.max(t.edited, mtime)
    tally.set(folder, t)
  }
  for (const { path, mtime } of files) {
    let slash = path.lastIndexOf('/')
    if (slash < 0) add('', mtime)
    while (slash > 0) {
      add(path.slice(0, slash), mtime)
      slash = path.lastIndexOf('/', slash - 1)
    }
  }
  return tally
}

/** "Today", "Yesterday", "Dec 18", or "Dec 18, 2025" in another year. '' for no date. */
export function dayLabel(ms: number, now = new Date()): string {
  if (!ms) return ''
  const d = new Date(ms)
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((midnight(now) - midnight(d)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  })
}

/** "14 notes • Yesterday" */
export function folderSubtitle(t: FolderTally | undefined, now?: Date): string {
  const count = t?.count ?? 0
  return [`${count} ${count === 1 ? 'note' : 'notes'}`, dayLabel(t?.edited ?? 0, now)]
    .filter(Boolean)
    .join(' • ')
}

/** The notebook a file is in: its folder's name. */
export function notebookLabel(path: string): string {
  const parts = path.split('/')
  return parts.length > 1 ? parts[parts.length - 2]! : UNFILED
}
