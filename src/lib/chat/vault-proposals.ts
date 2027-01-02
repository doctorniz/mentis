/**
 * Carries out a change proposed in vault chat. This is the only way from a
 * model's output to the vault, and only the Apply button on a proposal's card
 * (`applyProposal` in `stores/vault-chat.ts`) calls it.
 *
 * The vault may have changed since the proposal was made, so each is checked
 * again first, and refused whole where it no longer fits. The changes
 * themselves are made by the same helpers the app's own menus use.
 */

import type { FileSystemAdapter } from '@/lib/fs'
import { serializeNote } from '@/lib/markdown'
import { tagsPatch } from '@/lib/markdown/attributes'
import { titleFromVaultPath } from '@/lib/notes/editor-tab-from-path'
import {
  baseName,
  createFolderIn,
  deletableAttachments,
  deleteVaultPath,
  join,
  moveVaultNotes,
  parentFolder,
  renameVaultFile,
  renameVaultFolder,
  settleSaves,
} from '@/lib/notes/file-actions'
import { allocateUniqueFilePath } from '@/lib/notes/new-note'
import { announceNoteWritten } from '@/lib/notes/note-written'
import { hasUnsavedEdits } from '@/lib/notes/unsaved-edits'
import { reconcileSoon, reindexFilePath } from '@/lib/search/build-vault-index'
import type { ProposedChange, ToolProposal } from '@/types/chat'
import { editedBody, folderContents, locate, readableNote, takenIn, textHash } from './vault-tools'

type Change<K extends ProposedChange['kind']> = Extract<ProposedChange, { kind: K }>
type Result = NonNullable<ToolProposal['result']>

export type ProposalOutcome = Pick<ToolProposal, 'status' | 'result' | 'error'>

