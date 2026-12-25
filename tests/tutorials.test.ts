import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs/types'
import type { RemoteFileEntry, RemoteSyncProvider, SyncManifestEntry } from '@/lib/sync/types'
import { hashBytes } from '@/lib/sync/change-detector'
import { extractWikiLinks, resolveWikiLinkPath } from '@/lib/markdown'
import { createVault, FIRST_NOTE, takeFirstNotePending, TUTORIALS_DIR } from '@/lib/vault'
import { isUntouchedTutorial, TUTORIALS } from '@/lib/vault/tutorials'

const manifest = new Map<string, SyncManifestEntry>()
vi.mock('@/lib/sync/sync-state', () => ({
  SyncState: class {
    async getEntry(path: string) {
      return manifest.get(path) ?? null
    }
    async setEntry(e: SyncManifestEntry) {
      manifest.set(e.path, e)
    }
    async removeEntry(path: string) {
      manifest.delete(path)
    }
    async getAllEntries() {
      return [...manifest.values()]
    }
    async getCursor() {
      return null
    }
    async setCursor() {}
    async setLastSyncTimestamp() {}
  },
}))

vi.mock('@/lib/search/index', () => ({
  validFileHashes: async () => null,
  putFileHashes: async () => {},
}))

const { SyncManager } = await import('@/lib/sync/sync-manager')

const enc = (s: string) => new TextEncoder().encode(s)
const dec = (b?: Uint8Array) => new TextDecoder().decode(b)

function memoryFs(initial: Record<string, string> = {}) {
  const files = new Map(Object.entries(initial).map(([p, t]) => [p, enc(t)] as const))
  const dirs = new Set<string>()
  const allDirs = () => {
    const all = new Set(dirs)
    for (const path of files.keys()) {
      const parts = path.split('/').slice(0, -1)
      parts.forEach((_, i) => all.add(parts.slice(0, i + 1).join('/')))
    }
    return all
  }
  const fs = {
    type: 'opfs',
    init: async () => {},
    readFile: async (p: string) => {
      const data = files.get(p)
      if (!data) throw new Error(`missing ${p}`)
      return data
    },
    readTextFile: async (p: string) => dec(files.get(p)),
    writeFile: async (p: string, d: Uint8Array<ArrayBuffer>) => void files.set(p, d),
    writeTextFile: async (p: string, t: string) => void files.set(p, enc(t)),
    exists: async (p: string) => files.has(p) || allDirs().has(p),
    stat: async () => ({ size: 0, createdAt: new Date(), modifiedAt: new Date() }),
    mkdir: async (p: string) => void dirs.add(p),
    readdir: async (dir: string) => {
      const inDir = (p: string) => p.split('/').slice(0, -1).join('/') === dir
      const entry = (path: string, isDirectory: boolean) => ({
        name: path.split('/').pop()!,
        path,
        isDirectory,
      })
      return [
        ...[...allDirs()].filter(inDir).map((p) => entry(p, true)),
        ...[...files.keys()].filter(inDir).map((p) => entry(p, false)),
      ]
    },
    remove: async (p: string) => void files.delete(p),
    removeDir: async (p: string) => void dirs.delete(p),
  } as unknown as FileSystemAdapter
  return { fs, files }
}

function cloud(initial: Record<string, string> = {}) {
  const files = new Map(Object.entries(initial).map(([p, t]) => [p, enc(t)]))
  const entry = async (path: string): Promise<RemoteFileEntry> => ({
    path,
    hash: await hashBytes(files.get(path)!),
    rev: await hashBytes(files.get(path)!),
    modifiedAt: '2026-01-01T00:00:00.000Z',
    size: 0,
    isDirectory: false,
  })
  const provider = {
    type: 'dropbox',
    contentHash: hashBytes,
    listFiles: async () => ({
      entries: await Promise.all([...files.keys()].map(entry)),
      cursor: 'c',
      hasMore: false,
    }),
    listFolders: async () => [],
    download: async (p: string) => files.get(p)!,
    stat: async (p: string) => (files.has(p) ? entry(p) : null),
    upload: async (p: string, d: Uint8Array<ArrayBuffer>, rev: string | null) => {
      const now = files.has(p) ? await entry(p) : null
      if (now && now.rev !== rev && now.hash !== (await hashBytes(d))) return null
      files.set(p, d)
      return entry(p)
    },
    mkdir: async () => {},
  } as unknown as RemoteSyncProvider
  return { provider, files }
}

const tutorialsIn = (files: Map<string, unknown>) =>
  [...files.keys()].filter((p) => p.startsWith(`${TUTORIALS_DIR}/`))

beforeEach(() => {
  manifest.clear()
  takeFirstNotePending()
})

