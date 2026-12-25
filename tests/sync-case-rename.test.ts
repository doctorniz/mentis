import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs/types'
import type { FileEntry } from '@/types/files'
import type { RemoteFileEntry, RemoteSyncProvider, SyncManifestEntry } from '@/lib/sync/types'
import { dropboxContentHash } from '@/lib/sync/providers/dropbox'

// The manifest lives in IndexedDB; an in-memory one is enough here.
const manifest = new Map<string, SyncManifestEntry>()
let cursor: string | null = null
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
      return cursor
    }
    async setCursor(c: string) {
      cursor = c
    }
    async setLastSyncTimestamp() {}
  },
}))
vi.mock('@/lib/search/index', () => ({
  validFileHashes: async () => null,
  putFileHashes: async () => {},
}))

const { SyncManager } = await import('@/lib/sync/sync-manager')

const enc = (s: string) => new TextEncoder().encode(s)
const dec = (b: Uint8Array | undefined) => (b ? new TextDecoder().decode(b) : undefined)
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** A device's files. Windows finds `todo.md` as `Todo.md` and keeps its name; others do not. */
class Disk {
  files = new Map<string, string>()
  constructor(private ignoresCase: boolean) {}

  private find = (path: string) =>
    this.files.has(path) || !this.ignoresCase
      ? path
      : ([...this.files.keys()].find((k) => same(k, path)) ?? path)
  rename(from: string, to: string) {
    for (const [path, text] of [...this.files]) {
      if (path !== from && !path.startsWith(from + '/')) continue
      this.files.delete(path)
      this.files.set(to + path.slice(from.length), text)
    }
  }
  fs = {
    readFile: async (p: string) => {
      const text = this.files.get(this.find(p))
      if (text === undefined) throw new Error(`missing ${p}`)
      return enc(text)
    },
    writeFile: async (p: string, d: Uint8Array) => void this.files.set(this.find(p), dec(d)!),
    exists: async (p: string) =>
      this.files.has(this.find(p)) || [...this.files.keys()].some((k) => k.startsWith(p + '/')),
    stat: async (p: string) => ({
      size: this.files.get(this.find(p))!.length,
      createdAt: new Date(0),
      modifiedAt: new Date(0),
    }),
    remove: async (p: string) => void this.files.delete(this.find(p)),
    mkdir: async () => {},
    rename: async (from: string, to: string) => this.rename(this.find(from), to),
    readdir: async (dir: string) => {
      const prefix = dir ? dir + '/' : ''
      const seen = new Map<string, FileEntry>()
      for (const path of this.files.keys()) {
        if (!path.startsWith(prefix)) continue
        const [name, ...rest] = path.slice(prefix.length).split('/')
        seen.set(name, { name, path: prefix + name, type: 'other', isDirectory: rest.length > 0 })
      }
      return [...seen.values()]
    },
  } as unknown as FileSystemAdapter
}

/** Dropbox in memory: one file for all spellings of a name, under the first one. */
class Cloud {
  files = new Map<string, { path: string; text: string; rev: string }>()
  log: string[] = []

  put(path: string, text: string) {
    const key = path.toLowerCase()
    const spelled = this.files.get(key)?.path ?? path
    this.files.set(key, { path: spelled, text, rev: `rev-${this.log.length + 1}` })
    this.log.push(key)
  }
  delete(path: string) {
    this.files.delete(path.toLowerCase())
    this.log.push(path.toLowerCase())
  }
  text = (path: string) => this.files.get(path.toLowerCase())?.text
  paths = () => [...this.files.values()].map((f) => f.path).sort()

  entry = async (key: string): Promise<RemoteFileEntry> => {
    const { path, text, rev } = this.files.get(key)!
    const hash = await dropboxContentHash(enc(text))
    return { path, hash, rev, modifiedAt: new Date().toISOString(), isDirectory: false, size: 0 }
  }

  provider = {
    type: 'dropbox',
    listFiles: async () => {
      const entries = await Promise.all([...this.files.keys()].map(this.entry))
      return { entries, cursor: String(this.log.length), hasMore: false }
    },
    listChanges: async (from: string) => {
      const keys = [...new Set(this.log.slice(Number(from)))]
      return {
        entries: await Promise.all(keys.filter((k) => this.files.has(k)).map(this.entry)),
        deleted: keys.filter((k) => !this.files.has(k)),
        cursor: String(this.log.length),
        hasMore: false,
      }
    },
    download: async (p: string) => {
      const text = this.text(p)
      if (text === undefined) throw new Error(`not found ${p}`)
      return enc(text)
    },
    stat: async (p: string) =>
      this.files.has(p.toLowerCase()) ? this.entry(p.toLowerCase()) : null,
    upload: async (p: string, d: Uint8Array, rev: string | null) => {
      const now = this.files.get(p.toLowerCase())
      if (now?.text !== dec(d)) {
        if (now && now.rev !== rev) return null
        this.put(p, dec(d)!)
      }
      return this.entry(p.toLowerCase())
    },
    move: async (from: string, to: string) => {
      const text = this.text(from)
      if (text === undefined) return
      this.delete(from)
      this.put(to, text)
    },
    mkdir: async () => {},
    listFolders: async () => [],
    contentHash: dropboxContentHash,
  } as unknown as RemoteSyncProvider
}

beforeEach(() => {
  manifest.clear()
  cursor = null
})

