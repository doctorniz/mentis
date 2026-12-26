import { fileTypes } from '@/core/registries'
import type { FileSystemAdapter } from '@/lib/fs'
import { freePath } from '@/lib/fs/unique-path'
import { useVaultStore } from '@/stores/vault'

function splitPath(path: string): { dir: string; name: string } {
  const i = path.lastIndexOf('/')
  return { dir: i === -1 ? '' : path.slice(0, i + 1), name: i === -1 ? path : path.slice(i + 1) }
}

export function canConvert(path: string): boolean {
  return fileTypes.resolve(path)?.convertTo !== undefined
}

export function convertLabel(path: string): string | undefined {
  return fileTypes.resolve(path)?.convertTo?.label
}

export interface ConvertResult {
  path: string
  warning?: string
}

/**
 * Converts `path` with its type's converter and writes the result beside it, and
 * the pictures in it where any note there keeps its own.
 * The original is never touched; an existing file is never overwritten.
 */
export async function convertVaultFile(
  fs: FileSystemAdapter,
  path: string,
): Promise<ConvertResult> {
  const spec = fileTypes.resolve(path)?.convertTo
  if (!spec) throw new Error('This file type cannot be converted.')

  const { dir, name } = splitPath(path)
  const suffix = fileTypes.matchedSuffix(path) ?? ''
  const title = name.slice(0, name.length - suffix.length)
  const noteDir = dir.replace(/\/$/, '')

  // The menus only ask `canConvert`: what a conversion needs loads with it.
  const [data, convert, { encodeMediaSrc, mediaSrc, noteAttachmentsDir }, { saveAsset }] =
    await Promise.all([
      fs.readFile(path),
      spec.run().then((m) => m.default),
      import('@/core/render/resolve-images'),
      import('@/lib/notes/assets'),
    ])
  const attachments = noteAttachmentsDir(noteDir, useVaultStore.getState().config)
  const out = await convert({
    data,
    title,
    saveAsset: async (fileName, bytes) =>
      encodeMediaSrc(mediaSrc(noteDir, await saveAsset(fs, fileName, bytes, attachments))),
  })

  const target = await freePath(dir, title, out.suffix, (p) => fs.exists(p))
  await fs.writeTextFile(target, out.content)
  window.dispatchEvent(new CustomEvent('ink:vault-changed'))
  return { path: target, warning: out.warning }
}
