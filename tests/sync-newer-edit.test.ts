import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs/types'
import type { FileEntry } from '@/types/files'
import type { RemoteFileEntry, RemoteSyncProvider, SyncManifestEntry } from '@/lib/sync/types'
import { DropboxProvider, dropboxContentHash } from '@/lib/sync/providers/dropbox'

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
vi.mock('@/lib/sync/token-store', () => ({
  getToken: async () => ({ accessToken: 't', refreshToken: null, expiresAt: Infinity }),
  setToken: async () => {},
  clearToken: async () => {},
}))

const { SyncManager } = await import('@/lib/sync/sync-manager')

const enc = (s: string) => new TextEncoder().encode(s)
const dec = (b: Uint8Array | undefined) => (b ? new TextDecoder().decode(b) : undefined)

function memoryFs(files: Map<string, Uint8Array>): FileSystemAdapter {
  return {
    readFile: async (p: string) => {
      const f = files.get(p)
      if (!f) throw new Error(`missing ${p}`)
      return f
    },
    writeFile: async (p: string, d: Uint8Array) => void files.set(p, d),
    exists: async (p: string) =>
      files.has(p) || [...files.keys()].some((k) => k.startsWith(p + '/')),
    mkdir: async () => {},
    readdir: async (dir: string) => {
      const prefix = dir ? dir + '/' : ''
      const seen = new Map<string, FileEntry>()
      for (const path of files.keys()) {
        if (!path.startsWith(prefix)) continue
        const [name, ...rest] = path.slice(prefix.length).split('/')
        seen.set(name, { name, path: prefix + name, type: 'other', isDirectory: rest.length > 0 })
      }
      return [...seen.values()]
    },
  } as unknown as FileSystemAdapter
}

/** Dropbox in memory, with its rules: every write is a new version, and one that names
 *  another version than the file's is refused unless the contents are the same. */
class Cloud {
  files = new Map<string, { data: Uint8Array; rev: string }>()
  log: string[] = []
  /** Run once, just before the next upload lands. */
  beforeUpload: (() => void) | null = null

  /** Another device's save. */
  put(path: string, text: string) {
    this.files.set(path, { data: enc(text), rev: `rev-${this.log.length + 1}` })
    this.log.push(path)
  }
  delete(path: string) {
    this.files.delete(path)
    this.log.push(path)
  }
  text = (path: string) => dec(this.files.get(path)?.data)

  entry = async (path: string): Promise<RemoteFileEntry> => ({
    path,
    hash: await dropboxContentHash(this.files.get(path)!.data),
    rev: this.files.get(path)!.rev,
    modifiedAt: new Date().toISOString(),
    isDirectory: false,
    size: 0,
  })

  provider = {
    type: 'dropbox',
    listFiles: async () => {
      const at = String(this.log.length)
      const entries = await Promise.all([...this.files.keys()].map(this.entry))
      return { entries, cursor: at, hasMore: false }
    },
    listChanges: async (from: string) => {
      const at = String(this.log.length)
      const paths = [...new Set(this.log.slice(Number(from)))]
      return {
        entries: await Promise.all(paths.filter((p) => this.files.has(p)).map(this.entry)),
        deleted: paths.filter((p) => !this.files.has(p)),
        cursor: at,
        hasMore: false,
      }
    },
    download: async (p: string) => {
      const f = this.files.get(p)
      if (!f) throw new Error(`not found ${p}`)
      return f.data
    },
    stat: async (p: string) => (this.files.has(p) ? this.entry(p) : null),
    upload: async (p: string, d: Uint8Array, rev: string | null) => {
      const before = this.beforeUpload
      this.beforeUpload = null
      before?.()
      const now = this.files.get(p)
      if (now && dec(now.data) !== dec(d)) {
        if (rev !== undefined && now.rev !== rev) return null
      }
      if (!now || dec(now.data) !== dec(d)) this.put(p, dec(d)!)
      return this.entry(p)
    },
    mkdir: async () => {},
    listFolders: async () => [],
    contentHash: dropboxContentHash,
  } as unknown as RemoteSyncProvider
}

