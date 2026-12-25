import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs'
import type { ExtractRunner } from '@/core/index/extract'
import type { IndexDocument } from '@/core/index/protocol'

/** The index, reduced to the documents it holds. Requests apply in order. */
const index = new Map<string, IndexDocument>()

vi.mock('@/core/index/client', () => ({
  indexWorkerStarted: () => true,
  callIndex: async (op: string, arg: { docs?: IndexDocument[]; paths?: string[] }) => {
    if (op === 'upsert') for (const doc of arg.docs!) index.set(doc.path, doc)
    if (op === 'remove') for (const path of arg.paths!) index.delete(path)
    if (op === 'manifest')
      return [...index.values()].map(({ path, size, mtime }) => ({ path, size, mtime }))
  },
}))

const { openSearchIndex, removeSearchDocument } = await import('@/lib/search/index')
const { reconcileVaultSearchIndex, reindexFilePath } =
  await import('@/lib/search/build-vault-index')

const files = new Map<string, { text: string; mtime: number }>()
let clock = 1_700_000_000_000
const save = (path: string, text: string) => files.set(path, { text, mtime: (clock += 1000) })

/** Called with each folder just after it was listed, before the reconcile sees it. */
let afterListing: () => Promise<void> = async () => {}

const fs = {
  readdir: async () => {
    const listed = [...files].map(([path, f]) => ({
      name: path,
      path,
      isDirectory: false,
      size: f.text.length,
      modifiedAt: new Date(f.mtime).toISOString(),
    }))
    await afterListing()
    return listed
  },
  readTextFile: async (path: string) => {
    const file = files.get(path)
    if (!file) throw new Error('ENOENT')
    return file.text
  },
  stat: async (path: string) => {
    const file = files.get(path)
    if (!file) throw new Error('ENOENT')
    return { size: file.text.length, modifiedAt: new Date(file.mtime) }
  },
} as unknown as FileSystemAdapter

const run: ExtractRunner = async ({ data }) => ({ content: String(data) })
const reconcile = (runner = run) => reconcileVaultSearchIndex(fs, () => false, runner)
const contents = () => Object.fromEntries([...index].map(([path, d]) => [path, d.content]))

beforeEach(async () => {
  index.clear()
  files.clear()
  afterListing = async () => {}
  await openSearchIndex('vault')
})

describe('changes made while a reconcile runs', () => {
  it('keeps a file created after the vault was listed', async () => {
    save('a.md', 'a')
    afterListing = async () => {
      save('new.md', 'new')
      await reindexFilePath(fs, 'new.md', run)
    }
    const { removed } = await reconcile()
    expect(contents()).toEqual({ 'a.md': 'a', 'new.md': 'new' })
    expect(removed).toBe(0)
  })

  it('keeps a save made after the reconcile read the file', async () => {
    save('a.md', 'old')
    await reconcile(async (request) => {
      const extracted = await run(request)
      save('a.md', 'newer')
      await reindexFilePath(fs, 'a.md', run)
      return extracted
    })
    expect(contents()).toEqual({ 'a.md': 'newer' })
  })

  it('does not bring back a file deleted after the vault was listed', async () => {
    save('gone.md', 'gone')
    afterListing = async () => {
      files.delete('gone.md')
      removeSearchDocument('gone.md')
    }
    await reconcile()
    expect(contents()).toEqual({})
  })

  it('still drops a file that another program deleted', async () => {
    save('a.md', 'a')
    save('b.md', 'b')
    await reconcile()
    files.delete('a.md')
    const { removed } = await reconcile()
    expect(contents()).toEqual({ 'b.md': 'b' })
    expect(removed).toBe(1)
  })

  it('looks at an edited file again on the next reconcile', async () => {
    save('a.md', 'a')
    afterListing = async () => {
      save('new.md', 'new')
      await reindexFilePath(fs, 'new.md', run)
    }
    await reconcile()
    afterListing = async () => {}
    files.delete('new.md')
    await reconcile()
    expect(contents()).toEqual({ 'a.md': 'a' })
  })
})
