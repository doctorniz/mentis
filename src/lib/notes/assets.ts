import type { FileSystemAdapter } from '@/lib/fs'
import { ASSETS_DIR } from '@/types/vault'

export const DEFAULT_ASSETS_DIR = ASSETS_DIR

function uniqueName(originalName: string): string {
  const dot = originalName.lastIndexOf('.')
  const stem = dot > 0 ? originalName.slice(0, dot) : originalName
  const ext = dot > 0 ? originalName.slice(dot) : ''
  const safe = stem.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60)
  const ts = Date.now().toString(36)
  const rand = Math.random().toString(36).slice(2, 6)
  return `${safe}-${ts}${rand}${ext}`
}

/**
 * Save a binary file to the given folder (default `Attachments/`) with a unique name.
 * Returns the vault-relative path (e.g. `Attachments/photo-abc123.png`).
 *
 * @param targetFolder  Optional folder override (vault-relative, no leading slash).
 *                      Pass `'/'` or `''` to save at vault root.
 */
export async function saveAsset(
  fs: FileSystemAdapter,
  fileName: string,
  data: Uint8Array,
  targetFolder?: string,
): Promise<string> {
  const folder =
    targetFolder && targetFolder !== '/'
      ? targetFolder.replace(/^\/+|\/+$/g, '')
      : DEFAULT_ASSETS_DIR
  await fs.mkdir(folder)
  const name = uniqueName(fileName)
  const path = `${folder}/${name}`
  await fs.writeFile(path, data)
  return path
}

/** Save a recording to `folder`, with the extension its MIME type calls for. */
export function saveRecording(
  fs: FileSystemAdapter,
  bytes: Uint8Array,
  mimeType: string | undefined,
  folder: string,
): Promise<string> {
  const ext = ['mp4', 'ogg', 'webm'].find((e) => mimeType?.includes(e)) ?? 'mp3'
  return saveAsset(fs, `recording.${ext}`, bytes, folder)
}

/**
 * Read a vault-relative asset and return a blob: URL.
 * Caller is responsible for revoking the URL when done.
 */
export async function assetToBlobUrl(fs: FileSystemAdapter, vaultPath: string): Promise<string> {
  const data = await fs.readFile(vaultPath)
  const ext = vaultPath.split('.').pop()?.toLowerCase() ?? ''
  const mime = MIME_MAP[ext] ?? 'application/octet-stream'
  // `data` is a `Uint8Array<ArrayBufferLike>` — strict lib.dom won't accept
  // the SharedArrayBuffer half of that union as a `BlobPart`. We always
  // get plain ArrayBuffer-backed bytes from `readFile`. See canvas-file-io.ts.
  const blob = new Blob([data as BlobPart], { type: mime })
  return URL.createObjectURL(blob)
}

const MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogg: 'video/ogg',
  mov: 'video/mp4',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  wma: 'audio/x-ms-wma',
}

export function isImagePath(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'].includes(ext)
}

export function isVideoPath(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return ['mp4', 'webm', 'ogg', 'mov', 'mkv', 'avi'].includes(ext)
}

export function isAudioPath(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return ['mp3', 'wav', 'm4a', 'aac', 'flac', 'wma'].includes(ext)
}
