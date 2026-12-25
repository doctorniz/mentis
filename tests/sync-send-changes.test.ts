import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs/types'
import type { FileEntry } from '@/types/files'
import type { RemoteFileEntry, RemoteSyncProvider, SyncManifestEntry } from '@/lib/sync/types'
import { dropboxContentHash } from '@/lib/sync/providers/dropbox'
import { hashBytes } from '@/lib/sync/change-detector'
import { trackPathChanges } from '@/lib/fs/track'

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
    async clear() {}
  },
}))
vi.mock('@/lib/search/index', () => ({
  validFileHashes: async () => null,
  putFileHashes: async () => {},
}))

const { SyncManager, SEND_PAUSE_MS } = await import('@/lib/sync/sync-manager')

const enc = (s: string) => new TextEncoder().encode(s)
const dec = (b: Uint8Array) => new TextDecoder().decode(b)

function memoryFs(files: Map<string, Uint8Array>): FileSystemAdapter {
  const saved = new Date()
  return {
    type: 'opfs',
    init: async () => {},
    readFile: async (p) => {
      const f = files.get(p)
      if (!f) throw new Error(`missing ${p}`)
      return f
    },
    readTextFile: async (p) => dec(files.get(p)!),
    writeFile: async (p, d) => void files.set(p, d),
    writeTextFile: async (p, t) => void files.set(p, enc(t)),
    exists: async (p) => files.has(p) || [...files.keys()].some((k) => k.startsWith(p + '/')),
    stat: async () => ({ size: 0, createdAt: saved, modifiedAt: saved }),
    mkdir: async () => {},
    readdir: async (dir) => {
      const prefix = dir ? dir + '/' : ''
      const seen = new Map<string, FileEntry>()
      for (const [path, data] of files) {
        if (!path.startsWith(prefix)) continue
        const name = path.slice(prefix.length).split('/')[0]
        const isDirectory = path.slice(prefix.length).includes('/')
        seen.set(name, {
          name,
          path: prefix + name,
          type: 'other',
          isDirectory,
          size: isDirectory ? undefined : data.length,
        })
      }
      return [...seen.values()]
    },
    rename: async () => {},
    copy: async () => {},
    remove: async (p) => void files.delete(p),
    removeDir: async (p) => {
      for (const k of [...files.keys()]) if (k.startsWith(p + '/')) files.delete(k)
    },
  }
}

/** Dropbox in memory. Every remote file reads as modified now. */
function fakeDropbox(
  remote: Map<string, Uint8Array>,
  changes?: string[],
  deleted: string[] = [],
): RemoteSyncProvider {
  const entry = async (path: string): Promise<RemoteFileEntry> => ({
    path,
    hash: await dropboxContentHash(remote.get(path)!),
    rev: await dropboxContentHash(remote.get(path)!),
    modifiedAt: new Date().toISOString(),
    isDirectory: false,
    size: remote.get(path)!.length,
  })
  return {
    type: 'dropbox',
    listFiles: async () => ({
      entries: await Promise.all([...remote.keys()].map(entry)),
      cursor: 'cursor-1',
      hasMore: false,
    }),
    listChanges: async () => ({
      entries: await Promise.all((changes ?? []).map(entry)),
      deleted,
      cursor: 'cursor-2',
      hasMore: false,
    }),
    download: async (p: string) => {
      const f = remote.get(p)
      if (!f) throw new Error(`not found ${p}`)
      return f
    },
    stat: async (p: string) => (remote.has(p) ? entry(p) : null),
    upload: async (p: string, d: Uint8Array, rev: string | null) => {
      const now = remote.has(p) ? await entry(p) : null
      if (now && now.rev !== rev && now.hash !== (await dropboxContentHash(d))) return null
      remote.set(p, d)
      return entry(p)
    },
    mkdir: async () => {},
    remove: async (p: string) => void remote.delete(p),
    move: async (from: string, to: string) => {
      remote.set(to, remote.get(from)!)
      remote.delete(from)
    },
    listFolders: async () => [],
    contentHash: dropboxContentHash,
  } as unknown as RemoteSyncProvider
}

const ASSET = 'asset-1'
const png = (layer: string) => `_mentis/_drawings/${ASSET}/${layer}.png`

