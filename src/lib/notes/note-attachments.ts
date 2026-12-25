import { findVaultMedia, folderOfFile } from '@/core/render/resolve-images'
import { thoughtsDir } from '@/lib/board'
import type { FileSystemAdapter } from '@/lib/fs'
import { vaultPathsPointToSameFile } from '@/lib/fs/vault-path-equiv'
import { createWikiLinkResolver, wikiStemKey } from '@/lib/markdown'
import { isAudioPath, isImagePath, isVideoPath } from '@/lib/notes/assets'
import { mediaReferences, rewriteReferences, type MediaReference } from '@/lib/notes/media-refs'
import { allocateUniqueFilePath } from '@/lib/notes/new-note'
import { isIndexableTextPath } from '@/lib/search/build-vault-index'
import { attachmentsDir } from '@/lib/vault/attachments-dir'
import { useVaultStore } from '@/stores/vault'
import { ASSETS_DIR } from '@/types/vault'

/**
 * The files a note brings with it: its pictures, videos and recordings. Moving
 * a note moves them, deleting it offers to delete them, and a file another
 * note uses is left where it is. Parses markdown, so it is only ever loaded
 * with `import()`, by the move or delete that needs it.
 */

const assetsDirNow = () => attachmentsDir(useVaultStore.getState().config)
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const isMedia = (path: string) => isImagePath(path) || isVideoPath(path) || isAudioPath(path)

/** Shown or played in the note, rather than linked to. */
const isShown = ({ kind }: MediaReference) => kind !== 'link' && kind !== 'wiki'

/**
 * Whether `path`, named by `ref`, belongs to the note: a voice note's
 * recording, or a picture, video or recording in an attachment folder. A
 * picture the user keeps in a folder of their own is not the note's to move.
 */
function isAttachment(ref: MediaReference, path: string, assetsDir: string): boolean {
  if (ref.kind === 'audio') return true
  if (!isShown(ref) || !isMedia(path)) return false
  return path.startsWith(`${assetsDir}/`) || folderOfFile(path).split('/').includes(ASSETS_DIR)
}

/** The vault paths of the attachments of the note at `notePath`, each once. */
export async function attachmentsOf(
  fs: FileSystemAdapter,
  notePath: string,
  assetsDir = assetsDirNow(),
): Promise<string[]> {
  const found = new Set<string>()
  for (const ref of mediaReferences(await fs.readTextFile(notePath))) {
    const path = await findVaultMedia(fs, ref.target, folderOfFile(notePath), assetsDir)
    if (!path || !isAttachment(ref, path, assetsDir)) continue
    if (![...found].some((p) => vaultPathsPointToSameFile(p, path))) found.add(path)
  }
  return [...found]
}

/**
 * A quick look at whether `text` could name any of `paths`: the longest run of
 * plain letters and digits in a file's name is written the same in every form
 * of link, encoded or not.
 */
export function mentions(paths: readonly string[]): (text: string) => boolean {
  const runs = paths.map((path) => {
    const stem = baseName(path)
      .replace(/\.[^.]+$/, '')
      .toLowerCase()
    return (stem.match(/[a-z0-9]+/g) ?? ['']).reduce((a, b) => (b.length > a.length ? b : a))
  })
  return (text) => {
    const lower = text.toLowerCase()
    return runs.some((run) => lower.includes(run))
  }
}

/**
 * Every file of the user's under `dir`, but of the app's own folders only the
 * templates: notes made from one use its pictures.
 */
async function userFiles(fs: FileSystemAdapter, dir = ''): Promise<string[]> {
  const found = await Promise.all(
    (await fs.readdir(dir)).map(async (e) => {
      if (!e.isDirectory) return [e.path]
      if (dir || !/^[_.]/.test(e.name)) return userFiles(fs, e.path)
      const templates = `${e.path}/templates`
      return e.name === '_mentis' && (await fs.exists(templates)) ? userFiles(fs, templates) : []
    }),
  )
  return found.flat()
}

/** Notes read at once. */
const LANES = 8

/**
 * Which of `paths` a note other than `notes` uses. The files themselves are
 * read, not the index: it has no markdown images, and may be behind. Rejects
 * when a file cannot be read, as then there is no telling.
 */
export async function usedElsewhere(
  fs: FileSystemAdapter,
  paths: readonly string[],
  notes: readonly string[],
  assetsDir = assetsDirNow(),
): Promise<Set<string>> {
  const used = new Set<string>()
  if (paths.length === 0) return used
  const files = (await userFiles(fs)).sort()
  const byName = createWikiLinkResolver(files)
  const mayName = mentions(paths)
  const queue = files.filter((f) => isIndexableTextPath(f) && !notes.includes(f))

  async function look(file: string) {
    const text = await fs.readTextFile(file)
    if (!mayName(text)) return
    if (!/\.md$/i.test(file)) {
      // A web page or other text, not read as markdown: its name is enough.
      const lower = text.toLowerCase()
      for (const p of paths) {
        const name = baseName(p).toLowerCase()
        if (lower.includes(name) || lower.includes(encodeURI(name).toLowerCase())) used.add(p)
      }
      return
    }
    for (const ref of mediaReferences(text)) {
      let path = await findVaultMedia(fs, ref.target, folderOfFile(file), assetsDir)
      if (!path && (ref.kind === 'embed' || ref.kind === 'wiki')) {
        // `[[photo.png]]` finds a file by its name alone, wherever it is.
        const named = byName(ref.target)
        if (named && wikiStemKey(baseName(named)) === wikiStemKey(baseName(ref.target))) {
          path = named
        }
      }
      if (path) for (const p of paths) if (vaultPathsPointToSameFile(p, path)) used.add(p)
    }
  }

  await Promise.all(
    Array.from({ length: LANES }, async () => {
      for (let f = queue.pop(); f && used.size < paths.length; f = queue.pop()) await look(f)
    }),
  )
  return used
}

