import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import sqlite3InitModule, { type Database } from '@sqlite.org/sqlite-wasm'
import { IndexStore } from '@/core/index/store'
import type { TreeRow } from '@/core/index/protocol'
import type { FileSystemAdapter } from '@/lib/fs/types'
import type { FileEntry } from '@/types/files'

const row = (path: string, isDirectory = false): TreeRow => ({
  name: path.split('/').pop()!,
  path,
  isDirectory,
  size: 1,
  mtime: 2,
})

describe('IndexStore tree', () => {
  let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>
  let db: Database
  let store: IndexStore

  beforeAll(async () => {
    sqlite3 = await sqlite3InitModule()
  })
  beforeEach(() => {
    db = new sqlite3.oo1.DB(':memory:')
    store = new IndexStore(db)
  })

  it('knows nothing about a folder it has not listed', () => {
    expect(store.children('')).toBeNull()
    expect(store.children('a')).toBeNull()
  })

  it("returns a folder's entries, and tells an empty folder from an unknown one", () => {
    store.setChildren([
      { dir: '', entries: [row('a', true), row('x.md')] },
      { dir: 'a', entries: [] },
    ])
    expect(
      store
        .children('')
        ?.map((e) => e.path)
        .sort(),
    ).toEqual(['a', 'x.md'])
    expect(store.children('')?.find((e) => e.path === 'a')?.isDirectory).toBe(true)
    expect(store.children('a')).toEqual([])
    expect(store.children('b')).toBeNull()
  })

  it("replaces a folder's entries on a new listing", () => {
    store.setChildren([{ dir: '', entries: [row('x.md'), row('y.md')] }])
    store.setChildren([{ dir: '', entries: [row('y.md'), row('z.md')] }])
    expect(
      store
        .children('')
        ?.map((e) => e.path)
        .sort(),
    ).toEqual(['y.md', 'z.md'])
  })

  it('forgets a vanished folder with everything beneath it', () => {
    store.setChildren([
      { dir: '', entries: [row('a', true), row('ab', true)] },
      { dir: 'a', entries: [row('a/b', true), row('a/n.md')] },
      { dir: 'a/b', entries: [row('a/b/deep.md')] },
      { dir: 'ab', entries: [row('ab/keep.md')] },
    ])
    store.setChildren([{ dir: '', entries: [row('ab', true)] }])
    expect(store.children('a')).toBeNull()
    expect(store.children('a/b')).toBeNull()
    expect(store.children('ab')?.map((e) => e.path)).toEqual(['ab/keep.md'])
  })

  it('keeps the tree across reopening, and drops it with the index version', () => {
    store.setChildren([{ dir: '', entries: [row('x.md')] }])
    expect(new IndexStore(db).children('')?.map((e) => e.path)).toEqual(['x.md'])
    db.exec('PRAGMA user_version = 0')
    expect(new IndexStore(db).children('')).toBeNull()
  })
})

const index = vi.hoisted(() => ({
  open: true,
  cached: null as TreeRow[] | null,
  cacheDelay: 0,
  openDelay: 0,
  put: vi.fn(async () => {}),
}))

vi.mock('@/lib/search/index', () => ({
  getTreeChildren: vi.fn(async () => {
    if (!index.open) return null
    if (index.cacheDelay) await new Promise((r) => setTimeout(r, index.cacheDelay))
    return index.cached
  }),
  putTreeListings: index.put,
  whenSearchIndexOpen: async () => {
    if (index.openDelay) await new Promise((r) => setTimeout(r, index.openDelay))
  },
}))

const { listFolder } = await import('@/lib/notes/tree-listing')
const { notebookFolders } = await import('@/lib/notes/attachment-folders')

function diskWith(entries: Array<[string, boolean]>, delay = 0): FileSystemAdapter {
  return {
    readdir: async () => {
      if (delay) await new Promise((r) => setTimeout(r, delay))
      return entries.map(
        ([path, isDirectory]): FileEntry => ({
          name: path.split('/').pop()!,
          path,
          isDirectory,
          type: 'other',
        }),
      )
    },
  } as unknown as FileSystemAdapter
}

