import type { FileSystemAdapter } from '@/lib/fs'
import type { Carried } from '@/lib/notes/note-attachments'
import { fileTypes } from '@/core/registries'
import { updateLinksAfterMoves, updateLinksAfterRename } from '@/lib/links/rename'
import { detectEditorTabType, titleFromVaultPath } from '@/lib/notes/editor-tab-from-path'
import { collectFilePaths, isTaken, moveOnDisk } from '@/lib/notes/folder-ops'
import { allocateUniqueFilePath, getDefaultNoteContent } from '@/lib/notes/new-note'
import { pendingMarkdownSaves } from '@/lib/notes/pending-saves'
import { showEditor } from '@/lib/notes/show-editor'
import {
  isIndexableTextPath,
  reconcileSoon,
  reconcileVaultSearchIndex,
  reindexFilePath,
} from '@/lib/search/build-vault-index'
import { announceIndexChanged } from '@/lib/search/index-events'
import { isSearchIndexOpen, removeSearchDocument, removeSearchDocuments } from '@/lib/search/index'
import { useEditorStore } from '@/stores/editor'
import { useFileTreeStore } from '@/stores/file-tree'
import { toast } from '@/stores/toast'

/**
 * What the phone's notebooks do to files and folders: open, make, rename, move
 * and delete, keeping open tabs, links and the search index in step. An action
 * that cannot be done throws an Error whose message can be shown as it is.
 */

export const parentFolder = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)

function announce() {
  window.dispatchEvent(new CustomEvent('ink:vault-changed'))
}

export async function openVaultFile(fs: FileSystemAdapter, path: string): Promise<void> {
  const type = await detectEditorTabType(fs, path)
  useFileTreeStore.getState().setSelectedPath(path)
  const editor = useEditorStore.getState()
  editor.addRecentFile(path)
  editor.openTab({
    id: crypto.randomUUID(),
    path,
    type,
    title: titleFromVaultPath(path),
    isDirty: false,
  })
  showEditor()
}

/** Make an untitled note in `dir` ('' for the vault's root) and open it. */
export async function createNoteIn(fs: FileSystemAdapter, dir: string): Promise<string> {
  const path = await allocateUniqueFilePath(fs, join(dir, 'Untitled.md'))
  const title = titleFromVaultPath(path)
  await fs.writeTextFile(path, getDefaultNoteContent(title))
  await reindexFilePath(fs, path)
  useFileTreeStore.getState().setSelectedPath(path)
  const editor = useEditorStore.getState()
  editor.addRecentFile(path)
  editor.openTab({
    id: crypto.randomUUID(),
    path,
    type: 'markdown',
    title,
    isDirty: false,
    isNew: true,
  })
  showEditor()
  announce()
  return path
}

const isUnder = (p: string, path: string) => p === path || p.startsWith(`${path}/`)

/** Wait for the last saves of editors that closed on `path`, or on anything under it. */
async function closedSaves(path: string): Promise<void> {
  await Promise.all([...pendingMarkdownSaves].filter(([p]) => isUnder(p, path)).map(([, s]) => s))
}

/** An open editor saves within a second of the last key. One that cannot save is not waited on. */
const SAVE_WAIT_MS = 3000

/** One move, which may wait for saves several times: whether it has said that one did not finish. */
type MoveNotice = { given: boolean }

/**
 * Let every editor on `path`, or on anything under it, finish saving before it
 * moves. It moves even if one cannot, and `notice` has the user told so, once.
 */
export async function settleSaves(path: string, notice?: MoveNotice): Promise<void> {
  const unsaved = () =>
    useEditorStore.getState().tabs.some((t) => t.isDirty && isUnder(t.path, path))
  if (unsaved()) {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        stop()
        resolve()
      }
      const timer = setTimeout(done, SAVE_WAIT_MS)
      const stop = useEditorStore.subscribe(() => {
        if (!unsaved()) done()
      })
    })
    if (notice && !notice.given && unsaved()) {
      notice.given = true
      toast.error('The latest changes could not be saved before the move')
    }
  }
  await closedSaves(path)
}

/** The conversation about a PDF is kept by its path, so it moves too. */
async function moveChat(fs: FileSystemAdapter, oldPath: string, newPath: string) {
  const { movePdfChatAssetId } = await import('@/lib/chat/asset-index')
  await movePdfChatAssetId(fs, oldPath, newPath).catch(() => undefined)
}

/** Point tabs and the selection at the new path, for a file or everything under a folder. */
function retarget(oldPath: string, newPath: string) {
  const moved = (p: string) => (isUnder(p, oldPath) ? newPath + p.slice(oldPath.length) : null)
  const { tabs, retargetTabPath } = useEditorStore.getState()
  for (const tab of tabs) {
    const to = moved(tab.path)
    if (to) retargetTabPath(tab.id, to, titleFromVaultPath(to))
  }
  const { selectedPath, setSelectedPath } = useFileTreeStore.getState()
  const selected = selectedPath && moved(selectedPath)
  if (selected) setSelectedPath(selected)
}

