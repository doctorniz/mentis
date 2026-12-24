import type { FileSystemAdapter } from '@/lib/fs'
import { fileTypes } from '@/core/registries'
import { vaultPathsPointToSameFile } from '@/lib/fs/vault-path-equiv'
import { updateLinksAfterRename } from '@/lib/links/rename'
import { detectEditorTabType, titleFromVaultPath } from '@/lib/notes/editor-tab-from-path'
import { collectFilePaths, renameFolder } from '@/lib/notes/folder-ops'
import { allocateUniqueFilePath, getDefaultNoteContent } from '@/lib/notes/new-note'
import { awaitPendingMarkdownSave } from '@/lib/notes/pending-saves'
import { showEditor } from '@/lib/notes/show-editor'
import { isIndexableTextPath, reindexFilePath } from '@/lib/search/build-vault-index'
import { removeSearchDocument } from '@/lib/search/index'
import { useEditorStore } from '@/stores/editor'
import { useFileTreeStore } from '@/stores/file-tree'

/**
 * What the phone's notebooks do to files and folders: open, make, rename, move
 * and delete, keeping open tabs, links and the search index in step. An action
 * that cannot be done throws an Error whose message can be shown as it is.
 */

export const parentFolder = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)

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

/** Write what open editors still hold for `path`, or for everything under it, before it moves. */
async function settleSaves(path: string): Promise<void> {
  const { tabs } = useEditorStore.getState()
  await Promise.all(
    tabs
      .filter((t) => t.path === path || t.path.startsWith(`${path}/`))
      .map((t) => awaitPendingMarkdownSave(t.path)),
  )
}

/** Point tabs and the selection at the new path, for a file or everything under a folder. */
function retarget(oldPath: string, newPath: string) {
  const moved = (p: string) =>
    p === oldPath ? newPath : p.startsWith(`${oldPath}/`) ? newPath + p.slice(oldPath.length) : null
  const { tabs, retargetTabPath } = useEditorStore.getState()
  for (const tab of tabs) {
    const to = moved(tab.path)
    if (to) retargetTabPath(tab.id, to, titleFromVaultPath(to))
  }
  const { selectedPath, setSelectedPath } = useFileTreeStore.getState()
  const selected = selectedPath && moved(selectedPath)
  if (selected) setSelectedPath(selected)
}

async function relocateFile(fs: FileSystemAdapter, oldPath: string, newPath: string) {
  await settleSaves(oldPath)
  await fs.rename(oldPath, newPath)
  removeSearchDocument(oldPath)
  retarget(oldPath, newPath)
  if (isIndexableTextPath(newPath)) await reindexFilePath(fs, newPath)
}

/** Rename a file, keeping its type's suffix. Links to it follow. Resolves to its path. */
export async function renameVaultFile(
  fs: FileSystemAdapter,
  path: string,
  name: string,
): Promise<string> {
  const clean = name.replace(/[/\\:*?"<>|]/g, '').trim()
  if (!clean) return path
  const base = baseName(path)
  const suffix =
    fileTypes.matchedSuffix(path) ??
    (base.lastIndexOf('.') > 0 ? base.slice(base.lastIndexOf('.')) : '')
  const newPath = join(
    parentFolder(path),
    suffix && clean.toLowerCase().endsWith(suffix.toLowerCase()) ? clean : `${clean}${suffix}`,
  )
  if (newPath === path || vaultPathsPointToSameFile(newPath, path)) return path
  if (await fs.exists(newPath)) throw new Error('A note with that name already exists')
  await relocateFile(fs, path, newPath)
  void updateLinksAfterRename(fs, path, newPath)
  if (fileTypes.resolve(newPath)?.layout?.chat === 'index') {
    const { movePdfChatAssetId } = await import('@/lib/chat/asset-index')
    await movePdfChatAssetId(fs, path, newPath).catch(() => undefined)
  }
  announce()
  return newPath
}

/** Move a file into `dir` ('' for the vault's root). Resolves to its path. */
export async function moveVaultFile(
  fs: FileSystemAdapter,
  path: string,
  dir: string,
): Promise<string> {
  const newPath = join(dir, baseName(path))
  if (vaultPathsPointToSameFile(newPath, path)) return path
  if (await fs.exists(newPath)) throw new Error('A file with that name is already there')
  await relocateFile(fs, path, newPath)
  announce()
  return newPath
}

/** Delete a file, or a folder and all it holds. */
export async function deleteVaultPath(
  fs: FileSystemAdapter,
  path: string,
  isFolder: boolean,
): Promise<void> {
  // Tabs close first and their last saves finish: a save after the delete
  // would write the note back.
  const { tabs, closeTab } = useEditorStore.getState()
  const open = tabs.filter((t) => t.path === path || t.path.startsWith(`${path}/`))
  open.forEach((t) => closeTab(t.id))
  if (open.length > 0) {
    await new Promise((r) => setTimeout(r, 50))
    await Promise.all(open.map((t) => awaitPendingMarkdownSave(t.path)))
  }
  if (isFolder) {
    const files = await collectFilePaths(fs, path)
    await fs.removeDir(path)
    files.forEach((f) => removeSearchDocument(f))
  } else {
    await fs.remove(path)
    removeSearchDocument(path)
  }
  const { selectedPath, setSelectedPath } = useFileTreeStore.getState()
  if (selectedPath === path || selectedPath?.startsWith(`${path}/`)) setSelectedPath(null)
  announce()
}

function folderName(name: string): string {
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
  if (vaultPathsPointToSameFile(newPath, path)) return path
  if (await fs.exists(newPath)) throw new Error('That name is already used')
  await settleSaves(path)
  const files = await collectFilePaths(fs, path)
  await renameFolder(fs, path, newPath)
  retarget(path, newPath)
  files.forEach((f) => removeSearchDocument(f))
  announce()
  return newPath
}
