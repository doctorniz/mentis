// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs'
import { trackPathChanges } from '@/lib/fs/track'
import {
  deleteVaultPath,
  moveVaultFile,
  moveVaultNotes,
  renameVaultFile,
  renameVaultFolder,
} from '@/lib/notes/file-actions'
import { pendingMarkdownSaves } from '@/lib/notes/pending-saves'
import { moveStars } from '@/lib/vault/starred'
import { useEditorStore } from '@/stores/editor'
import { useFileTreeStore } from '@/stores/file-tree'
import { useToastStore } from '@/stores/toast'

const index = vi.hoisted(() => ({
  removed: [] as string[],
  reindexed: [] as string[],
  reconciles: 0,
  links: [] as (readonly (readonly [string, string])[])[],
}))
vi.mock('@/lib/search/index', () => ({
  isSearchIndexOpen: () => true,
  removeSearchDocument: (p: string) => void index.removed.push(p),
  removeSearchDocuments: async (ps: string[]) => void index.removed.push(...ps),
}))
vi.mock('@/lib/search/build-vault-index', () => ({
  isIndexableTextPath: (p: string) => p.endsWith('.md'),
  reindexFilePath: async (_fs: unknown, p: string) => void index.reindexed.push(p),
  reconcileSoon: () => void index.reconciles++,
  reconcileVaultSearchIndex: async () => void index.reconciles++,
}))
vi.mock('@/lib/links/rename', () => ({
  updateLinksAfterRename: async (_fs: unknown, from: string, to: string) =>
    void index.links.push([[from, to]]),
  updateLinksAfterMoves: async (_fs: unknown, moves: [string, string][]) =>
    void index.links.push(moves),
}))

let files: Map<string, string>
let fs: FileSystemAdapter

/** Folders exist through the files in them. Stars follow changes, as in the app. */
function memoryFs(): FileSystemAdapter {
  const under = (p: string, dir: string) => p === dir || p.startsWith(`${dir}/`)
  const inner = {
    type: 'opfs',
    exists: async (p: string) => [...files.keys()].some((f) => under(f, p)),
    mkdir: async () => {},
    readTextFile: async (p: string) => {
      if (!files.has(p)) throw new Error(`Not found: ${p}`)
      return files.get(p)!
    },
    writeTextFile: async (p: string, s: string) => void files.set(p, s),
    readdir: async (dir: string) => {
      const prefix = dir ? `${dir}/` : ''
      const inside = [...files.keys()].filter((f) => f.startsWith(prefix))
      return [...new Set(inside.map((f) => f.slice(prefix.length).split('/')[0]!))].map((name) => ({
        name,
        path: prefix + name,
        isDirectory: !files.has(prefix + name),
      }))
    },
    rename: async (from: string, to: string) => {
      files = new Map(
        [...files].map(([p, s]) => [under(p, from) ? to + p.slice(from.length) : p, s]),
      )
    },
    remove: async (p: string) => void files.delete(p),
    removeDir: async (dir: string) => {
      files = new Map([...files].filter(([p]) => !under(p, dir)))
    },
  } as unknown as FileSystemAdapter
  return trackPathChanges(inner, {
    onRename: moveStars,
    onRemove: (p) => moveStars(p, null),
  })
}

const openTab = (path: string, isDirty = false) =>
  useEditorStore.getState().openTab({ id: path, path, type: 'markdown', title: path, isDirty })
const tabPaths = () => useEditorStore.getState().tabs.map((t) => t.path)
const stars = () => useFileTreeStore.getState().starredPaths
const messages = () => useToastStore.getState().toasts.map((t) => t.message)

beforeEach(() => {
  files = new Map([
    ['Recipes/Soup.md', 'soup'],
    ['Recipes/Baking/Bread.md', 'bread'],
    ['Recipes/Scan.pdf', 'pdf'],
    ['Travel/Lisbon.md', 'lisbon'],
  ])
  fs = memoryFs()
  Object.assign(index, { removed: [], reindexed: [], reconciles: 0, links: [] })
  useEditorStore.setState({ tabs: [], activeTabId: null })
  useFileTreeStore.setState({ starredPaths: [], selectedPath: null })
  useToastStore.setState({ toasts: [] })
  pendingMarkdownSaves.clear()
})
afterEach(() => void vi.restoreAllMocks())

