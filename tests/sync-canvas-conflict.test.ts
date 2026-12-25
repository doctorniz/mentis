import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs/types'
import type { FileEntry } from '@/types/files'
import type { RemoteFileEntry, RemoteSyncProvider, SyncManifestEntry } from '@/lib/sync/types'
import { dropboxContentHash } from '@/lib/sync/providers/dropbox'
import { hashBytes } from '@/lib/sync/change-detector'
import { canvasRefs, drawingAssetOf, isDrawingPath } from '@/lib/sync/canvas-conflict'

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

const { SyncManager } = await import('@/lib/sync/sync-manager')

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

/** The conflict copy of Art/Drawing.canvas in `files`, and its layer files. */
function copyOf(files: Map<string, Uint8Array>) {
  const path = [...files.keys()].find((p) => /^Art\/Drawing \(conflict .*\)\.canvas$/.test(p))
  if (!path) return null
  const refs = canvasRefs(files.get(path)!)!
  const layer = (id: string) => files.get(`_mentis/_drawings/${refs.assetId}/${id}.png`)
  return { path, refs, json: JSON.parse(dec(files.get(path)!)), layer }
}

const strayCopies = (files: Map<string, Uint8Array>) =>
  [...files.keys()].filter((p) => p.startsWith('_mentis/_drawings/') && p.includes('(conflict'))

beforeEach(() => {
  manifest.clear()
  cursor = null
})

describe('canvas conflict helpers', () => {
  it('knows which files belong to a drawing', () => {
    expect(isDrawingPath('Art/Drawing.canvas')).toBe(true)
    expect(isDrawingPath(png('l1'))).toBe(true)
    expect(drawingAssetOf(png('l1'))).toBe(ASSET)
    expect(drawingAssetOf('_mentis/_drawings/x.png')).toBe(null)
    expect(isDrawingPath('Art/notes.md')).toBe(false)
  })

  it('reads the asset and layer ids of a v5 canvas, and nothing from older ones', () => {
    expect(canvasRefs(enc(canvasJson(0)))).toEqual({ assetId: ASSET, layerIds: ['l1', 'l2'] })
    expect(canvasRefs(enc(canvasJson(0, undefined, 4)))).toBe(null)
    expect(canvasRefs(enc('not json'))).toBe(null)
  })
})

