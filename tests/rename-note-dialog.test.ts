// @vitest-environment happy-dom
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RenameNoteDialog } from '@/components/notes/rename-note-dialog'
import type { FileSystemAdapter } from '@/lib/fs'
import { useEditorStore } from '@/stores/editor'
import { useFileTreeStore } from '@/stores/file-tree'

const links = vi.hoisted(() => [] as [string, string][])
vi.mock('@/lib/search/index', () => ({
  isSearchIndexOpen: () => true,
  removeSearchDocument: () => {},
  removeSearchDocuments: async () => {},
}))
vi.mock('@/lib/search/build-vault-index', () => ({
  isIndexableTextPath: (p: string) => p.endsWith('.md'),
  reindexFilePath: async () => {},
  reconcileSoon: () => {},
  reconcileVaultSearchIndex: async () => {},
}))
vi.mock('@/lib/links/rename', () => ({
  updateLinksAfterRename: async (_fs: unknown, from: string, to: string) =>
    void links.push([from, to]),
  updateLinksAfterMoves: async () => {},
}))

let files: Map<string, string>
/** The name a path is kept by: case does not count, as on Windows. */
const kept = (path: string) => [...files.keys()].find((f) => f.toLowerCase() === path.toLowerCase())
const rename = vi.fn(async (from: string, to: string) => {
  if (kept(to)) throw new Error(`Taken: ${to}`)
  const name = kept(from)!
  const text = files.get(name)!
  files.delete(name)
  files.set(to, text)
})
const vaultFs = {
  type: 'opfs',
  exists: async (p: string) => kept(p) !== undefined,
  readTextFile: async (p: string) => files.get(kept(p)!)!,
  readdir: async (dir: string) =>
    [...files.keys()]
      .filter((f) => f.slice(0, Math.max(0, f.lastIndexOf('/'))) === dir)
      .map((path) => ({ name: path.split('/').pop()!, path, isDirectory: false })),
  rename,
} as unknown as FileSystemAdapter

const onRenamed = vi.fn()
const onOpenChange = vi.fn()

function show(currentPath: string) {
  render(
    createElement(RenameNoteDialog, { open: true, onOpenChange, vaultFs, currentPath, onRenamed }),
  )
}
const box = () => screen.getByLabelText<HTMLInputElement>('New note name')
function submit(name?: string) {
  if (name !== undefined) fireEvent.change(box(), { target: { value: name } })
  fireEvent.submit(box().form!)
}
const closed = () => waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
const openTab = (path: string, isDirty = false) =>
  useEditorStore.getState().openTab({ id: path, path, type: 'markdown', title: path, isDirty })
const tabs = () => useEditorStore.getState().tabs.map((t) => [t.path, t.title])

beforeEach(() => {
  files = new Map([
    ['Home/Plan.md', 'The plan.'],
    ['Home/Other.md', 'Another note.'],
    ['Home/Work.kan.md', '## To Do'],
  ])
  links.length = 0
  vi.clearAllMocks()
  useEditorStore.setState({ tabs: [], activeTabId: null })
  useFileTreeStore.setState({ selectedPath: null })
})
afterEach(cleanup)

describe('the rename note dialog', () => {
  it.each([
    ['another name', 'Ideas', 'Home/Ideas.md', 'Ideas'],
    ['a name typed with .md', 'Ideas.md', 'Home/Ideas.md', 'Ideas'],
    ['only the case changed', 'PLAN', 'Home/PLAN.md', 'PLAN'],
  ])('%s: the file, its tab, the selection and links follow', async (_, name, path, title) => {
    openTab('Home/Plan.md')
    useFileTreeStore.setState({ selectedPath: 'Home/Plan.md' })
    show('Home/Plan.md')
    expect(box().value).toBe('Plan')
    submit(name)
    await closed()
    expect(files.get(path)).toBe('The plan.')
    expect(files.has('Home/Plan.md')).toBe(false)
    expect(files.size).toBe(3)
    expect(tabs()).toEqual([[path, title]])
    expect(useFileTreeStore.getState().selectedPath).toBe(path)
    expect(links).toEqual([['Home/Plan.md', path]])
    expect(onRenamed).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a taken name', 'other', 'A note with that name already exists'],
    ['no name', '  ', 'Enter a name.'],
    ['a slash', 'a/b', 'Name cannot contain slashes.'],
  ])('%s is refused, and it stays open', async (_, name, message) => {
    show('Home/Plan.md')
    submit(name)
    expect((await screen.findByRole('alert')).textContent).toBe(message)
    await waitFor(() => expect(box().disabled).toBe(false))
    expect(rename).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(onRenamed).not.toHaveBeenCalled()
  })

  it.each(['Home/Plan.md', 'Home/Work.kan.md'])('%s left as it is just closes', async (path) => {
    show(path)
    submit()
    await closed()
    expect(rename).not.toHaveBeenCalled()
    expect(onRenamed).not.toHaveBeenCalled()
  })

  it('waits for unsaved typing to reach the file before it moves', async () => {
    openTab('Home/Plan.md', true)
    const subscribed = vi.spyOn(useEditorStore, 'subscribe')
    show('Home/Plan.md')
    submit('Ideas')
    // The rename is now waiting for the editor to say it has saved.
    await waitFor(() => expect(subscribed).toHaveBeenCalled())
    expect(rename).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Renaming…' })).toBeTruthy()

    files.set('Home/Plan.md', 'The plan, typed just now.')
    act(() => useEditorStore.getState().markDirty('Home/Plan.md', false))
    await closed()
    expect(files.get('Home/Ideas.md')).toBe('The plan, typed just now.')
    expect(files.has('Home/Plan.md')).toBe(false)
    subscribed.mockRestore()
  })
})