describe('renaming a folder', () => {
  it('carries its files, stars, tabs, selection, index and links', async () => {
    useFileTreeStore.setState({
      starredPaths: ['Travel/Lisbon.md', 'Recipes', 'Recipes/Baking/Bread.md'],
      selectedPath: 'Recipes/Soup.md',
    })
    openTab('Recipes/Soup.md')

    expect(await renameVaultFolder(fs, 'Recipes', 'Cooking')).toBe('Cooking')

    expect([...files.keys()].filter((f) => f.startsWith('Recipes'))).toEqual([])
    expect(files.get('Cooking/Baking/Bread.md')).toBe('bread')
    expect(stars()).toEqual(['Travel/Lisbon.md', 'Cooking', 'Cooking/Baking/Bread.md'])
    expect(tabPaths()).toEqual(['Cooking/Soup.md'])
    expect(useFileTreeStore.getState().selectedPath).toBe('Cooking/Soup.md')
    await vi.waitFor(() => expect(index.links).toHaveLength(1))
    expect(index.links[0]).toContainEqual(['Recipes/Soup.md', 'Cooking/Soup.md'])
    expect(index.removed).toContain('Recipes/Scan.pdf')
    expect(index.reconciles).toBe(1)
  })

  it('refuses a name in use, and takes one that differs only in case', async () => {
    await expect(renameVaultFolder(fs, 'Recipes', 'Travel')).rejects.toThrow('already used')
    expect(await renameVaultFolder(fs, 'Recipes', 'recipes')).toBe('recipes')
    expect(files.has('recipes/Soup.md')).toBe(true)
  })
})

describe('renaming and moving a file', () => {
  it('keeps its suffix, its star and its links', async () => {
    useFileTreeStore.setState({ starredPaths: ['Recipes/Soup.md'] })
    expect(await renameVaultFile(fs, 'Recipes/Soup.md', 'Stew')).toBe('Recipes/Stew.md')
    expect(await moveVaultFile(fs, 'Recipes/Stew.md', 'Travel')).toBe('Travel/Stew.md')
    expect(stars()).toEqual(['Travel/Stew.md'])
    expect(index.reindexed).toEqual(['Recipes/Stew.md', 'Travel/Stew.md'])
    expect(index.links).toEqual([
      [['Recipes/Soup.md', 'Recipes/Stew.md']],
      [['Recipes/Stew.md', 'Travel/Stew.md']],
    ])
  })

  it('changes only the case, but never onto another file', async () => {
    expect(await renameVaultFile(fs, 'Recipes/Soup.md', 'soup')).toBe('Recipes/soup.md')
    files.set('Recipes/SOUP.md', 'another, where case counts')
    await expect(renameVaultFile(fs, 'Recipes/soup.md', 'SOUP')).rejects.toThrow('already exists')
  })

  it('refuses to move onto another file', async () => {
    files.set('Travel/Soup.md', 'other')
    await expect(moveVaultFile(fs, 'Recipes/Soup.md', 'Travel')).rejects.toThrow('already there')
    expect(files.get('Travel/Soup.md')).toBe('other')
  })

  it('takes the conversation about a PDF along, alone or with its folder', async () => {
    const { CHAT_ASSET_INDEX_PATH } = await import('@/lib/chat/asset-index')
    files.set(
      CHAT_ASSET_INDEX_PATH,
      JSON.stringify({ schemaVersion: 2, entries: { 'Recipes/Scan.pdf': { id: 'c1' } } }),
    )
    const ids = () => JSON.parse(files.get(CHAT_ASSET_INDEX_PATH)!).entries
    await moveVaultFile(fs, 'Recipes/Scan.pdf', 'Recipes/Baking')
    expect(ids()).toEqual({ 'Recipes/Baking/Scan.pdf': { id: 'c1' } })
    await renameVaultFolder(fs, 'Recipes', 'Cooking')
    expect(ids()).toEqual({ 'Cooking/Baking/Scan.pdf': { id: 'c1' } })
  })

  it('takes its attachments, and the tab one is open in', async () => {
    files.set('Recipes/Soup.md', '![](Recipes/Attachments/a.png)')
    files.set('Recipes/Attachments/a.png', 'a')
    openTab('Recipes/Soup.md')
    openTab('Recipes/Attachments/a.png')
    await moveVaultFile(fs, 'Recipes/Soup.md', 'Travel')
    expect(files.get('Travel/Soup.md')).toBe('![](Attachments/a.png)')
    expect(files.get('Travel/Attachments/a.png')).toBe('a')
    expect(files.has('Recipes/Attachments/a.png')).toBe(false)
    expect(tabPaths()).toEqual(['Travel/Soup.md', 'Travel/Attachments/a.png'])
  })

  it('waits for an open editor to save first', async () => {
    openTab('Recipes/Soup.md', true)
    const moved = moveVaultFile(fs, 'Recipes/Soup.md', 'Travel')
    await new Promise((r) => setTimeout(r, 20))
    expect(files.has('Recipes/Soup.md')).toBe(true)

    files.set('Recipes/Soup.md', 'soup, typed just now')
    useEditorStore.getState().markDirty('Recipes/Soup.md', false)
    await moved
    expect(files.get('Travel/Soup.md')).toBe('soup, typed just now')
    expect(messages()).toEqual([])
  })
})

