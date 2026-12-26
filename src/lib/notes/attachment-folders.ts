import type { FileSystemAdapter } from '@/lib/fs'
import { getFileType, isFolderConfig, type FileEntry } from '@/types/files'
import { ASSETS_DIR } from '@/types/vault'

/**
 * The `Attachments` folders beside notes, which the tree and the notebooks
 * leave out. Files and search still have them.
 */

/** What is in a folder, or null when that is not known. */
type List = (dir: string) => Promise<FileEntry[] | null>

/** Media, and files no module opens, which the tree would not list either. */
const NOT_NOTES = new Set(['image', 'video', 'audio', 'other'])

async function holdsNoNotes(dir: string, list: List): Promise<boolean> {
  const entries = ((await list(dir)) ?? []).filter((e) => !isFolderConfig(e.name))
  if (entries.some((e) => !e.isDirectory && !NOT_NOTES.has(getFileType(e.name)))) return false
  for (const e of entries) {
    if (e.isDirectory && !(await holdsNoNotes(e.path, list))) return false
  }
  return true
}

/**
 * Whether the folder at `path` is only where the notes beside it keep their
 * attachments: named `Attachments`, not at the vault's root, with nothing but
 * media in it, however deep. One the user keeps notes in is a folder like any
 * other, and one that cannot be read is shown.
 */
async function isAttachmentsOnly(path: string, list: List): Promise<boolean> {
  return path.endsWith(`/${ASSETS_DIR}`) && holdsNoNotes(path, list).catch(() => false)
}

/** `entries`, one folder's, without a folder that only holds attachments. */
export async function withoutAttachments(entries: FileEntry[], list: List): Promise<FileEntry[]> {
  const only = await Promise.all(
    entries.map((e) => e.isDirectory && isAttachmentsOnly(e.path, list)),
  )
  return entries.filter((_, i) => !only[i])
}

/** `folders`, vault paths, without those that only hold attachments and what is in them. */
export async function notebookFolders(
  fs: Pick<FileSystemAdapter, 'readdir'>,
  folders: readonly string[],
): Promise<string[]> {
  const only = await Promise.all(folders.map((f) => isAttachmentsOnly(f, (d) => fs.readdir(d))))
  const hidden = folders.filter((_, i) => only[i])
  return folders.filter((f) => !hidden.some((h) => f === h || f.startsWith(`${h}/`)))
}