describe('the notes themselves', () => {
  it('are numbered from 01 without a gap, and start at the one a vault opens on', () => {
    const names = [...TUTORIALS.keys()].sort()
    expect(names[0]).toBe(FIRST_NOTE)
    names.forEach((name, i) => {
      expect(name).toMatch(new RegExp(`^Tutorials/${String(i + 1).padStart(2, '0')} .+\\.md$`))
    })
  })

  it('link only to each other, and the first to all the rest', () => {
    const paths = [...TUTORIALS.keys()]
    const links = (text: string) => extractWikiLinks(text).map((l) => l.target)
    for (const [path, text] of TUTORIALS) {
      expect(links(text), path).not.toHaveLength(0)
      for (const link of links(text)) {
        expect(resolveWikiLinkPath(link, paths), `${path} → ${link}`).not.toBeNull()
      }
    }
    expect(links(TUTORIALS.get(FIRST_NOTE)!)).toHaveLength(paths.length - 1)
  })

  it('hold Unix line endings, so every build writes the same bytes', () => {
    for (const text of TUTORIALS.values()) expect(text).not.toContain('\r')
  })
})

describe('a new vault', () => {
  it('gets the notebook when its folder is empty, and opens on the first note once', async () => {
    const { fs, files } = memoryFs()
    await createVault(fs, 'Mine')
    expect(tutorialsIn(files)).toHaveLength(TUTORIALS.size)
    expect(isUntouchedTutorial(FIRST_NOTE, dec(files.get(FIRST_NOTE)))).toBe(true)
    expect(takeFirstNotePending()).toBe(true)
    expect(takeFirstNotePending()).toBe(false)
  })

  it.each([
    ['a file', 'Plan.md'],
    ['only folders', 'Work/Plan.md'],
  ])('leaves a folder with %s in it alone', async (_, path) => {
    const { fs, files } = memoryFs({ [path]: '# Plan\n' })
    await createVault(fs, 'Mine')
    expect(tutorialsIn(files)).toEqual([])
    expect(takeFirstNotePending()).toBe(false)
  })
})

describe('syncing a new vault', () => {
  const edited = `${TUTORIALS_DIR}/06 Tasks.md`
  const stamp = (text: string) => `---\nmodified: '2026-12-25T00:00:00.000Z'\n---\n${text}`

  it('keeps unedited tutorials on the device, opened or not, and sends an edited one', async () => {
    const local = memoryFs({
      ...Object.fromEntries(TUTORIALS),
      [FIRST_NOTE]: stamp(TUTORIALS.get(FIRST_NOTE)!),
      [edited]: 'My own notes\n',
    })
    const remote = cloud({ 'Plan.md': '# Plan\n' })
    const mgr = new SyncManager(remote.provider, local.fs, 'v')
    await mgr.fullSync()
    await mgr.fullSync()
    expect(tutorialsIn(remote.files)).toEqual([edited])
    expect(tutorialsIn(local.files)).toHaveLength(TUTORIALS.size)
    expect(dec(local.files.get('Plan.md'))).toBe('# Plan\n')
  })

  it('does not send one that was only opened and closed', async () => {
    const local = memoryFs({ [FIRST_NOTE]: stamp(TUTORIALS.get(FIRST_NOTE)!) })
    const remote = cloud()
    const mgr = new SyncManager(remote.provider, local.fs, 'v')
    await mgr.pushFile(FIRST_NOTE)
    expect([...remote.files.keys()]).toEqual([])

    await local.fs.writeTextFile(FIRST_NOTE, stamp('Edited\n'))
    await mgr.pushFile(FIRST_NOTE)
    expect([...remote.files.keys()]).toEqual([FIRST_NOTE])
  })

  it('sends an edited one put back as it was', async () => {
    const local = memoryFs({ [edited]: 'My own notes\n' })
    const remote = cloud()
    const mgr = new SyncManager(remote.provider, local.fs, 'v')
    await mgr.pushFile(edited)
    await local.fs.writeTextFile(edited, TUTORIALS.get(edited)!)
    await mgr.pushFile(edited)
    expect(dec(remote.files.get(edited))).toBe(TUTORIALS.get(edited))
  })

  it('takes the cloud’s edited tutorial, with no conflict copy', async () => {
    const local = memoryFs({
      ...Object.fromEntries(TUTORIALS),
      [FIRST_NOTE]: stamp(TUTORIALS.get(FIRST_NOTE)!),
    })
    const remote = cloud({ [FIRST_NOTE]: 'Edited elsewhere\n' })
    const mgr = new SyncManager(remote.provider, local.fs, 'v')
    const heard = vi.fn()
    mgr.onConflict(heard)
    await mgr.fullSync()
    expect(dec(local.files.get(FIRST_NOTE))).toBe('Edited elsewhere\n')
    expect(tutorialsIn(local.files)).toHaveLength(TUTORIALS.size)
    expect(heard).not.toHaveBeenCalled()
  })
})
