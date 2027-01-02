import type { FileSystemAdapter } from '@/lib/fs'

/** A vault in memory, with real folders, that counts every change made to it. */
export function memoryVault(initial: Record<string, string> = {}) {
  const files = new Map<string, string>()
  const dirs = new Set<string>([''])
  const changes: string[] = []
  const parent = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')))
  const under = (p: string, dir: string) => p === dir || p.startsWith(`${dir}/`)
  const addDirs = (dir: string) => {
    for (let d = dir; d; d = parent(d)) dirs.add(d)
  }
  /** Put a file there without it counting as a change. */
  const seed = (path: string, text: string) => {
    addDirs(parent(path))
    files.set(path, text)
  }
  for (const [path, text] of Object.entries(initial)) seed(path, text)

  const fs = {
    type: 'opfs',
    init: async () => {},
    exists: async (p: string) => files.has(p) || dirs.has(p),
    readTextFile: async (p: string) => {
      if (!files.has(p)) throw new Error(`Not found: ${p}`)
      return files.get(p)!
    },
    writeTextFile: async (p: string, text: string) => {
      changes.push(`write ${p}`)
      seed(p, text)
    },
    mkdir: async (p: string) => {
      changes.push(`mkdir ${p}`)
      addDirs(p)
    },
    readdir: async (dir: string) => {
      if (!dirs.has(dir)) throw new Error(`Not found: ${dir}`)
      const entry = (path: string, isDirectory: boolean) => ({
        name: path.slice(path.lastIndexOf('/') + 1),
        path,
        type: 'other',
        isDirectory,
      })
      return [
        ...[...dirs].filter((d) => d && parent(d) === dir).map((d) => entry(d, true)),
        ...[...files.keys()].filter((f) => parent(f) === dir).map((f) => entry(f, false)),
      ]
    },
    rename: async (from: string, to: string) => {
      changes.push(`rename ${from} ${to}`)
      if (!files.has(from) && !dirs.has(from)) throw new Error(`Not found: ${from}`)
      for (const [p, text] of [...files]) {
        if (!under(p, from)) continue
        files.delete(p)
        seed(to + p.slice(from.length), text)
      }
      for (const d of [...dirs]) {
        if (!d || !under(d, from)) continue
        dirs.delete(d)
        addDirs(to + d.slice(from.length))
      }
    },
    copy: async (from: string, to: string) => {
      changes.push(`copy ${from} ${to}`)
      seed(to, files.get(from)!)
    },
    remove: async (p: string) => {
      changes.push(`remove ${p}`)
      if (!files.delete(p)) throw new Error(`Not found: ${p}`)
    },
    removeDir: async (dir: string) => {
      changes.push(`removeDir ${dir}`)
      for (const p of [...files.keys()]) if (under(p, dir)) files.delete(p)
      for (const d of [...dirs]) if (d && under(d, dir)) dirs.delete(d)
    },
  } as unknown as FileSystemAdapter

  return {
    fs,
    files,
    dirs,
    seed,
    /** Changes to the vault, leaving out the app's own folder, where chats are saved. */
    changes: () => changes.filter((c) => !c.includes(' _mentis')),
  }
}
