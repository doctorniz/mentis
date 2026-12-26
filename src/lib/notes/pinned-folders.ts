import type { FileSystemAdapter } from '@/lib/fs'

/**
 * Whether the disk no longer has `folder`. Rejects if that cannot be read:
 * `exists` would answer false for a vault whose access has lapsed.
 */
export async function isFolderGone(fs: FileSystemAdapter, folder: string): Promise<boolean> {
  let dir = ''
  for (const name of folder.split('/')) {
    const entries = await fs.readdir(dir)
    if (!entries.some((e) => e.isDirectory && e.name === name)) return true
    dir = dir ? `${dir}/${name}` : name
  }
  return false
}