function canvasJson(viewportX: number, assetId: string | undefined = ASSET, version = 5): string {
  return JSON.stringify({
    version,
    width: 800,
    height: 600,
    viewport: { x: viewportX, y: 0, zoom: 1 },
    layers: [{ id: 'l1' }, { id: 'l2' }],
    activeLayerId: 'l1',
    ...(assetId ? { assetId } : {}),
  })
}

/** A drawing as last synced: the same files on both sides, in the manifest. */
async function syncedDrawing(lastSyncedAt = '2026-10-01T00:00:00.000Z') {
  const files: Record<string, string> = {
    'Art/Drawing.canvas': canvasJson(0),
    [png('l1')]: 'l1 synced',
    [png('l2')]: 'l2 synced',
  }
  for (const [path, text] of Object.entries(files)) {
    manifest.set(path, {
      path,
      localHash: await hashBytes(enc(text)),
      remoteHash: await dropboxContentHash(enc(text)),
      lastSyncedAt,
    })
  }
  const asMap = () => new Map(Object.entries(files).map(([p, t]) => [p, enc(t)]))
  return { local: asMap(), remote: asMap() }
}

const CANVAS = 'Art/Drawing.canvas'

/** A synced drawing with a manager, and what it sends in order. */
async function setUp(changes: string[] = []) {
  const { local, remote } = await syncedDrawing()
  cursor = 'cursor-1'
  const provider = fakeDropbox(remote, changes)
  const sent: string[] = []
  const upload = provider.upload.bind(provider)
  provider.upload = async (path, data, rev) => {
    sent.push(path)
    return upload(path, data, rev)
  }
  const mgr = new SyncManager(provider, memoryFs(local), 'v', 30_000)
  /** Save the drawing with new pixels in l1, as the editor does. */
  const draw = async (pixels: string, x = 1) => {
    local.set(png('l1'), enc(pixels))
    local.set(CANVAS, enc(canvasJson(x)))
    mgr.changedHere({ here: CANVAS })
  }
  return { local, remote, provider, sent, mgr, draw }
}

const copies = (files: Map<string, Uint8Array>) =>
  [...files.keys()].filter((p) => p.includes('(conflict'))

beforeEach(() => {
  manifest.clear()
  cursor = null
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
})
afterEach(() => vi.useRealTimers())