/** A device in sync with a cloud holding `initial`. */
async function device(initial: Record<string, string>) {
  const cloud = new Cloud()
  for (const [path, text] of Object.entries(initial)) cloud.put(path, text)
  const local = new Map<string, Uint8Array>()
  const mgr = new SyncManager(cloud.provider, memoryFs(local), 'v')
  const copies: string[] = []
  mgr.onConflict(({ copyPath }) => copies.push(copyPath))
  await mgr.fullSync()
  const save = (path: string, text: string) => {
    local.set(path, enc(text))
    return mgr.pushFile(path)
  }
  return { cloud, local, mgr, copies, save }
}

beforeEach(() => {
  manifest.clear()
  cursor = null
})

describe('a save when another device has changed the file since the last check', () => {
  it('stays, and the other edit is kept beside it on both sides', async () => {
    const { cloud, local, copies, save } = await device({ 'note.md': 'base' })
    cloud.put('note.md', 'theirs')
    await save('note.md', 'mine')

    expect(dec(local.get('note.md'))).toBe('mine')
    expect(cloud.text('note.md')).toBe('mine')
    expect(copies).toHaveLength(1)
    expect(dec(local.get(copies[0]))).toBe('theirs')
    expect(cloud.text(copies[0])).toBe('theirs')
  })

  it('a new file with the name of one made there keeps both', async () => {
    const { cloud, copies, save } = await device({ 'other.md': 'x' })
    cloud.put('note.md', 'theirs')
    await save('note.md', 'mine')
    expect(cloud.text('note.md')).toBe('mine')
    expect(copies.map(cloud.text)).toEqual(['theirs'])
  })

  it('the same edit on both makes no copy', async () => {
    const { cloud, copies, save } = await device({ 'note.md': 'base' })
    cloud.put('note.md', 'same')
    await save('note.md', 'same')
    expect(cloud.text('note.md')).toBe('same')
    expect(copies).toEqual([])
  })

  it('saved there again with the contents it had: this edit is sent, with no copy', async () => {
    const { cloud, copies, save } = await device({ 'note.md': 'base' })
    cloud.put('note.md', 'base')
    await save('note.md', 'mine')
    expect(cloud.text('note.md')).toBe('mine')
    expect(copies).toEqual([])
  })

  it('deleted there: the edit brings it back', async () => {
    const { cloud, copies, save } = await device({ 'note.md': 'base' })
    cloud.delete('note.md')
    await save('note.md', 'mine')
    expect(cloud.text('note.md')).toBe('mine')
    expect(copies).toEqual([])
  })

  it('is found by a check already under way that had looked before the change', async () => {
    const { cloud, mgr, copies, save } = await device({ 'note.md': 'base' })
    const list = cloud.provider.listChanges.bind(cloud.provider)
    let listed = () => {}
    let goOn = () => {}
    const looked = new Promise<void>((r) => (listed = r))
    const held = new Promise<void>((r) => (goOn = r))
    cloud.provider.listChanges = async (from) => {
      const result = await list(from)
      listed()
      await held
      return result
    }
    const pull = mgr.pull()
    await looked
    cloud.put('note.md', 'theirs')
    const saved = save('note.md', 'mine')
    goOn()
    await Promise.all([pull, saved])
    expect(cloud.text('note.md')).toBe('mine')
    expect(copies.map(cloud.text)).toEqual(['theirs'])
  })

  it('and that edit is brought in here while the save is on its way: it is not replaced', async () => {
    const { cloud, local, mgr, copies, save } = await device({ 'a/note.md': 'base' })
    let goOn = () => {}
    const held = new Promise<void>((r) => (goOn = r))
    const mkdir = vi.spyOn(cloud.provider, 'mkdir').mockImplementationOnce(() => held)
    const saved = save('a/note.md', 'mine')
    await vi.waitFor(() => expect(mkdir).toHaveBeenCalled())
    // Later than the last sync by the clock, so theirs stays and this one is copied.
    await new Promise((r) => setTimeout(r, 5))
    cloud.put('a/note.md', 'theirs')
    await mgr.pull()
    goOn()
    await saved
    expect(cloud.text('a/note.md')).toBe('theirs')
    expect(dec(local.get('a/note.md'))).toBe('theirs')
    expect(copies.map(cloud.text)).toEqual(['mine'])
  })

  it('with the connection gone right after: nothing is replaced, and the next check settles it', async () => {
    const { cloud, mgr, copies, save } = await device({ 'note.md': 'base' })
    const list = cloud.provider.listChanges
    cloud.provider.listChanges = async () => {
      throw new Error('offline')
    }
    cloud.put('note.md', 'theirs')
    await expect(save('note.md', 'mine')).rejects.toThrow('offline')
    expect(cloud.text('note.md')).toBe('theirs')

    cloud.provider.listChanges = list
    await mgr.pull()
    expect(cloud.text('note.md')).toBe('mine')
    expect(copies.map(cloud.text)).toEqual(['theirs'])
  })

  it('a drawing: one copy of it whole, and no strokes lost', async () => {
    const ref = JSON.stringify({ version: 5, assetId: 'a', layers: [{ id: 'l1' }, { id: 'l2' }] })
    const [l1, l2] = ['l1', 'l2'].map((l) => `_mentis/_drawings/a/${l}.png`)
    const files = { 'D.canvas': ref, [l1]: 'l1', [l2]: 'l2' }
    const { cloud, local, copies, save } = await device(files)
    cloud.put(l1, 'l1 theirs')
    cloud.put(l2, 'l2 theirs')
    await Promise.all([save(l1, 'l1 mine'), save(l2, 'l2 mine')])

    expect(copies).toHaveLength(1)
    const pixels = (canvas: string) => {
      const id = JSON.parse(dec(local.get(canvas))!).assetId as string
      return ['l1', 'l2'].map((l) => cloud.text(`_mentis/_drawings/${id}/${l}.png`))
    }
    expect([pixels('D.canvas'), pixels(copies[0])].sort()).toEqual([
      ['l1 mine', 'l2 mine'],
      ['l1 theirs', 'l2 theirs'],
    ])
  })
})

