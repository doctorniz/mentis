// @vitest-environment happy-dom
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NotesFileTree } from '@/components/notes/notes-file-tree'
import type { FileSystemAdapter } from '@/lib/fs'
import type { FileEntry } from '@/types/files'
import { useFileTreeStore } from '@/stores/file-tree'
import { useUiStore } from '@/stores/ui'

const NOTE = 'Welcome.md'
let onDisk = NOTE
const vaultFs = {
  type: 'tauri',
  readdir: async (dir: string): Promise<FileEntry[]> =>
    dir ? [] : [{ name: onDisk, path: onDisk, type: 'markdown', isDirectory: false }],
  exists: async (p: string) => p === onDisk,
  readTextFile: async () => '# Welcome\n',
  stat: async () => ({ size: 10, createdAt: new Date(0), modifiedAt: new Date(0) }),
  rename: async (_from: string, to: string) => void (onDisk = to),
} as unknown as FileSystemAdapter

const noteRow = () => screen.getByRole('treeitem', { name: /Welcome/ })
const starredRow = () =>
  screen
    .getAllByRole('button', { name: 'Welcome' })
    .find((b) => !within(screen.getByRole('tree')).queryAllByRole('button').includes(b))!
const show = (view: Parameters<ReturnType<typeof useUiStore.getState>['setActiveView']>[0]) =>
  act(() => useUiStore.getState().setActiveView(view))

describe('the open note in the file tree', () => {
  beforeEach(async () => {
    onDisk = NOTE
    useFileTreeStore.setState({ selectedPath: NOTE })
    useUiStore.setState({ activeView: 'vault' })
    render(createElement(NotesFileTree, { vaultFs, starredPaths: [NOTE], pinnedViews: true }))
    await screen.findByRole('treeitem', { name: /Welcome/ })
  })
  afterEach(cleanup)

  const marked = () => [
    noteRow().getAttribute('aria-selected') === 'true',
    starredRow().className.includes('text-accent'),
  ]

  it('is marked only while the note is on screen', () => {
    expect(marked()).toEqual([true, true])

    show('board')
    expect(marked()).toEqual([false, false])
    expect(screen.getByRole('treeitem', { name: 'Thoughts' }).getAttribute('aria-selected')).toBe(
      'true',
    )

    show('vault')
    expect(marked()).toEqual([true, true])
  })

  it("stays marked in the phone's Notes tab, which is the tree itself", () => {
    show('tree')
    expect(marked()).toEqual([true, true])
  })

  it('follows a rename made while another view shows', async () => {
    show('board')
    fireEvent.keyDown(noteRow(), { key: 'F2' })
    const box = within(noteRow()).getByRole('textbox')
    fireEvent.change(box, { target: { value: 'Hello' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(useFileTreeStore.getState().selectedPath).toBe('Hello.md'))

    show('vault')
    const renamed = await screen.findByRole('treeitem', { name: /Hello/ })
    expect(renamed.getAttribute('aria-selected')).toBe('true')
  })
})

describe('file tree row actions', () => {
  beforeEach(async () => {
    onDisk = NOTE
    useFileTreeStore.setState({ selectedPath: null })
    useUiStore.setState({ activeView: 'vault' })
    render(createElement(NotesFileTree, { vaultFs, starredPaths: [], pinnedViews: true }))
    await screen.findByRole('treeitem', { name: /Welcome/ })
  })
  afterEach(cleanup)

  it('stay hidden until the file is selected', () => {
    const rename = screen.getByRole('button', { name: 'Rename Welcome.md' })
    expect(rename.className).toContain('opacity-0')

    act(() => useFileTreeStore.getState().setSelectedPath(NOTE))
    expect(screen.getByRole('button', { name: 'Rename Welcome.md' }).className).toContain(
      'opacity-100',
    )
  })
})