describe('sending a drawing when it is saved', () => {
  it('waits for the saves to pause, then sends what changed, the .canvas last', async () => {
    const { remote, sent, draw } = await setUp()
    await draw('one')
    await vi.advanceTimersByTimeAsync(SEND_PAUSE_MS - 1)
    await draw('two')
    await vi.advanceTimersByTimeAsync(SEND_PAUSE_MS - 1)
    expect(sent).toEqual([])

    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(sent).toEqual([png('l1'), CANVAS]))
    await vi.waitFor(() => expect(dec(remote.get(CANVAS)!)).toBe(canvasJson(1)))
    expect(dec(remote.get(png('l1'))!)).toBe('two')
  })

  it('sends nothing for a save that changed nothing', async () => {
    const { mgr, sent, provider } = await setUp()
    const listChanges = vi.spyOn(provider, 'listChanges')
    mgr.changedHere({ here: CANVAS })
    await mgr.sendChanges()
    expect(sent).toEqual([])
    expect(listChanges).not.toHaveBeenCalled()
  })

  it('sends a new drawing with all its layers', async () => {
    const { mgr, local, remote } = await setUp()
    const json = canvasJson(0, 'asset-2')
    local.set('New.canvas', enc(json))
    local.set('_mentis/_drawings/asset-2/l1.png', enc('new l1'))
    mgr.changedHere({ here: 'New.canvas' })
    await mgr.sendChanges()
    expect(dec(remote.get('New.canvas')!)).toBe(json)
    expect(dec(remote.get('_mentis/_drawings/asset-2/l1.png')!)).toBe('new l1')
  })

  it('sends a layer added while it was sending before it is done', async () => {
    const { mgr, local, remote, provider, draw } = await setUp()
    const upload = provider.upload.bind(provider)
    provider.upload = async (path, data, rev) => {
      if (path === png('l1') && !local.has(png('l3'))) {
        local.set(png('l3'), enc('l3 new'))
        local.set(CANVAS, enc(canvasJson(1).replace('{"id":"l2"}', '{"id":"l2"},{"id":"l3"}')))
      }
      return upload(path, data, rev)
    }
    await draw('one')
    await mgr.sendChanges()
    expect(dec(remote.get(png('l3'))!)).toBe('l3 new')
    expect(remote.get(CANVAS)).toEqual(local.get(CANVAS))
  })

  it('drawn on both sides: both versions stay whole, and nothing is half sent', async () => {
    const { mgr, local, remote, draw } = await setUp([png('l2')])
    remote.set(png('l2'), enc('l2 theirs'))
    local.set(png('l2'), enc('l2 mine'))
    await draw('l1 mine')
    await mgr.sendChanges()

    const all = [...local.values()].map(dec)
    expect(all).toContain('l2 theirs')
    expect(all).toContain('l2 mine')
    expect(copies(local)).toHaveLength(1)
    // The same on both sides afterwards.
    expect(new Set([...remote].map(([p, d]) => `${p}=${dec(d)}`))).toEqual(
      new Set([...local].map(([p, d]) => `${p}=${dec(d)}`)),
    )
  })

  it('changed on Dropbox while it was being sent: nothing is replaced unseen', async () => {
    const { mgr, local, remote, provider, draw } = await setUp()
    const upload = provider.upload.bind(provider)
    let raced = false
    provider.upload = async (path, data, rev) => {
      if (!raced) {
        raced = true
        remote.set(png('l1'), enc('l1 theirs'))
      }
      return upload(path, data, rev)
    }
    await draw('l1 mine')
    await mgr.sendChanges()
    const all = [...local.values()].map(dec)
    expect(all).toContain('l1 theirs')
    expect(all).toContain('l1 mine')
    expect(copies(local)).toHaveLength(1)
    expect(remote.get(png('l1'))).toEqual(local.get(png('l1')))
    expect(remote.get(CANVAS)).toEqual(local.get(CANVAS))
  })

  it('tries again at the next check when it could not be sent', async () => {
    const { mgr, remote, provider, draw } = await setUp()
    const upload = provider.upload
    provider.upload = async () => {
      throw new Error('offline')
    }
    mgr.startPolling()
    await draw('one')
    await expect(mgr.sendChanges()).rejects.toThrow('offline')
    expect(mgr.status).toBe('error')

    provider.upload = upload
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.waitFor(() => expect(dec(remote.get(png('l1'))!)).toBe('one'))
    await vi.waitFor(() => expect(mgr.status).toBe('idle'))
    mgr.stop()
  })

  it('a full sync asked for meanwhile still runs, after it', async () => {
    const { mgr, local, remote, provider, draw } = await setUp()
    local.set('Note.md', enc('hello'))
    const listFiles = vi.spyOn(provider, 'listFiles')
    await draw('one')
    const sending = mgr.sendChanges()
    await Promise.all([sending, mgr.fullSync()])
    expect(listFiles).toHaveBeenCalledTimes(1)
    expect(dec(remote.get('Note.md')!)).toBe('hello')
    expect(copies(local)).toEqual([])
  })

  it('leaves a drawing in a folder kept out of sync, and one since renamed, alone', async () => {
    const { local, remote, provider, sent } = await setUp()
    const mgr = new SyncManager(provider, memoryFs(local), 'v', 30_000, ['Private'])
    local.set('Private/D.canvas', enc(canvasJson(3)))
    mgr.changedHere({ here: 'Private/D.canvas' })
    mgr.changedHere({ here: 'Art/Gone.canvas' })
    await mgr.sendChanges()
    expect(sent).toEqual([])
    expect(remote.has('Private/D.canvas')).toBe(false)
  })

  it('drawn on all through a send: no .canvas goes before a layer it shows', async () => {
    const { mgr, local, remote, provider, draw } = await setUp()
    const upload = provider.upload.bind(provider)
    let added = 0
    provider.upload = async (path, data, rev) => {
      if (added < 8) {
        const ids = ['l1', 'l2', ...Array.from({ length: ++added }, (_, i) => `x${i}`)]
        local.set(png(`x${added - 1}`), enc(`pixels ${added}`))
        const json = { ...JSON.parse(canvasJson(1)), layers: ids.map((id) => ({ id })) }
        local.set(CANVAS, enc(JSON.stringify(json)))
      }
      const result = await upload(path, data, rev)
      const { layers } = JSON.parse(dec(remote.get(CANVAS)!)) as { layers: { id: string }[] }
      for (const { id } of layers) expect(remote.has(png(id))).toBe(true)
      return result
    }
    await draw('one')
    await mgr.sendChanges()
    // Not finished, so it goes on from there.
    await mgr.sendChanges()
    await mgr.sendChanges()
    expect(remote.get(CANVAS)).toEqual(local.get(CANVAS))
    expect(remote.has(png('x7'))).toBe(true)
  })

  it('stopped during a send: nothing more is sent, and it does not check again', async () => {
    const { mgr, sent, provider, draw } = await setUp()
    const upload = provider.upload.bind(provider)
    provider.upload = async (path, data, rev) => {
      mgr.stop()
      return upload(path, data, rev)
    }
    await draw('one')
    await mgr.sendChanges()
    expect(sent).toEqual([png('l1')])

    const listChanges = vi.spyOn(provider, 'listChanges')
    mgr.startPolling()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(listChanges).not.toHaveBeenCalled()
  })

  it('sends nothing once stopped', async () => {
    const { mgr, sent, draw } = await setUp()
    await draw('one')
    mgr.stop()
    await vi.advanceTimersByTimeAsync(SEND_PAUSE_MS * 2)
    await mgr.sendChanges()
    expect(sent).toEqual([])
  })
})