describe('conflicting drawings', () => {
  it('both sides drew: the local drawing is kept whole as a copy, with its own pixels', async () => {
    const { local, remote } = await syncedDrawing()
    local.set('Art/Drawing.canvas', enc(canvasJson(10)))
    local.set(png('l1'), enc('l1 local'))
    remote.set('Art/Drawing.canvas', enc(canvasJson(20)))
    remote.set(png('l1'), enc('l1 remote'))
    const mgr = new SyncManager(fakeDropbox(remote), memoryFs(local), 'v')
    const heard = vi.fn()
    mgr.onConflict(heard)

    await mgr.fullSync()

    // The drawing itself is the remote version on both sides.
    expect(dec(local.get(png('l1'))!)).toBe('l1 remote')
    expect(JSON.parse(dec(local.get('Art/Drawing.canvas')!)).viewport.x).toBe(20)
    // The copy is the local version, pointing at its own pixels.
    const copy = copyOf(local)!
    expect(copy.refs.assetId).not.toBe(ASSET)
    expect(copy.json.viewport.x).toBe(10)
    expect(dec(copy.layer('l1')!)).toBe('l1 local')
    expect(dec(copy.layer('l2')!)).toBe('l2 synced')
    // Uploaded too, and no stray per-layer copies anywhere.
    expect(copyOf(remote)!.path).toBe(copy.path)
    expect(dec(copyOf(remote)!.layer('l1')!)).toBe('l1 local')
    expect(strayCopies(local)).toEqual([])
    expect(strayCopies(remote)).toEqual([])
    expect(heard).toHaveBeenCalledTimes(1)
    expect(heard).toHaveBeenCalledWith({
      path: 'Art/Drawing.canvas',
      winner: 'remote',
      copyPath: copy.path,
    })
  })

  it('only a layer conflicts: the drawing is still copied whole', async () => {
    const { local, remote } = await syncedDrawing()
    local.set(png('l2'), enc('l2 local'))
    remote.set(png('l2'), enc('l2 remote'))
    const mgr = new SyncManager(fakeDropbox(remote), memoryFs(local), 'v')

    await mgr.fullSync()

    expect(dec(local.get(png('l2'))!)).toBe('l2 remote')
    const copy = copyOf(local)!
    expect(dec(copy.layer('l1')!)).toBe('l1 synced')
    expect(dec(copy.layer('l2')!)).toBe('l2 local')
    expect(strayCopies(local)).toEqual([])
  })

  it('when this side wins, the copy is the remote drawing', async () => {
    // Synced "after" the remote edit, so the local edit is the later one.
    const { local, remote } = await syncedDrawing('2099-01-01T00:00:00.000Z')
    local.set(png('l1'), enc('l1 local'))
    remote.set(png('l1'), enc('l1 remote'))
    const mgr = new SyncManager(fakeDropbox(remote), memoryFs(local), 'v')

    await mgr.fullSync()

    expect(dec(local.get(png('l1'))!)).toBe('l1 local')
    expect(dec(remote.get(png('l1'))!)).toBe('l1 local')
    expect(dec(copyOf(local)!.layer('l1')!)).toBe('l1 remote')
  })

  it('the 30-second pull copies a conflicting drawing whole too', async () => {
    const { local, remote } = await syncedDrawing()
    cursor = 'cursor-1'
    local.set(png('l1'), enc('l1 local'))
    remote.set(png('l1'), enc('l1 remote'))
    const mgr = new SyncManager(fakeDropbox(remote, [png('l1')]), memoryFs(local), 'v')

    await mgr.pull()

    expect(dec(local.get(png('l1'))!)).toBe('l1 remote')
    expect(dec(copyOf(local)!.layer('l1')!)).toBe('l1 local')
    expect(strayCopies(local)).toEqual([])
  })

  it('open with unsaved strokes: the pulled drawing is kept whole as a copy', async () => {
    for (const run of ['pull', 'fullSync'] as const) {
      const { local, remote } = await syncedDrawing()
      cursor = 'cursor-1'
      const canvas = [...remote.keys()].find((p) => p.endsWith('.canvas'))!
      remote.set(canvas, enc(dec(remote.get(canvas)!) + '\n'))
      remote.set(png('l1'), enc('l1 remote'))
      const mgr = new SyncManager(fakeDropbox(remote, [canvas, png('l1')]), memoryFs(local), 'v')
      mgr.onCheckUnsaved((path) => path === canvas)
      const pulled = vi.fn()
      // Told only once every file of the drawing is here.
      mgr.onPulled((path) => pulled(path, dec(local.get(png('l1'))!)))

      await mgr[run]()

      expect(dec(copyOf(local)!.layer('l1')!), run).toBe('l1 remote')
      expect(pulled.mock.calls.sort(), run).toEqual(
        [
          [canvas, 'l1 remote'],
          [png('l1'), 'l1 remote'],
        ].sort(),
      )
    }
  })

  it('open with unsaved strokes: a change to one layer only is kept as a copy too', async () => {
    for (const run of ['pull', 'fullSync'] as const) {
      const { local, remote } = await syncedDrawing()
      cursor = 'cursor-1'
      remote.set(png('l1'), enc('l1 remote'))
      const mgr = new SyncManager(fakeDropbox(remote, [png('l1')]), memoryFs(local), 'v')
      mgr.onCheckUnsaved((path) => path === 'Art/Drawing.canvas')

      await mgr[run]()

      expect(dec(copyOf(local)!.layer('l1')!), run).toBe('l1 remote')
    }
  })

  it('open with saved and unsaved strokes: the copy is the remote drawing', async () => {
    for (const run of ['pull', 'fullSync'] as const) {
      const { local, remote } = await syncedDrawing()
      cursor = 'cursor-1'
      local.set(png('l1'), enc('l1 local'))
      remote.set(png('l1'), enc('l1 remote'))
      const mgr = new SyncManager(fakeDropbox(remote, [png('l1')]), memoryFs(local), 'v')
      mgr.onCheckUnsaved((path) => path === 'Art/Drawing.canvas')

      await mgr[run]()

      // The editor holds every local stroke and is about to write them all.
      expect(dec(copyOf(local)!.layer('l1')!), run).toBe('l1 remote')
    }
  })

  it('a new layer pulled into a drawing with unsaved strokes makes one copy', async () => {
    const { local, remote } = await syncedDrawing()
    cursor = 'cursor-1'
    const json = JSON.parse(canvasJson(0))
    json.layers.push({ id: 'l3' })
    remote.set('Art/Drawing.canvas', enc(JSON.stringify(json)))
    remote.set(png('l3'), enc('l3 remote'))
    const changes = ['Art/Drawing.canvas', png('l3')]
    const mgr = new SyncManager(fakeDropbox(remote, changes), memoryFs(local), 'v')
    mgr.onCheckUnsaved((path) => path === 'Art/Drawing.canvas')

    await mgr.pull()

    expect([...local.keys()].filter((p) => p.includes('(conflict'))).toHaveLength(1)
    expect(dec(copyOf(local)!.layer('l3')!)).toBe('l3 remote')
  })

  it('drawn on during the pull: what was pulled is kept as a copy', async () => {
    for (const how of ['unsaved', 'saved'] as const) {
      const { local, remote } = await syncedDrawing()
      cursor = 'cursor-1'
      remote.set(png('l1'), enc('l1 remote'))
      const provider = fakeDropbox(remote, [png('l1')])
      const fs = memoryFs(local)
      const write = fs.writeFile
      let drawn = false
      fs.writeFile = async (path, data) => {
        await write(path, data)
        if (path !== png('l1') || drawn) return
        drawn = true
        // The canvas saved its own layers, and sent them, right after.
        if (how === 'saved') {
          local.set(path, enc('l1 local'))
          remote.set(path, enc('l1 local'))
        }
      }
      const mgr = new SyncManager(provider, fs, 'v')
      mgr.onCheckUnsaved((path) => how === 'unsaved' && drawn && path === 'Art/Drawing.canvas')

      await mgr.pull()

      expect(dec(copyOf(local)!.layer('l1')!), how).toBe('l1 remote')
    }
  })

  it('a pull that fails part way still tells of the drawing files it wrote', async () => {
    const { local, remote } = await syncedDrawing()
    cursor = 'cursor-1'
    remote.set(png('l1'), enc('l1 remote'))
    remote.set(png('l2'), enc('l2 remote'))
    const provider = fakeDropbox(remote, [png('l1'), png('l2')])
    const download = provider.download.bind(provider)
    provider.download = async (path) => {
      if (path === png('l2')) throw new Error('offline')
      return download(path)
    }
    const mgr = new SyncManager(provider, memoryFs(local), 'v')
    const pulled = vi.fn()
    mgr.onPulled((path) => pulled(path))

    await expect(mgr.pull()).rejects.toThrow('offline')

    expect(pulled.mock.calls).toEqual([[png('l1')]])
    expect(copyOf(local)).toBe(null)
  })

  it('drawn on during a pull that then loses the connection: the copy is still whole', async () => {
    const { local, remote } = await syncedDrawing()
    cursor = 'cursor-1'
    remote.set(png('l1'), enc('l1 remote'))
    remote.set('note.md', enc('note'))
    const provider = fakeDropbox(remote, [png('l1'), 'note.md'])
    const download = provider.download.bind(provider)
    let offline = false
    provider.download = async (path) => {
      if (path === 'note.md') offline = true
      if (offline) throw new Error('offline')
      return download(path)
    }
    const mgr = new SyncManager(provider, memoryFs(local), 'v')
    mgr.onCheckUnsaved((path) => offline && path === 'Art/Drawing.canvas')

    await expect(mgr.pull()).rejects.toThrow('offline')

    const copy = copyOf(local)!
    expect(dec(copy.layer('l1')!)).toBe('l1 remote')
    expect(dec(copy.layer('l2')!)).toBe('l2 synced')
  })

  it('an older canvas with unsaved strokes keeps the pulled file as a copy', async () => {
    const { local, remote } = await syncedDrawing()
    cursor = 'cursor-1'
    remote.set('Art/Drawing.canvas', enc(canvasJson(20, undefined, 4)))
    const mgr = new SyncManager(fakeDropbox(remote, ['Art/Drawing.canvas']), memoryFs(local), 'v')
    mgr.onCheckUnsaved((path) => path === 'Art/Drawing.canvas')

    await mgr.pull()

    const copies = [...local.keys()].filter((p) => p.includes('(conflict'))
    expect(copies).toHaveLength(1)
    expect(JSON.parse(dec(local.get(copies[0])!)).viewport.x).toBe(20)
  })

  it('an older canvas without an asset id keeps the per-file copy', async () => {
    const { local, remote } = await syncedDrawing()
    const old = canvasJson(0, undefined, 4)
    for (const side of [local, remote]) side.set('Art/Drawing.canvas', enc(old))
    manifest.set('Art/Drawing.canvas', {
      path: 'Art/Drawing.canvas',
      localHash: await hashBytes(enc(old)),
      remoteHash: await dropboxContentHash(enc(old)),
      lastSyncedAt: '2026-10-01T00:00:00.000Z',
    })
    local.set('Art/Drawing.canvas', enc(canvasJson(10, undefined, 4)))
    remote.set('Art/Drawing.canvas', enc(canvasJson(20, undefined, 4)))
    const mgr = new SyncManager(fakeDropbox(remote), memoryFs(local), 'v')

    await mgr.fullSync()

    const copyPath = [...local.keys()].find((p) => p.includes('(conflict'))!
    expect(copyPath).toMatch(/^Art\/Drawing \(conflict .*\)\.canvas$/)
    expect(JSON.parse(dec(local.get(copyPath)!)).viewport.x).toBe(10)
  })
})