/** Some of it was done before it failed. */
class PartlyDone extends Error {
  constructor(
    readonly done: string,
    message: string,
  ) {
    super(message)
  }
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Carry out `proposal`. Never rejects: what went wrong is in the outcome. */
export async function applyProposal(
  fs: FileSystemAdapter,
  proposal: ToolProposal,
): Promise<ProposalOutcome> {
  try {
    return { status: 'applied', result: await carryOut(fs, proposal) }
  } catch (err) {
    return {
      status: 'error',
      error: reason(err),
      ...(err instanceof PartlyDone ? { result: { message: err.done } } : {}),
    }
  } finally {
    // The index's folder listings are what `list_folder` answers from.
    reconcileSoon(fs)
  }
}

async function carryOut(fs: FileSystemAdapter, p: ToolProposal): Promise<Result> {
  switch (p.kind) {
    case 'create_note':
      return createNote(fs, p)
    case 'edit_note':
      return editNote(fs, p)
    case 'move_notes':
      return moveNotes(fs, p)
    case 'create_folder': {
      const { missing } = await locate(fs, p.path)
      if (missing.length === 0) throw new Error(`There is already a folder at ${p.path}`)
      await ensureFolder(fs, p.path)
      return { message: `Created ${p.path}` }
    }
    case 'rename_file': {
      await stillThere(fs, p.path, 'file')
      const finalPath = await renameVaultFile(fs, p.path, baseName(p.newPath))
      return { message: `Renamed to ${baseName(finalPath)}`, finalPath }
    }
    case 'rename_folder': {
      await stillThere(fs, p.path, 'folder')
      const to = await renameVaultFolder(fs, p.path, baseName(p.newPath))
      return { message: `Renamed to ${baseName(to)}` }
    }
    case 'delete_paths':
      return deletePaths(fs, p)
  }
}

async function stillThere(fs: FileSystemAdapter, path: string, as: 'file' | 'folder') {
  const found = await locate(fs, path)
  if (found.is !== as || found.path !== path) throw new Error(`${path} is no longer there`)
}

/** Make whatever is missing of the folder at `path`. Resolves to it as the disk names it. */
async function ensureFolder(fs: FileSystemAdapter, path: string): Promise<string> {
  const found = await locate(fs, path)
  if (found.is === 'file') throw new Error(`${found.path} is a file, not a folder`)
  for (const folder of found.missing) {
    await createFolderIn(fs, parentFolder(folder), baseName(folder))
  }
  return found.path
}

async function createNote(fs: FileSystemAdapter, p: Change<'create_note'>): Promise<Result> {
  const folder = await ensureFolder(fs, p.folder)
  // Chosen again: a note may have taken the name since.
  const wanted = join(folder, baseName(p.path))
  const path = await allocateUniqueFilePath(fs, wanted)
  const text = serializeNote(
    {
      title: titleFromVaultPath(path),
      created: new Date().toISOString(),
      ...(p.tags ? tagsPatch(p.tags) : {}),
    },
    p.content,
  )
  await fs.writeTextFile(path, text)
  await written(fs, path, text)
  return { message: `Created ${path}`, finalPath: path }
}

async function editNote(fs: FileSystemAdapter, p: Change<'edit_note'>): Promise<Result> {
  await stillThere(fs, p.path, 'file')
  await settleSaves(p.path)
  if (hasUnsavedEdits(p.path)) {
    throw new Error('The note is open with unsaved changes. Save or close it, then ask again.')
  }
  const doc = readableNote(p.path, await fs.readTextFile(p.path))
  if (!doc) throw new Error("The note's frontmatter cannot be read, so it was left alone")
  if (textHash(doc.content) !== p.baseHash) {
    throw new Error('The note has changed since this was proposed. Ask again.')
  }
  const text = serializeNote(doc.frontmatter, editedBody(doc.content, p.edit))
  await fs.writeTextFile(p.path, text)
  await written(fs, p.path, text)
  return { message: `Edited ${p.path}`, finalPath: p.path }
}

/** Tell the rest of the app about a note just written. It is saved: a failure here is not one to report. */
async function written(fs: FileSystemAdapter, path: string, text: string) {
  announceNoteWritten(path, text)
  window.dispatchEvent(new CustomEvent('ink:vault-changed'))
  await reindexFilePath(fs, path).catch((err: unknown) =>
    console.error('Indexing a note from chat failed', err),
  )
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

async function moveNotes(fs: FileSystemAdapter, p: Change<'move_notes'>): Promise<Result> {
  for (const path of p.paths) await stillThere(fs, path, 'file')
  const folder = await ensureFolder(fs, p.toFolder)
  // The batch stops at the first that cannot move, so those go last.
  const taken = new Set(await takenIn(fs, p.paths, folder))
  const paths = [...p.paths.filter((n) => !taken.has(n)), ...taken]
  const where = folder || 'the top of the vault'
  try {
    await moveVaultNotes(fs, paths, folder)
  } catch (err) {
    let moved = 0
    for (const path of paths) if (!(await fs.exists(path))) moved++
    throw new PartlyDone(
      `Moved ${moved} of ${count(paths.length, 'note')} to ${where}`,
      reason(err),
    )
  }
  return { message: `Moved ${count(paths.length, 'note')} to ${where}` }
}

const STALE = 'What would be deleted has changed since this was proposed. Ask again.'

async function deletePaths(fs: FileSystemAdapter, p: Change<'delete_paths'>): Promise<Result> {
  // All of it is checked before any of it goes.
  for (const item of p.items) {
    await stillThere(fs, item.path, item.isFolder ? 'folder' : 'file')
    if (!item.isFolder) continue
    const now = await folderContents(fs, item.path)
    if (now.fileCount !== item.fileCount || now.filesHash !== item.filesHash) {
      throw new Error(STALE)
    }
  }
  const files = p.items.filter((i) => !i.isFolder)
  const attachments: string[] = []
  if (p.attachments.length > 0) {
    const unshared = await deletableAttachments(
      fs,
      files.map((i) => i.path),
    )
    for (const path of p.attachments) {
      if (!(await fs.exists(path))) continue
      // Another note has started to use it.
      if (!unshared.includes(path)) throw new Error(STALE)
      attachments.push(path)
    }
  }
  // Files, then folders, then (with the last of them) the attachments: cut
  // short, this leaves attachments without a note, never a note without them.
  const ordered = [...files, ...p.items.filter((i) => i.isFolder)]
  for (const [i, item] of ordered.entries()) {
    try {
      const last = i === ordered.length - 1
      await deleteVaultPath(fs, item.path, item.isFolder, last ? attachments : [])
    } catch (err) {
      throw new PartlyDone(`Deleted ${i} of ${count(ordered.length, 'item')}`, reason(err))
    }
  }
  return { message: `Deleted ${count(ordered.length, 'item')}` }
}