describe('a drawing whose files disagree on which edit is later, by a clock that is off', () => {
  const [l1, l2] = ['l1', 'l2'].map((l) => `_mentis/_drawings/a/${l}.png`)
  const files = {
    'D.canvas': JSON.stringify({ version: 5, assetId: 'a', layers: [{ id: 'l1' }, { id: 'l2' }] }),
    [l1]: 'l1',
    [l2]: 'l2',
  }

  for (const run of ['pull', 'fullSync'] as const) {
    for (const ahead of [l1, l2]) {
      it(`${run}, ${ahead.slice(-6)} synced later: one side whole, the other whole beside it`, async () => {
        const { cloud, local, mgr, copies } = await device(files)
        for (const layer of [l1, l2]) {
          const at = Date.now() + (layer === ahead ? 60_000 : -60_000)
          manifest.set(layer, {
            ...manifest.get(layer)!,
            lastSyncedAt: new Date(at).toISOString(),
          })
          cloud.put(layer, `${layer.slice(-6, -4)} theirs`)
          local.set(layer, enc(`${layer.slice(-6, -4)} mine`))
        }
        await mgr[run]()

        expect(copies).toHaveLength(1)
        const both = (read: (path: string) => string | undefined) =>
          ['D.canvas', copies[0]]
            .map((canvas) => {
              const id = JSON.parse(dec(local.get(canvas))!).assetId as string
              return ['l1', 'l2'].map((l) => read(`_mentis/_drawings/${id}/${l}.png`))
            })
            .sort()
        const whole = [
          ['l1 mine', 'l2 mine'],
          ['l1 theirs', 'l2 theirs'],
        ]
        expect(both(cloud.text)).toEqual(whole)
        expect(both((path) => dec(local.get(path)))).toEqual(whole)
      })
    }
  }
})

