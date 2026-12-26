import type { FileSystemAdapter } from '@/lib/fs'
import type { TreeRow } from '@/core/index/protocol'
import { getTreeChildren, putTreeListings, whenSearchIndexOpen } from '@/lib/search/index'
import { getFileType, type FileEntry } from '@/types/files'
import { isNotesTreeEntry, sortTreeEntries, toTreeRow } from '@/lib/notes/tree-filter'
import { withoutAttachments } from '@/lib/notes/attachment-folders'

function fromTreeRow(r: TreeRow): FileEntry {
  return {
    name: r.name,
    path: r.path,
    isDirectory: r.isDirectory,
    type: r.isDirectory ? 'other' : getFileType(r.name),
    size: r.size,
  }
}

const signature = (entries: readonly { path: string; isDirectory: boolean }[]) =>
  entries.map((e) => `${e.isDirectory ? 'd' : 'f'}:${e.path}`).join('\n')

const indexed = async (dir: string) => (await getTreeChildren(dir))?.map(fromTreeRow) ?? null

/**
 * Lists one folder for the tree, without one that only holds attachments
 * (`attachment-folders.ts`). With `fromIndex`, if the index already knows the
 * folder it is reported at once, then the disk is read and reported only if
 * it differs, and the index is brought up to date. The tree mounts before the
 * index has opened, so the index is waited for rather than skipped: on a slow
 * disk (a phone's picked folder) it is what fills the tree meanwhile. Without
 * `fromIndex` (the tree is already showing the folder, so a stale answer would
 * flash deleted files), or if the index has not seen the folder, the disk
 * answer is the first and only report.
 *
 * `report` receives entries in tree order. It is never called after `isCancelled`
 * turns true, and a late index answer never overwrites the disk's.
 */
export async function listFolder(
  fs: FileSystemAdapter,
  dir: string,
  report: (entries: FileEntry[]) => void,
  isCancelled: () => boolean = () => false,
  fromIndex = true,
): Promise<void> {
  let diskDone = false
  /** Everything the index has in the folder, and what of it was reported. */
  let known: string | null = null
  let shown: string | null = null

  if (fromIndex) {
    void whenSearchIndexOpen()
      .then(() => (diskDone || isCancelled() ? null : indexed(dir)))
      .then(async (rows) => {
        if (!rows) return
        rows.sort(sortTreeEntries)
        const entries = await withoutAttachments(rows, indexed)
        if (diskDone || isCancelled()) return
        known = signature(rows)
        shown = signature(entries)
        report(entries)
      })
      .catch(() => {})
  }

  const live = (await fs.readdir(dir)).filter(isNotesTreeEntry).sort(sortTreeEntries)
  const entries = await withoutAttachments(live, (d) => fs.readdir(d))
  diskDone = true
  if (isCancelled()) return
  if (signature(entries) !== shown) report(entries)
  if (signature(live) !== known) {
    void putTreeListings([{ dir, entries: live.map(toTreeRow) }]).catch(() => {})
  }
}