describe.each([
  ['Windows', true],
  ['a device that tells case apart', false],
])('a file renamed only in case, on %s', (_name, ignoresCase) => {
  /** A device in sync with a cloud holding `initial`. */
  async function device(initial: Record<string, string>) {
    const cloud = new Cloud()
    for (const [path, text] of Object.entries(initial)) cloud.put(path, text)
    const disk = new Disk(ignoresCase)
    const mgr = new SyncManager(cloud.provider, disk.fs, 'v')
    const copies: string[] = []
    mgr.onConflict(({ copyPath }) => copies.push(copyPath))
    await mgr.fullSync()
    const here = () => Object.fromEntries(disk.files)
    return { cloud, disk, mgr, copies, here }
  }

  it('stays on both sides', async () => {
    const { cloud, disk, mgr, copies, here } = await device({ 'todo.md': 'base' })
    disk.rename('todo.md', 'Todo.md')
    for (let i = 0; i < 3; i++) await mgr.fullSync()
    expect(here()).toEqual({ 'Todo.md': 'base' })
    expect(cloud.paths()).toEqual(['todo.md'])
    expect([...manifest.keys()]).toEqual(['Todo.md'])
    expect(copies).toEqual([])
  })

  it('and edited: the edit is sent', async () => {
    const { cloud, disk, mgr, copies, here } = await device({ 'todo.md': 'base' })
    disk.rename('todo.md', 'Todo.md')
    disk.files.set('Todo.md', 'mine')
    await mgr.fullSync()
    await mgr.fullSync()
    expect(here()).toEqual({ 'Todo.md': 'mine' })
    expect(cloud.text('todo.md')).toBe('mine')
    expect(copies).toEqual([])
  })

  it('and saved before the next full sync', async () => {
    const { cloud, disk, mgr, copies, here } = await device({ 'todo.md': 'base' })
    const upload = vi.spyOn(cloud.provider, 'upload')
    disk.rename('todo.md', 'Todo.md')
    disk.files.set('Todo.md', 'mine')
    await mgr.pushFile('Todo.md')
    expect(upload.mock.calls[0][2]).toBe('rev-1')
    await mgr.pull()
    await mgr.fullSync()
    expect(here()).toEqual({ 'Todo.md': 'mine' })
    expect(cloud.text('todo.md')).toBe('mine')
    expect([...manifest.keys()]).toEqual(['Todo.md'])
    expect(copies).toEqual([])
  })

  it('takes an edit made elsewhere, in a check and in a full sync', async () => {
    const { cloud, disk, mgr, copies, here } = await device({ 'todo.md': 'base' })
    disk.rename('todo.md', 'Todo.md')
    cloud.put('todo.md', 'theirs')
    await mgr.pull()
    expect(here()).toEqual({ 'Todo.md': 'theirs' })
    cloud.put('todo.md', 'again')
    await mgr.fullSync()
    expect(here()).toEqual({ 'Todo.md': 'again' })
    expect(copies).toEqual([])
  })

  it('and edited on both sides: both edits are kept', async () => {
    const { cloud, disk, mgr, copies, here } = await device({ 'todo.md': 'base' })
    disk.rename('todo.md', 'Todo.md')
    disk.files.set('Todo.md', 'mine')
    cloud.put('todo.md', 'theirs')
    await mgr.pushFile('Todo.md')
    expect(copies).toHaveLength(1)
    expect(here()).toEqual({ 'Todo.md': 'mine', [copies[0]]: 'theirs' })
    expect(cloud.text('todo.md')).toBe('mine')
  })

  it('and deleted elsewhere: it goes to the trash here', async () => {
    const { cloud, disk, mgr, here } = await device({ 'todo.md': 'base', 'b.md': 'b' })
    disk.rename('todo.md', 'Todo.md')
    cloud.delete('todo.md')
    await mgr.pull()
    expect(Object.keys(here()).filter((p) => !p.startsWith('_mentis/trash/'))).toEqual(['b.md'])
    expect(Object.values(here()).sort()).toEqual(['b', 'base'])
  })

  it('and then deleted here: it goes to the trash there', async () => {
    const { cloud, disk, mgr } = await device({ 'todo.md': 'base', 'b.md': 'b' })
    disk.rename('todo.md', 'Todo.md')
    await mgr.fullSync()
    disk.files.delete('Todo.md')
    await mgr.fullSync()
    expect(cloud.text('todo.md')).toBeUndefined()
    expect(cloud.paths().some((p) => /^_mentis\/trash\/.*todo\.md$/i.test(p))).toBe(true)
  })

  it('a folder: every file stays, and a new one there joins them', async () => {
    const { cloud, disk, mgr, copies, here } = await device({
      'work/a.md': 'a',
      'work/b/c.md': 'c',
    })
    disk.rename('work', 'Work')
    cloud.put('work/new.md', 'new')
    await mgr.pull()
    await mgr.fullSync()
    await mgr.fullSync()
    expect(here()).toEqual({ 'Work/a.md': 'a', 'Work/b/c.md': 'c', 'Work/new.md': 'new' })
    expect(cloud.paths()).toEqual(['work/a.md', 'work/b/c.md', 'work/new.md'])
    expect(copies).toEqual([])
  })
})

describe('two files here whose names differ only in case', () => {
  it('neither text is lost, nor either file deleted', async () => {
    const cloud = new Cloud()
    cloud.put('todo.md', 'one')
    const disk = new Disk(false)
    const mgr = new SyncManager(cloud.provider, disk.fs, 'v')
    await mgr.fullSync()
    disk.files.set('Todo.md', 'two')
    await mgr.pushFile('Todo.md')
    for (let i = 0; i < 3; i++) await mgr.fullSync()
    expect([...disk.files.keys()]).toEqual(expect.arrayContaining(['todo.md', 'Todo.md']))
    expect([...disk.files.values()]).toEqual(expect.arrayContaining(['one', 'two']))
    const there = [...cloud.files.values()].map((f) => f.text)
    expect(there).toEqual(expect.arrayContaining(['one', 'two']))
  })
})
