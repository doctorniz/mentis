import type { FileSystemAdapter } from '@/lib/fs'
import { uniqueVaultPath } from '@/lib/fs/unique-path'
import { vaultPathsPointToSameFile } from '@/lib/fs/vault-path-equiv'

/**
 * Whether something else has the name `to`. Where case does not count, a file
 * would find itself there, so then the folder is read for that very name.
 */
export async function isTaken(fs: FileSystemAdapter, from: string, to: string): Promise<boolean> {
  if (!vaultPathsPointToSameFile(from, to)) return fs.exists(to)
  const slash = to.lastIndexOf('/')
  const siblings = await fs.readdir(to.slice(0, Math.max(0, slash)))
  return siblings.some((e) => e.name === to.slice(slash + 1))
}

/**
 * Rename a file, or a folder with everything in it, as one move on disk: dates
 * are kept, and stars follow. Nothing may be at `newPath`.
 */
export async function moveOnDisk(
  fs: FileSystemAdapter,
  oldPath: string,
  newPath: string,
): Promise<void> {
  if (oldPath === newPath) return
  if (!vaultPathsPointToSameFile(oldPath, newPath)) return fs.rename(oldPath, newPath)
  // Only the case changes. Where case does not count, the new name looks taken
  // by the file itself, so it goes by a free name first.
  const step = await uniqueVaultPath(fs, `${newPath}~`)
  await fs.rename(oldPath, step)
  try {
    await fs.rename(step, newPath)
  } catch (err) {
    await fs.rename(step, oldPath)
    throw err
  }
}

/**
 * Recursively collect all file paths under a directory.
 */
export async function collectFilePaths(fs: FileSystemAdapter, dirPath: string): Promise<string[]> {
  const result: string[] = []
  const entries = await fs.readdir(dirPath)
  for (const entry of entries) {
    if (entry.isDirectory) {
      result.push(...(await collectFilePaths(fs, entry.path)))
    } else {
      result.push(entry.path)
    }
  }
  return result
}