export const isNote = (path: string) => /\.md$/i.test(path)

/**
 * Move a note to another folder with its attachments, its links to them
 * written for where they now are. All of it moves, or none. Resolves to the
 * files that moved with it. `ready` is what was carried already, for a note
 * that moves with others.
 */
async function moveWithAttachments(
  fs: FileSystemAdapter,
  oldPath: string,
  newPath: string,
  notice: MoveNotice,
  ready?: Carried,
): Promise<[string, string][]> {
  const { carryAttachments } = await import('@/lib/notes/note-attachments')
  const carried = ready ?? (await carryAttachments(fs, oldPath, newPath))
  let moved = false
  try {
    // Finding what other notes use can take a while: the note may have been typed in since.
    await settleSaves(oldPath, notice)
    await moveOnDisk(fs, oldPath, newPath)
    moved = true
    const text = await fs.readTextFile(newPath)
    const next = await carried.relink(text)
    if (next !== text) await fs.writeTextFile(newPath, next)
    carried.arrived()
  } catch (err) {
    if (moved) await moveOnDisk(fs, newPath, oldPath)
    await carried.undo()
    throw err
  }
  return carried.moves
}

/** The last move's links being followed. The next move waits, or that could write a file back. */
let linking: Promise<unknown> = Promise.resolve()

async function relocateFile(
  fs: FileSystemAdapter,
  oldPath: string,
  newPath: string,
  notice: MoveNotice = { given: false },
  ready?: Carried,
) {
  // Links are only followed once the index is open; until then there is nothing to wait for.
  if (isSearchIndexOpen()) await linking
  await settleSaves(oldPath, notice)
  let carried: [string, string][] = []
  if (isNote(oldPath) && parentFolder(oldPath) !== parentFolder(newPath)) {
    carried = await moveWithAttachments(fs, oldPath, newPath, notice, ready)
  } else {
    await moveOnDisk(fs, oldPath, newPath)
  }
  removeSearchDocument(oldPath)
  retarget(oldPath, newPath)
  for (const [from, to] of carried) {
    removeSearchDocument(from)
    retarget(from, to)
  }
  if (isIndexableTextPath(newPath)) await reindexFilePath(fs, newPath)
  if (!isIndexableTextPath(newPath) || carried.length > 0) reconcileSoon(fs)
  linking = updateLinksAfterRename(fs, oldPath, newPath)
  if (fileTypes.resolve(newPath)?.layout?.chat === 'index') await moveChat(fs, oldPath, newPath)
}