describe('saves with nothing changed elsewhere', () => {
  it('two at once: the later contents end up there, with no copy', async () => {
    const { cloud, copies, save } = await device({ 'note.md': 'base' })
    await Promise.all([save('note.md', 'one'), save('note.md', 'two')])
    await save('note.md', 'three')
    expect(cloud.text('note.md')).toBe('three')
    expect(copies).toEqual([])
  })

  it('one renamed only in case goes in place of the file Dropbox has', async () => {
    const { cloud, save } = await device({ 'todo.md': 'base' })
    const upload = vi.spyOn(cloud.provider, 'upload')
    await save('Todo.md', 'mine')
    expect(upload.mock.calls[0][2]).toBe('rev-1')
  })

  it('a file synced before versions were kept is sent, unless it has changed there', async () => {
    const { cloud, copies, save } = await device({ 'a.md': 'base', 'b.md': 'base' })
    for (const entry of manifest.values()) delete entry.remoteRev
    cloud.put('b.md', 'theirs')
    await save('a.md', 'mine')
    expect(copies).toEqual([])
    await save('b.md', 'mine')
    expect([cloud.text('a.md'), cloud.text('b.md')]).toEqual(['mine', 'mine'])
    expect(copies.map(cloud.text)).toEqual(['theirs'])
  })
})

describe('a full sync', () => {
  it('leaves a file changed there after it looked, and the next check keeps both', async () => {
    const { cloud, local, mgr, copies } = await device({ 'note.md': 'base' })
    local.set('note.md', enc('mine'))
    cloud.beforeUpload = () => cloud.put('note.md', 'theirs')
    await mgr.fullSync()
    expect(cloud.text('note.md')).toBe('theirs')
    expect(dec(local.get('note.md'))).toBe('mine')

    await mgr.pull()
    expect(cloud.text('note.md')).toBe('mine')
    expect(copies.map(cloud.text)).toEqual(['theirs'])
  })
})

describe('what is asked of Dropbox', () => {
  const dropbox = new DropboxProvider({ clientId: 'c', vaultId: 'v', remoteRoot: '/Vault' })
  const answer = (status: number, body: unknown) =>
    vi.fn(
      async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }),
    )
  const mode = (fetch: ReturnType<typeof answer>) =>
    JSON.parse((fetch.mock.calls[0][1].headers as Record<string, string>)['Dropbox-API-Arg']).mode
  const file = { '.tag': 'file', path_display: '/Vault/n.md', content_hash: 'h', rev: 'r2' }
  afterEach(() => vi.unstubAllGlobals())

  it('names the version an upload replaces, or that the file is new', async () => {
    let fetch = answer(200, file)
    vi.stubGlobal('fetch', fetch)
    expect(await dropbox.upload('n.md', enc('x'), 'r1')).toMatchObject({ path: 'n.md', rev: 'r2' })
    expect(mode(fetch)).toEqual({ '.tag': 'update', update: 'r1' })

    fetch = answer(200, file)
    vi.stubGlobal('fetch', fetch)
    await dropbox.upload('n.md', enc('x'), null)
    expect(mode(fetch)).toBe('add')
  })

  it('tells a file in the way from other failures', async () => {
    vi.stubGlobal('fetch', answer(409, { error_summary: 'path/conflict/file/..' }))
    expect(await dropbox.upload('n.md', enc('x'), 'r1')).toBeNull()
    vi.stubGlobal('fetch', answer(409, { error_summary: 'path/conflict/folder/..' }))
    await expect(dropbox.upload('n.md', enc('x'), 'r1')).rejects.toThrow('upload failed (409)')
    // A file there has the name of this one's folder: no newer version to bring in.
    vi.stubGlobal('fetch', answer(409, { error_summary: 'path/conflict/file_ancestor/..' }))
    await expect(dropbox.upload('a/n.md', enc('x'), null)).rejects.toThrow('upload failed (409)')
  })

  it('looks a file up, and finds none', async () => {
    vi.stubGlobal('fetch', answer(200, file))
    expect(await dropbox.stat('n.md')).toMatchObject({ hash: 'h', rev: 'r2' })
    vi.stubGlobal('fetch', answer(409, { error_summary: 'path/not_found/..' }))
    expect(await dropbox.stat('n.md')).toBeNull()
  })
})