describe('listFolder', () => {
  beforeEach(() => {
    index.open = true
    index.cached = null
    index.cacheDelay = 0
    index.openDelay = 0
    index.put.mockClear()
  })

  const names = (calls: FileEntry[][]) => calls.map((c) => c.map((e) => e.name))

  it('shows the index first, then the disk only if it differs', async () => {
    index.cached = [row('old.md'), row('keep.md')]
    const reports: FileEntry[][] = []
    await listFolder(
      diskWith(
        [
          ['keep.md', false],
          ['new.md', false],
        ],
        20,
      ),
      '',
      (e) => reports.push(e),
    )
    expect(names(reports)).toEqual([
      ['keep.md', 'old.md'],
      ['keep.md', 'new.md'],
    ])
    expect(index.put).toHaveBeenCalledTimes(1)
  })

  it('reports once and writes nothing when the disk matches the index', async () => {
    index.cached = [row('a', true), row('b.md')]
    const reports: FileEntry[][] = []
    await listFolder(
      diskWith(
        [
          ['a', true],
          ['b.md', false],
        ],
        20,
      ),
      '',
      (e) => reports.push(e),
    )
    expect(reports).toHaveLength(1)
    expect(index.put).not.toHaveBeenCalled()
  })

  it('falls back to the disk, and records it, when the folder is unknown', async () => {
    const reports: FileEntry[][] = []
    await listFolder(diskWith([['a.md', false]]), '', (e) => reports.push(e))
    expect(names(reports)).toEqual([['a.md']])
    expect(index.put).toHaveBeenCalledTimes(1)
  })

  it('does not wait for a slow index, and ignores its late answer', async () => {
    index.cached = [row('stale.md')]
    index.cacheDelay = 50
    const reports: FileEntry[][] = []
    await listFolder(diskWith([['fresh.md', false]]), '', (e) => reports.push(e))
    await new Promise((r) => setTimeout(r, 80))
    expect(names(reports)).toEqual([['fresh.md']])
  })

  it('shows the index once it has opened, while the disk is still being read', async () => {
    index.cached = [row('saved.md')]
    index.openDelay = 20
    const reports: FileEntry[][] = []
    await listFolder(diskWith([['saved.md', false]], 100), '', (e) => reports.push(e))
    expect(names(reports)).toEqual([['saved.md']])
    expect(reports).toHaveLength(1)
  })

  it('does not hold the listing for an index that never opens', async () => {
    index.openDelay = 60_000
    const reports: FileEntry[][] = []
    await listFolder(diskWith([['a.md', false]]), '', (e) => reports.push(e))
    expect(names(reports)).toEqual([['a.md']])
  })

  it('skips the index when the tree already shows the folder', async () => {
    index.cached = [row('stale.md')]
    const reports: FileEntry[][] = []
    await listFolder(
      diskWith([['fresh.md', false]]),
      '',
      (e) => reports.push(e),
      () => false,
      false,
    )
    expect(names(reports)).toEqual([['fresh.md']])
  })

  it('reports nothing once cancelled', async () => {
    const reports: FileEntry[][] = []
    await listFolder(
      diskWith([['a.md', false]]),
      '',
      (e) => reports.push(e),
      () => true,
    )
    expect(reports).toEqual([])
    expect(index.put).not.toHaveBeenCalled()
  })

  it('lists only entries the tree shows', async () => {
    const reports: FileEntry[][] = []
    await listFolder(
      diskWith([
        ['_mentis', true],
        ['_assets', true],
        ['n.md', false],
        ['x.unknownext', false],
      ]),
      '',
      (e) => reports.push(e),
    )
    expect(names(reports)).toEqual([['n.md']])
  })

  /** A disk with these files; a folder exists through what is in it. */
  function disk(...files: string[]) {
    const readdir = async (dir: string) => {
      const prefix = dir ? `${dir}/` : ''
      const inside = files.filter((f) => f.startsWith(prefix))
      return [...new Set(inside.map((f) => f.slice(prefix.length).split('/')[0]!))].map((name) =>
        row(prefix + name, !files.includes(prefix + name)),
      )
    }
    return { readdir } as unknown as FileSystemAdapter
  }
  const listed = async (fs: FileSystemAdapter, dir: string) => {
    const reports: FileEntry[][] = []
    await listFolder(fs, dir, (e) => reports.push(e))
    return names(reports)
  }

  it('leaves out an Attachments folder of media, however deep, below the root', async () => {
    const fs = disk(
      'Work/n.md',
      'Work/Attachments/a.png',
      'Work/Attachments/b.mp3',
      'Work/Attachments/Old/c.mp4',
      'Work/Attachments/x.unknownext',
      'Attachments/d.png',
    )
    expect(await listed(fs, 'Work')).toEqual([['n.md']])
    // The index still has it.
    expect(index.put.mock.calls[0]).toMatchObject([[{ entries: [{ name: 'Attachments' }, {}] }]])
    expect(await listed(fs, '')).toEqual([['Attachments', 'Work']])
  })

  it('shows an Attachments folder with a note or a document in it', async () => {
    for (const file of ['idea.md', 'Old/idea.md', 'plan.canvas', 'scan.pdf']) {
      const fs = disk('Work/n.md', 'Work/Attachments/a.png', `Work/Attachments/${file}`)
      expect(await listed(fs, 'Work')).toEqual([['Attachments', 'n.md']])
    }
  })

  it('shows one that cannot be read', async () => {
    const fs = disk('Work/n.md', 'Work/Attachments/a.png')
    const { readdir } = fs
    fs.readdir = async (dir) => {
      if (dir === 'Work/Attachments') throw new Error('denied')
      return readdir(dir)
    }
    expect(await listed(fs, 'Work')).toEqual([['Attachments', 'n.md']])
  })

  it('leaves it out of the answer from the index too, and then reports once', async () => {
    index.cached = [row('Work/Attachments', true), row('Work/n.md')]
    const known = vi.mocked((await import('@/lib/search/index')).getTreeChildren)
    known.mockImplementation(async (dir) =>
      dir === 'Work' ? index.cached : [row('Work/Attachments/a.png')],
    )
    const fs = disk('Work/n.md', 'Work/Attachments/a.png')
    const { readdir } = fs
    fs.readdir = async (dir) => {
      await new Promise((r) => setTimeout(r, 20))
      return readdir(dir)
    }
    expect(await listed(fs, 'Work')).toEqual([['n.md']])
    expect(index.put).not.toHaveBeenCalled()
  })

  it('offers no folder that only holds attachments as a notebook', async () => {
    const fs = disk(
      'Work/Attachments/Old/a.png',
      'Home/Attachments/idea.md',
      'Home/Attachments/b.png',
    )
    const folders = ['Work', 'Work/Attachments', 'Work/Attachments/Old', 'Home', 'Home/Attachments']
    expect(await notebookFolders(fs, folders)).toEqual(['Work', 'Home', 'Home/Attachments'])
  })
})
