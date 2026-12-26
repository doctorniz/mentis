import { thoughtsDir } from '@/lib/board'
import type { FileSystemAdapter } from '@/lib/fs'
import { DEFAULT_ASSETS_DIR, assetToBlobUrl } from '@/lib/notes/assets'
import { attachmentsDir } from '@/lib/vault/attachments-dir'
import type { VaultConfig } from '@/types/vault'

/**
 * Anything the browser can already load: a scheme, a protocol-relative URL or a fragment.
 * A colon with a space after it is a folder's name ("Files: mine"), not a scheme.
 */
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:(?!\s)|\/\/|#)/i
const CSS_URL = /url\(\s*(["']?)(.*?)\1\s*\)/g
/** What a markdown link destination cannot hold bare. */
const UNSAFE_IN_LINK = /[\s()<>"\\\p{Cc}]/u

/** The folder a file is in, '' at the vault's root. */
export function folderOfFile(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')))
}

/**
 * Where a note in `noteDir` ('' at the vault's root) keeps its attachments: in
 * `Attachments/` beside it. Notes at the root and in Thoughts share the vault's
 * attachment folder, and so do templates, whose text is copied into notes in
 * other folders.
 */
export function noteAttachmentsDir(
  noteDir: string,
  config: Pick<VaultConfig, 'attachmentFolder' | 'thoughtsFolder' | 'templateFolder'> | null,
): string {
  const templates = config?.templateFolder?.replace(/^\/+|\/+$/g, '')
  const shared = [thoughtsDir(config), templates].some(
    (dir) => dir && (noteDir === dir || noteDir.startsWith(`${dir}/`)),
  )
  return !noteDir || shared || /^[_.]/.test(noteDir)
    ? attachmentsDir(config)
    : `${noteDir}/${DEFAULT_ASSETS_DIR}`
}

/** How a note in `noteDir` names the file at `path`: from its own folder, else from the root. */
export function nameFromNote(noteDir: string, path: string): string {
  return noteDir && path.startsWith(`${noteDir}/`) ? path.slice(noteDir.length + 1) : path
}

/**
 * The `src` a note in `noteDir` has for the file at `path`. Links are read
 * decoded, so a name that itself reads as encoded has to be encoded.
 */
export function mediaSrc(noteDir: string, path: string): string {
  return nameFromNote(noteDir, path).replace(/%(?=[0-9a-f]{2})/gi, '%25')
}

/**
 * Vault paths a media link may mean, most likely first: in the folder of the
 * note it is in (`noteDir`, '' at the root; left out when there is none), in
 * the attachment folder, then as written from the vault's root.
 */
export function imageCandidates(
  src: string,
  assetsDir = DEFAULT_ASSETS_DIR,
  noteDir?: string,
): string[] {
  if (!src || EXTERNAL.test(src)) return []
  let path = src
  try {
    path = decodeURIComponent(src)
  } catch {
    // keep the raw text
  }
  path = path.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '')
  if (!path || path.split('/').includes('..')) return []
  const fromRoot = path.startsWith(`${assetsDir}/`) ? [path] : [`${assetsDir}/${path}`, path]
  if (noteDir === undefined) return fromRoot
  return [...new Set([noteDir ? `${noteDir}/${path}` : path, ...fromRoot])]
}

/**
 * The vault file a media link in a note names, or null. The link exactly as
 * written comes last: a file whose own name reads as encoded (`a%20b.png`).
 */
export async function findVaultMedia(
  fs: Pick<FileSystemAdapter, 'exists'>,
  src: string,
  noteDir: string,
  assetsDir = DEFAULT_ASSETS_DIR,
): Promise<string | null> {
  if (!src) return null
  const paths = imageCandidates(src, assetsDir, noteDir)
  if (!paths.includes(src) && !src.split('/').includes('..')) paths.push(src)
  for (const path of paths) {
    if (await fs.exists(path).catch(() => false)) return path
  }
  return null
}

/** A blob URL for the file a media link in a note names; rejects when there is none. */
export async function mediaToBlobUrl(
  fs: FileSystemAdapter,
  src: string,
  noteDir: string,
  assetsDir?: string,
): Promise<string> {
  const path = await findVaultMedia(fs, src, noteDir, assetsDir)
  if (!path) throw new Error(`File not found: ${src}`)
  return assetToBlobUrl(fs, path)
}

/**
 * A media path as a markdown link destination: percent-encoded where markdown
 * cannot carry it bare, and otherwise left as it is. Already encoded text is
 * not encoded again.
 */
export function encodeMediaSrc(src: string): string {
  if (EXTERNAL.test(src) || !UNSAFE_IN_LINK.test(src)) return src
  return (
    src
      .replace(/%(?![0-9a-f]{2})/gi, '%25')
      .replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))
      .replace(/[\s<>"\\\p{Cc}]/gu, encodeURIComponent)
      // "Files: mine/" would read as a scheme once its space is encoded.
      .replace(/^[^/]+/, (first) => first.replace(/:/g, '%3A'))
  )
}

export interface ImageResolver {
  /** Points every vault image in `root` at a blob URL. Unresolvable ones are left alone. */
  resolve(root: ParentNode): Promise<void>
  /** Revokes every blob URL this resolver created. */
  dispose(): void
}

export function createImageResolver(
  fs: FileSystemAdapter,
  assetsDir = DEFAULT_ASSETS_DIR,
  noteDir?: string,
): ImageResolver {
  // Keyed by vault path; holds the promise so concurrent lookups share one blob.
  const urls = new Map<string, Promise<string | null>>()

  function load(path: string): Promise<string | null> {
    let pending = urls.get(path)
    if (!pending) {
      pending = fs
        .exists(path)
        .then((found) => (found ? assetToBlobUrl(fs, path) : null))
        .catch(() => null)
      urls.set(path, pending)
    }
    return pending
  }

  async function urlFor(src: string): Promise<string | null> {
    for (const path of imageCandidates(src, assetsDir, noteDir)) {
      const url = await load(path)
      if (url) return url
    }
    return null
  }

  async function resolve(root: ParentNode): Promise<void> {
    const jobs: Promise<void>[] = []

    for (const img of root.querySelectorAll('img[src]')) {
      jobs.push(
        urlFor(img.getAttribute('src') ?? '').then((url) => {
          if (url) img.setAttribute('src', url)
        }),
      )
    }

    // Marp draws `![bg](…)` as a CSS background on a <figure>.
    for (const el of root.querySelectorAll('[style*="url("]')) {
      const style = el.getAttribute('style') ?? ''
      const sources = [...style.matchAll(CSS_URL)].map((m) => m[2])
      jobs.push(
        Promise.all(sources.map(urlFor)).then((found) => {
          let i = 0
          el.setAttribute(
            'style',
            style.replace(CSS_URL, (whole) => {
              const url = found[i++]
              return url ? `url("${url}")` : whole
            }),
          )
        }),
      )
    }

    await Promise.all(jobs)
  }

  return {
    resolve,
    dispose() {
      for (const pending of urls.values())
        void pending.then((url) => {
          if (url) URL.revokeObjectURL(url)
        })
      urls.clear()
    },
  }
}