/** Whether a note other than `exceptNote` uses the file at `mediaPath`. */
export async function referencedByOther(
  fs: FileSystemAdapter,
  mediaPath: string,
  exceptNote: string,
  assetsDir = assetsDirNow(),
): Promise<boolean> {
  return (await usedElsewhere(fs, [mediaPath], [exceptNote], assetsDir)).size > 0
}

/** The attachments only `notes` use: what may be deleted along with them. */
export async function unsharedAttachments(
  fs: FileSystemAdapter,
  notes: readonly string[],
  assetsDir = assetsDirNow(),
): Promise<string[]> {
  const all = new Set<string>()
  for (const note of notes) (await attachmentsOf(fs, note, assetsDir)).forEach((p) => all.add(p))
  const used = await usedElsewhere(fs, [...all], notes, assetsDir)
  return [...all].filter((p) => !used.has(p))
}

/** How a note in `dir` names the file at `path`: from its own folder, else from the root. */
const nameFrom = (dir: string, path: string) =>
  dir && path.startsWith(`${dir}/`) ? path.slice(dir.length + 1) : path

/**
 * `text`, a note that was in `fromDir` and is now in `toDir`, after the files
 * in `moved` (old path to new) moved too: each link that no longer finds its
 * file is written anew, the rest are left as they are. `own` holds the links
 * that go to a file by its path, for a caller that also follows links by name.
 */
export async function relink(
  fs: FileSystemAdapter,
  text: string,
  fromDir: string,
  toDir: string,
  moved: ReadonlyMap<string, string>,
  assetsDir = assetsDirNow(),
): Promise<{ text: string; own: Set<string> }> {
  const arrived = new Set(moved.values())
  /** The vault as it was, when the links were written. */
  const before = {
    exists: async (p: string) => moved.has(p) || (!arrived.has(p) && (await fs.exists(p))),
  }
  const own = new Set<string>()
  const edits: [MediaReference, string][] = []
  for (const ref of mediaReferences(text)) {
    const was = await findVaultMedia(before, ref.target, fromDir, assetsDir)
    if (!was) continue
    own.add(ref.target)
    const now = moved.get(was) ?? was
    if (now === was && (fromDir === toDir || !isShown(ref))) continue
    if ((await findVaultMedia(fs, ref.target, toDir, assetsDir)) === now) continue
    const name = nameFrom(toDir, now)
    own.add(name)
    edits.push([ref, name])
  }
  return { text: rewriteReferences(text, edits), own }
}

/** What moving a note did to its attachments. */
export interface Carried {
  /** Files that moved, as `[old, new]`. Copies are not among them. */
  moves: [string, string][]
  /** The note's text, with its links right for its new folder. */
  relink(text: string): Promise<string>
  /** Put everything back, when the note itself could not be moved. */
  undo(): Promise<void>
}

/**
 * Ahead of the note at `oldPath` moving to `newPath`: put its attachments in
 * the attachment folder there, copying any that another note uses. The vault's
 * root and Thoughts share the vault's one attachment folder.
 */
export async function carryAttachments(
  fs: FileSystemAdapter,
  oldPath: string,
  newPath: string,
  assetsDir = assetsDirNow(),
): Promise<Carried> {
  const toDir = folderOfFile(newPath)
  const thoughts = thoughtsDir(useVaultStore.getState().config)
  const home =
    !toDir || toDir === thoughts || toDir.startsWith(`${thoughts}/`)
      ? assetsDir
      : `${toDir}/${ASSETS_DIR}`
  const leaving = (await attachmentsOf(fs, oldPath, assetsDir)).filter(
    (p) => !p.startsWith(`${home}/`),
  )
  // When there is no telling, a copy is safe.
  const shared = await usedElsewhere(fs, leaving, [oldPath], assetsDir).catch(
    () => new Set(leaving),
  )

  const moved = new Map<string, string>()
  const undo = async () => {
    for (const [from, to] of [...moved].reverse()) {
      await (shared.has(from) ? fs.remove(to) : fs.rename(to, from)).catch((err: unknown) =>
        console.error('Could not put an attachment back', err),
      )
    }
  }
  try {
    if (leaving.length > 0) await fs.mkdir(home)
    for (const from of leaving) {
      const to = await allocateUniqueFilePath(fs, `${home}/${baseName(from)}`)
      await (shared.has(from) ? fs.copy(from, to) : fs.rename(from, to))
      moved.set(from, to)
    }
  } catch (err) {
    await undo()
    throw err
  }
  return {
    moves: [...moved].filter(([from]) => !shared.has(from)),
    relink: async (text) =>
      (await relink(fs, text, folderOfFile(oldPath), toDir, moved, assetsDir)).text,
    undo,
  }
}