describe('moving while an editor cannot save', () => {
  const NOTICE = 'The latest changes could not be saved before the move'

  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => void vi.useRealTimers())

  /** Run the clock until `move` is done; it may wait for saves more than once. */
  async function finish(move: Promise<unknown>) {
    let done = false
    void move.finally(() => (done = true))
    for (let i = 0; i < 100 && !done; i++) await vi.advanceTimersByTimeAsync(500)
    expect(done).toBe(true)
    await move
  }

  it.each([
    ['a file', () => moveVaultFile(fs, 'Recipes/Soup.md', 'Travel'), 'Travel/Soup.md'],
    ['a file renamed', () => renameVaultFile(fs, 'Recipes/Soup.md', 'Stew'), 'Recipes/Stew.md'],
    ['its folder', () => renameVaultFolder(fs, 'Recipes', 'Cooking'), 'Cooking/Soup.md'],
  ])('%s moves all the same, and the user is told once', async (_, move, to) => {
    openTab('Recipes/Soup.md', true)
    const add = vi.spyOn(useToastStore.getState(), 'add')
    await finish(move())
    expect(files.get(to)).toBe('soup')
    expect(files.has('Recipes/Soup.md')).toBe(false)
    expect(tabPaths()).toEqual([to])
    expect(add.mock.calls.map(([message, variant]) => [message, variant])).toEqual([
      [NOTICE, 'error'],
    ])
  })

  it('tells once for notes that move together', async () => {
    openTab('Recipes/Soup.md', true)
    openTab('Recipes/Baking/Bread.md', true)
    const add = vi.spyOn(useToastStore.getState(), 'add')
    await finish(moveVaultNotes(fs, ['Recipes/Soup.md', 'Recipes/Baking/Bread.md'], 'Travel'))
    expect(files.get('Travel/Soup.md')).toBe('soup')
    expect(files.get('Travel/Bread.md')).toBe('bread')
    expect(add.mock.calls.map(([message]) => message)).toEqual([NOTICE])
  })
})

describe('deleting', () => {
  it('takes the attachments it is given, and closes their tabs', async () => {
    files.set('Attachments/a.png', 'a')
    openTab('Attachments/a.png')
    await deleteVaultPath(fs, 'Recipes/Soup.md', false, [
      'Attachments/a.png',
      'Attachments/gone.png',
    ])
    expect([...files.keys()]).toEqual([
      'Recipes/Baking/Bread.md',
      'Recipes/Scan.pdf',
      'Travel/Lisbon.md',
    ])
    expect(tabPaths()).toEqual([])
  })

  it('waits for the last save of a closing editor, so the file stays gone', async () => {
    openTab('Recipes/Soup.md')
    let saved = () => {}
    pendingMarkdownSaves.set(
      'Recipes/Soup.md',
      new Promise<void>((resolve) => {
        saved = () => {
          files.set('Recipes/Soup.md', 'last words')
          resolve()
        }
      }),
    )
    const gone = deleteVaultPath(fs, 'Recipes', true)
    await new Promise((r) => setTimeout(r, 80))
    expect(files.has('Recipes/Soup.md')).toBe(true)
    saved()
    await gone
    expect([...files.keys()]).toEqual(['Travel/Lisbon.md'])
    expect(tabPaths()).toEqual([])
  })
})
