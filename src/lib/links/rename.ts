import type { FileSystemAdapter } from '@/lib/fs'
import { titleForPath } from '@/core/registries'
import { createWikiLinkResolver, wikiStemKey } from '@/lib/markdown'
import { announceNoteWritten } from '@/lib/notes/note-written'
import { isIndexableTextPath, reindexFilePath } from '@/lib/search/build-vault-index'
import { getIndexLinks, getIndexManifest, whenSearchIndexOpen } from '@/lib/search/index'
import { toast } from '@/stores/toast'

const MEDIA_RE =
  /\.(png|jpe?g|gif|webp|svg|bmp|ico|mp4|webm|ogg|mov|mkv|avi|mp3|wav|m4a|aac|flac|wma)$/i
const LINK_RE = /(!?)\[\[([^\]|]+)(\|[^\]]+)?\]\]/g

const baseName = (path: string) => path.split('/').pop() ?? path
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

/** A link target without its `#heading` (or `#page=`). */
function linkBase(target: string): string {
  const hash = target.indexOf('#')
  return (hash === -1 ? target : target.slice(0, hash)).trim()
}

/**
 * `text` with every wiki-link and embed that went to `oldPath` naming
 * `newPath` instead. A link keeps its `#heading` and `|alias`, and its
 * extension if it was written with one. A folder it names is kept while the
 * file is still found there, else it becomes the file's new folder.
 */
export function rewriteLinks(
  text: string,
  oldPath: string,
  newPath: string,
  resolve: (link: string) => string | null,
): string {
  const oldName = baseName(oldPath)
  const sameName = wikiStemKey(oldName) === wikiStemKey(baseName(newPath))
  return text.replace(LINK_RE, (whole, bang: string, target: string, alias = '') => {
    const base = linkBase(target)
    const slash = base.lastIndexOf('/')
    const seg = base.slice(slash + 1)
    // Only a link by the file's name, not one that matched part of a path.
    if (wikiStemKey(seg) !== wikiStemKey(oldName) || resolve(base) !== oldPath) return whole
    const renamed = sameName
      ? seg
      : seg.toLowerCase() === oldName.toLowerCase()
        ? baseName(newPath)
        : titleForPath(newPath)
    let folder = base.slice(0, slash + 1)
    if (folder && !`/${newPath}`.toLowerCase().includes(`/${folder}${renamed}`.toLowerCase())) {
      folder = newPath.slice(0, newPath.lastIndexOf('/') + 1)
    }
    const rest = target.slice(target.indexOf(base) + base.length)
    return `${bang}[[${folder}${renamed}${rest}${alias}]]`
  })
}

/**
 * After `oldPath` was renamed or moved to `newPath`: point the links in other
 * files at it, and say how many files changed.
 */
export function updateLinksAfterRename(
  fs: FileSystemAdapter,
  oldPath: string,
  newPath: string,
): Promise<number> {
  return updateLinksAfterMoves(fs, [[oldPath, newPath]])
}

/**
 * `updateLinksAfterRename` for several files at once, as `[old, new]` paths.
 * A link by name alone still finds a file that only moved or changed type
 * (`Shop.md` → `Shop.list.md`), so those are left as they are.
 *
 * Pictures, videos and recordings are also followed by path, in markdown
 * images and a voice note's `audioPath`. The index does not hold those links,
 * so every note is read.
 */
export async function updateLinksAfterMoves(
  fs: FileSystemAdapter,
  moves: readonly (readonly [oldPath: string, newPath: string])[],
): Promise<number> {
  const newPaths = new Map(moves)
  const oldPaths = new Map(moves.map(([from, to]) => [to, from]))
  const renamed = new Set(
    moves
      .filter(([from, to]) => wikiStemKey(baseName(from)) !== wikiStemKey(baseName(to)))
      .map(([from]) => from),
  )
  let changed = 0
  try {
    await whenSearchIndexOpen()
    const [rows, manifest] = await Promise.all([getIndexLinks(), getIndexManifest()])
    // Resolve as the links did before the files moved.
    const paths = new Set(manifest.map((e) => oldPaths.get(e.path) ?? e.path))
    moves.forEach(([from]) => paths.add(from))
    const resolve = createWikiLinkResolver([...paths].sort())
    /** Which moved files each file links to in a way that needs a look. */
    const sources = new Map<string, Set<string>>()
    for (const { source, target } of rows) {
      const link = linkBase(target)
      const to = resolve(link)
      if (!to || !newPaths.has(to) || !(renamed.has(to) || link.includes('/'))) continue
      const file = newPaths.get(source) ?? source
      const targets = sources.get(file) ?? new Set()
      sources.set(file, targets.add(to))
    }
    const files = moves.map(([from]) => from).filter((p) => MEDIA_RE.test(p))
    const media = files.length > 0 ? await import('@/lib/notes/note-attachments') : null
    const mayName = media?.mentions(files)
    if (media) {
      for (const { path } of manifest) {
        if (isIndexableTextPath(path) && !sources.has(path)) sources.set(path, new Set())
      }
    }
    for (const [source, targets] of sources) {
      const text = await fs.readTextFile(source).catch(() => null)
      if (text === null) continue
      let next = text
      let follow = resolve
      if (media && mayName!(text) && /\.md$/i.test(source)) {
        const was = oldPaths.get(source) ?? source
        const linked = await media.relink(fs, text, folderOf(was), folderOf(source), newPaths)
        next = linked.text
        // A link that finds its file by path is not also followed by name.
        follow = (link) => (linked.own.has(link) ? null : resolve(link))
      }
      for (const to of targets) next = rewriteLinks(next, to, newPaths.get(to)!, follow)
      if (next === text) continue
      await fs.writeTextFile(source, next)
      announceNoteWritten(source)
      await reindexFilePath(fs, source)
      changed++
    }
  } catch (err) {
    console.error('Failed to update links after a rename', err)
  }
  if (changed > 0) toast.success(`Updated links in ${changed} ${changed === 1 ? 'note' : 'notes'}`)
  return changed
}