/** Where renaming the file at `path` to `name` puts it: beside itself, its type's suffix kept. */
export function renamedFilePath(path: string, name: string): string {
  const clean = name.replace(/[/\\:*?"<>|]/g, '').trim()
  if (!clean) return path
  const base = baseName(path)
  const suffix =
    fileTypes.matchedSuffix(path) ??
    (base.lastIndexOf('.') > 0 ? base.slice(base.lastIndexOf('.')) : '')
  return join(
    parentFolder(path),
    suffix && clean.toLowerCase().endsWith(suffix.toLowerCase()) ? clean : `${clean}${suffix}`,
  )
}

/** Rename a file, keeping its type's suffix. Links to it follow. Resolves to its path. */
export async function renameVaultFile(
  fs: FileSystemAdapter,
  path: string,
  name: string,
): Promise<string> {
  const newPath = renamedFilePath(path, name)
  if (newPath === path) return path
  if (await isTaken(fs, path, newPath)) throw new Error('A note with that name already exists')
  await relocateFile(fs, path, newPath)
  announce()
  return newPath
}

/** Move a file into `dir` ('' for the root), a note with its attachments. Resolves to its path. */
export async function moveVaultFile(
  fs: FileSystemAdapter,
  path: string,
  dir: string,
): Promise<string> {
  const newPath = join(dir, baseName(path))
  if (newPath === path) return path
  if (await fs.exists(newPath)) throw new Error('A file with that name is already there')
  await relocateFile(fs, path, newPath)
  announce()
  return newPath
}

/**
 * Move notes from other folders into `dir` together, so that an attachment
 * several of them use moves once. Stops at the first that cannot be moved:
 * those before it stay moved, it and the rest stay where they were, and every
 * one of them has its attachments.
 */
export async function moveVaultNotes(
  fs: FileSystemAdapter,
  notes: readonly string[],
  dir: string,
): Promise<void> {
  if (notes.length === 0) return
  // As in `relocateFile`, but for all of them: they are read before the first one moves.
  if (isSearchIndexOpen()) await linking
  const notice = { given: false }
  await Promise.all(notes.map((p) => settleSaves(p, notice)))
  const { carryBatch } = await import('@/lib/notes/note-attachments')
  const carried = await carryBatch(fs, notes, dir)
  try {
    for (const [i, path] of notes.entries()) {
      const newPath = join(dir, baseName(path))
      if (await fs.exists(newPath)) throw new Error('A file with that name is already there')
      await relocateFile(fs, path, newPath, notice, carried[i])
      announce()
    }
  } catch (err) {
    await carried[0]!.undo()
    reconcileSoon(fs)
    throw err
  }
}

/** The attachments only the notes among `paths` use: what deleting those offers to take too. */
export async function deletableAttachments(
  fs: FileSystemAdapter,
  paths: readonly string[],
): Promise<string[]> {
  const notes = paths.filter(isNote)
  if (notes.length === 0) return []
  await Promise.all(notes.map((p) => settleSaves(p)))
  const { unsharedAttachments } = await import('@/lib/notes/note-attachments')
  return (await unsharedAttachments(fs, notes)).filter((p) => !paths.includes(p))
}

/** Delete a file, or a folder and all it holds, then `attachments` (`deletableAttachments`). */
export async function deleteVaultPath(
  fs: FileSystemAdapter,
  path: string,
  isFolder: boolean,
  attachments: readonly string[] = [],
): Promise<void> {
  // Tabs close first and their last saves finish: a save after the delete
  // would write the note back.
  const { tabs, closeTab } = useEditorStore.getState()
  const open = tabs.filter((t) => isUnder(t.path, path))
  open.forEach((t) => closeTab(t.id))
  if (open.length > 0) {
    await new Promise((r) => setTimeout(r, 50))
  }
  await closedSaves(path)
  if (isFolder) {
    const files = await collectFilePaths(fs, path)
    await fs.removeDir(path)
    files.forEach((f) => removeSearchDocument(f))
  } else {
    await fs.remove(path)
    removeSearchDocument(path)
  }
  const { selectedPath, setSelectedPath } = useFileTreeStore.getState()
  if (selectedPath && isUnder(selectedPath, path)) setSelectedPath(null)
  for (const file of attachments) {
    await deleteVaultPath(fs, file, false).catch((err: unknown) =>
      console.error('Could not delete an attachment', err),
    )
  }
  if (attachments.length > 0) reconcileSoon(fs)
  announce()
}

/** `name` as a folder may have it; throws, saying why, when it cannot. */
export function folderName(name: string): string {
  const clean = name.trim()
  if (!clean) throw new Error('A name is needed')
  if (/[/\\]/.test(clean)) throw new Error('A name cannot contain slashes')
  // `_` and `.` folders are the app's own, and stay out of the notebooks.
  if (/^[_.]/.test(clean)) throw new Error('A name cannot start with _ or .')
  return clean
}

/** Make a folder in `parent` ('' for the vault's root). Resolves to its path. */
export async function createFolderIn(
  fs: FileSystemAdapter,
  parent: string,
  name: string,
): Promise<string> {
  const path = join(parent, folderName(name))
  if (await fs.exists(path)) throw new Error('That name is already used')
  await fs.mkdir(path)
  announce()
  return path
}

/** Rename a folder where it stands. Resolves to its path. */
export async function renameVaultFolder(
  fs: FileSystemAdapter,
  path: string,
  name: string,
): Promise<string> {
  const newPath = join(parentFolder(path), folderName(name))
  if (newPath === path) return path
  if (await isTaken(fs, path, newPath)) throw new Error('That name is already used')
  await moveVaultFolder(fs, path, newPath)
  announce()
  return newPath
}

/** Rename or move a folder with everything in it. Nothing may be at `newPath`. */
export async function moveVaultFolder(
  fs: FileSystemAdapter,
  path: string,
  newPath: string,
): Promise<void> {
  await settleSaves(path, { given: false })
  const files = await collectFilePaths(fs, path)
  await moveOnDisk(fs, path, newPath)
  retarget(path, newPath)
  await moveChat(fs, path, newPath)
  // Reading the files again can take a while in a large folder.
  void followFolder(
    fs,
    files.map((f) => [f, newPath + f.slice(path.length)] as const),
  ).catch((err: unknown) => console.error('Indexing a renamed folder failed', err))
}

/** Bring the index, then the links in other files, up to a folder that was renamed or moved. */
async function followFolder(
  fs: FileSystemAdapter,
  moves: (readonly [oldPath: string, newPath: string])[],
): Promise<void> {
  await removeSearchDocuments(moves.map(([from]) => from))
  await reconcileVaultSearchIndex(fs)
  announceIndexChanged()
  linking = updateLinksAfterMoves(fs, moves)
  await linking
}