describe('sending any other change made in the app', () => {
  /** A synced vault, changed only through the app: every change is heard by sync. */
  async function vault(names: string[]) {
    const local = new Map(names.map((name) => [name, enc(`${name} text`)]))
    const remote = new Map(local)
    for (const [path, data] of local) {
      const hash = await dropboxContentHash(data)
      manifest.set(path, {
        path,
        localHash: await hashBytes(data),
        remoteHash: hash,
        remoteRev: hash,
        lastSyncedAt: '2026-10-01T00:00:00.000Z',
      })
    }
    cursor = 'cursor-1'
    const provider = fakeDropbox(remote)
    const inner = memoryFs(local)
    inner.rename = async (from, to) => {
      for (const [path, data] of [...local]) {
        if (path !== from && !path.startsWith(`${from}/`)) continue
        local.delete(path)
        local.set(to + path.slice(from.length), data)
      }
    }
    const fs = trackPathChanges(inner, {})
    const mgr = new SyncManager(provider, fs.quiet, 'v', 30_000)
    fs.onChange((change) => mgr.changedHere(change))
    const upload = vi.spyOn(provider, 'upload')
    const listFiles = vi.spyOn(provider, 'listFiles')
    const confirm = vi.fn(async () => false)
    mgr.onConfirmDeletes(confirm)
    /** The files on Dropbox, without its trash. */
    const there = () => [...remote.keys()].filter((p) => !p.startsWith('_mentis/trash/')).sort()
    return { local, remote, provider, fs, mgr, upload, listFiles, confirm, there }
  }

  it('sends a file once its saves pause', async () => {
    const { fs, upload, remote, listFiles } = await vault(['Board.kanban'])
    await fs.writeTextFile('Board.kanban', 'one')
    await vi.advanceTimersByTimeAsync(SEND_PAUSE_MS - 1)
    await fs.writeTextFile('Board.kanban', 'two')
    await vi.advanceTimersByTimeAsync(SEND_PAUSE_MS - 1)
    expect(upload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(dec(remote.get('Board.kanban')!)).toBe('two'))
    expect(upload).toHaveBeenCalledTimes(1)
    expect(listFiles).not.toHaveBeenCalled()
  })

  it('one file being saved all the time does not hold up another', async () => {
    const { fs, remote } = await vault(['a.list', 'b.list'])
    await fs.writeTextFile('a.list', 'done')
    for (let i = 0; i < 4; i++) {
      await fs.writeTextFile('b.list', `typing ${i}`)
      await vi.advanceTimersByTimeAsync(SEND_PAUSE_MS / 2)
    }
    await vi.waitFor(() => expect(dec(remote.get('a.list')!)).toBe('done'))
    expect(dec(remote.get('b.list')!)).toBe('b.list text')
  })

  it('does not send back what sync itself wrote, or a save that changed nothing', async () => {
    const { fs, mgr, upload } = await vault(['a.md'])
    await fs.quiet.writeTextFile('b.md', 'from Dropbox')
    await fs.writeTextFile('a.md', 'a.md text')
    await mgr.sendChanges()
    expect(upload).not.toHaveBeenCalled()
  })

  it('a renamed file goes by its new name on Dropbox', async () => {
    const { fs, mgr, there } = await vault(['Old.mindmap', 'Other.md'])
    await fs.rename('Old.mindmap', 'New.mindmap')
    await mgr.sendChanges()
    expect(there()).toEqual(['New.mindmap', 'Other.md'])
  })

  it('a deleted file goes to the trash on Dropbox', async () => {
    const { fs, mgr, there, remote } = await vault(['a.md', 'b.md'])
    await fs.remove('a.md')
    await mgr.sendChanges()
    expect(there()).toEqual(['b.md'])
    expect([...remote.keys()].some((p) => p.startsWith('_mentis/trash/'))).toBe(true)
  })

  const many = Array.from({ length: 8 }, (_, i) => `Work/${i}.md`)

  it('moving or deleting a folder in the app does not ask again', async () => {
    const { fs, mgr, there, confirm } = await vault([...many, 'a.md'])
    await fs.rename('Work', 'Jobs')
    await mgr.sendChanges()
    expect(there()).toEqual([...many.map((p) => p.replace('Work', 'Jobs')), 'a.md'].sort())
    await fs.removeDir('Jobs')
    await mgr.sendChanges()
    expect(there()).toEqual(['a.md'])
    expect(confirm).not.toHaveBeenCalled()
  })

  it('still asks about files that vanished some other way, and keeps only those', async () => {
    const { fs, mgr, local, there, confirm } = await vault([...many, 'a.md', 'b.md'])
    for (const path of many) local.delete(path)
    await fs.remove('a.md')
    await mgr.sendChanges()
    expect(confirm).toHaveBeenCalledWith({ deletes: 8, tracked: 10 })
    expect(there()).toEqual([...many, 'b.md'].sort())
    expect([...local.keys()].sort()).toEqual([...many, 'b.md'].sort())
  })

  it('a file saved by way of a temporary one is sent without looking at everything', async () => {
    const { fs, mgr, there, listFiles } = await vault(['Doc.pdf'])
    await fs.writeTextFile('Doc.pdf.tmp', 'new')
    await fs.rename('Doc.pdf.tmp', 'Doc.pdf')
    await mgr.sendChanges()
    expect(there()).toEqual(['Doc.pdf'])
    expect(listFiles).not.toHaveBeenCalled()
  })

  it('a folder renamed only in case, where case does not count, is not sent again', async () => {
    const { fs, mgr, local, upload, confirm } = await vault(['Work/a.md'])
    const find = (path: string) =>
      [...local.keys()].find((p) => p.toLowerCase() === path.toLowerCase())
    const quiet = fs.quiet
    quiet.exists = async (path) =>
      [...local.keys()].some((p) => `${p}/`.toLowerCase().startsWith(`${path}/`.toLowerCase()))
    quiet.readFile = async (path) => {
      const found = find(path)
      if (!found) throw new Error(`missing ${path}`)
      return local.get(found)!
    }
    await fs.rename('Work', 'work~')
    await fs.rename('work~', 'work')
    await mgr.sendChanges()
    expect(upload).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
    expect([...manifest.keys()]).toEqual(['work/a.md'])
  })

  it('offline: a save and a delete are both sent at a later check', async () => {
    const { fs, mgr, provider, remote, there } = await vault(['a.md', 'b.md'])
    const { upload, listFiles } = provider
    const offline = async () => {
      throw new Error('offline')
    }
    Object.assign(provider, { upload: offline, listFiles: offline })
    mgr.startPolling()
    await fs.writeTextFile('a.md', 'edited')
    await fs.remove('b.md')
    await expect(mgr.sendChanges()).rejects.toThrow('offline')

    Object.assign(provider, { upload, listFiles })
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.waitFor(() => expect(there()).toEqual(['a.md']))
    expect(dec(remote.get('a.md')!)).toBe('edited')
    mgr.stop()
  })

  it('edited on another device meanwhile: both versions stay', async () => {
    const { fs, mgr, local, remote } = await vault(['a.list'])
    remote.set('a.list', enc('theirs'))
    await fs.writeTextFile('a.list', 'mine')
    await mgr.sendChanges()
    expect(dec(local.get('a.list')!)).toBe('mine')
    expect(dec(remote.get('a.list')!)).toBe('mine')
    expect(copies(local)).toHaveLength(1)
    expect(dec(local.get(copies(local)[0])!)).toBe('theirs')
  })
})