describe('a drawing deleted on one side and drawn on the other', () => {
  const CANVAS = 'Art/Drawing.canvas'
  const FILES = [CANVAS, png('l1'), png('l2')]
  const drawingIn = (files: Map<string, Uint8Array>) =>
    FILES.map((path) => (files.has(path) ? dec(files.get(path)!) : null))
  const trashed = (files: Map<string, Uint8Array>) =>
    [...files.keys()].filter((p) => p.startsWith('_mentis/trash/'))

  /** `gone` deleted on Dropbox, then one run of either kind. */
  async function runWithDeletedThere(
    run: 'pull' | 'fullSync',
    gone: string[],
    before: (local: Map<string, Uint8Array>, remote: Map<string, Uint8Array>) => void,
    unsaved: () => boolean = () => false,
    exclude: string[] = [],
  ) {
    manifest.clear()
    const { local, remote } = await syncedDrawing()
    cursor = 'cursor-1'
    for (const path of gone) remote.delete(path)
    before(local, remote)
    const added = [...remote.keys()].filter((p) => !manifest.has(p))
    const mgr = new SyncManager(
      fakeDropbox(remote, added, gone),
      memoryFs(local),
      'v',
      30_000,
      exclude,
    )
    mgr.onCheckUnsaved((path) => path === CANVAS && unsaved())
    await mgr[run]()
    return { local, remote }
  }

  it('drawn on here: the whole drawing stays, and goes back up', async () => {
    for (const run of ['pull', 'fullSync'] as const) {
      for (const gone of [[CANVAS], FILES]) {
        const { local, remote } = await runWithDeletedThere(run, gone, (local) =>
          local.set(png('l1'), enc('l1 local')),
        )
        const whole = [canvasJson(0), 'l1 local', 'l2 synced']
        expect(drawingIn(local), `${run} ${gone.length}`).toEqual(whole)
        expect(drawingIn(remote), `${run} ${gone.length}`).toEqual(whole)
      }
    }
  })

  it('moved or resized here, no layer drawn on: its layers stay with it', async () => {
    for (const run of ['pull', 'fullSync'] as const) {
      const { local, remote } = await runWithDeletedThere(run, FILES, (local) =>
        local.set(CANVAS, enc(canvasJson(10))),
      )
      const whole = [canvasJson(10), 'l1 synced', 'l2 synced']
      expect(drawingIn(local), run).toEqual(whole)
      expect(drawingIn(remote), run).toEqual(whole)
    }
  })

  it('open with unsaved strokes: the whole drawing stays', async () => {
    for (const run of ['pull', 'fullSync'] as const) {
      const { local } = await runWithDeletedThere(
        run,
        FILES,
        () => {},
        () => true,
      )
      expect(drawingIn(local), run).toEqual([canvasJson(0), 'l1 synced', 'l2 synced'])
    }
  })

  it('not touched here: the whole drawing goes to the trash', async () => {
    for (const run of ['pull', 'fullSync'] as const) {
      const { local, remote } = await runWithDeletedThere(run, FILES, () => {})
      expect(drawingIn(local), run).toEqual([null, null, null])
      expect(trashed(local), run).toHaveLength(3)
      expect(drawingIn(remote), run).toEqual([null, null, null])
    }
  })

  it('renamed there and drawn on here: it takes the new name, once, with its strokes', async () => {
    for (const run of ['pull', 'fullSync'] as const) {
      const { local } = await runWithDeletedThere(run, [CANVAS], (local, remote) => {
        local.set(png('l1'), enc('l1 local'))
        remote.set('Art/Renamed.canvas', enc(canvasJson(0)))
      })
      expect(drawingIn(local), run).toEqual([null, 'l1 local', 'l2 synced'])
      expect(local.has('Art/Renamed.canvas'), run).toBe(true)
    }
  })

  it('a layer file deleted there that a drawing here still shows goes back up', async () => {
    for (const run of ['pull', 'fullSync'] as const) {
      const { local, remote } = await runWithDeletedThere(run, [png('l2')], () => {})
      expect(dec(local.get(png('l2'))!), run).toBe('l2 synced')
      expect(dec(remote.get(png('l2'))!), run).toBe('l2 synced')
    }
  })

  it('layers of a drawing in a folder kept out of sync stay', async () => {
    for (const run of ['pull', 'fullSync'] as const) {
      const { local, remote } = await runWithDeletedThere(
        run,
        [png('l1'), png('l2')],
        (_, there) => {
          there.delete(CANVAS)
          manifest.delete(CANVAS)
        },
        () => false,
        ['Art'],
      )
      expect(drawingIn(local), run).toEqual([canvasJson(0), 'l1 synced', 'l2 synced'])
      expect(remote.has(CANVAS), run).toBe(false)
    }
  })

  it('no layer goes while a drawing here is damaged, unless it goes too', async () => {
    const cut = enc('{"version":5,"assetId":"')
    for (const run of ['pull', 'fullSync'] as const) {
      const layers = [png('l1'), png('l2')]
      const kept = await runWithDeletedThere(run, layers, (local) => local.set(CANVAS, cut))
      expect(
        layers.map((p) => kept.local.has(p)),
        run,
      ).toEqual([true, true])

      const row = { path: CANVAS, localHash: await hashBytes(cut), remoteHash: 'x' }
      const all = await runWithDeletedThere(run, FILES, (local) => {
        local.set(CANVAS, cut)
        manifest.set(CANVAS, { ...row, lastSyncedAt: '2026-10-01T00:00:00.000Z' })
      })
      expect(drawingIn(all.local), run).toEqual([null, null, null])
    }
  })

  it('a layer file no drawing shows any more goes to the trash', async () => {
    const { local, remote } = await runWithDeletedThere('fullSync', [png('l2')], (...sides) => {
      const json = JSON.parse(canvasJson(0))
      json.layers.pop()
      for (const side of sides) side.set(CANVAS, enc(JSON.stringify(json)))
    })
    expect(local.has(png('l2'))).toBe(false)
    expect(remote.has(png('l2'))).toBe(false)
  })

  it('deleted here, drawn on there: the whole drawing comes back', async () => {
    for (const run of ['pull', 'fullSync'] as const) {
      for (const gone of [[CANVAS], FILES]) {
        manifest.clear()
        const { local, remote } = await syncedDrawing()
        cursor = 'cursor-1'
        for (const path of gone) local.delete(path)
        remote.set(png('l1'), enc('l1 remote'))
        const mgr = new SyncManager(fakeDropbox(remote, [png('l1')]), memoryFs(local), 'v')

        await mgr[run]()

        const whole = [canvasJson(0), 'l1 remote', 'l2 synced']
        expect(drawingIn(local), `${run} ${gone.length}`).toEqual(whole)
        expect(drawingIn(remote), `${run} ${gone.length}`).toEqual(whole)
      }
    }
  })

  it('deleted here and not touched there: it goes from Dropbox whole', async () => {
    const { local, remote } = await syncedDrawing()
    for (const path of FILES) local.delete(path)
    await new SyncManager(fakeDropbox(remote), memoryFs(local), 'v').fullSync()
    expect(drawingIn(remote)).toEqual([null, null, null])
    expect(drawingIn(local)).toEqual([null, null, null])
  })

  it('renamed here and drawn on there: it keeps the new name, with those strokes', async () => {
    const { local, remote } = await syncedDrawing()
    local.set('Art/Renamed.canvas', local.get(CANVAS)!)
    local.delete(CANVAS)
    remote.set(png('l1'), enc('l1 remote'))
    await new SyncManager(fakeDropbox(remote), memoryFs(local), 'v').fullSync()
    for (const side of [local, remote]) {
      expect(drawingIn(side)).toEqual([null, 'l1 remote', 'l2 synced'])
      expect(side.has('Art/Renamed.canvas')).toBe(true)
    }
  })
})
