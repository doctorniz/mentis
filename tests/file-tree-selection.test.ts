// @vitest-environment happy-dom
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NotesFileTree } from '@/components/notes/notes-file-tree'
import { VaultFsProvider, type VaultSessionValue } from '@/contexts/vault-fs-context'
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

  it("stays marked on the phone's Home", () => {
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

/** Only the no-hover query answers `noHover`; any other media query does not match. */
const stubHover = (noHover: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: noHover && query.includes('(hover: none)'),
    addEventListener() {},
    removeEventListener() {},
  }))

describe('file tree row actions', () => {
  const renderTree = async (noHover: boolean, starredPaths: string[] = []) => {
    stubHover(noHover)
    onDisk = NOTE
    useFileTreeStore.setState({ selectedPath: null, starredPaths })
    useUiStore.setState({ activeView: 'vault' })
    // The Starred list is left out: only the row is under test.
    render(createElement(NotesFileTree, { vaultFs, starredPaths: [], pinnedViews: true }))
    await screen.findByRole('treeitem', { name: /Welcome/ })
  }
  afterEach(() => {
    cleanup()
    useFileTreeStore.setState({ starredPaths: [] })
    vi.unstubAllGlobals()
  })

  const classes = (name: string) => screen.getByRole('button', { name }).className.split(' ')
  const ACTIONS = ['Star note', 'Rename Welcome.md', 'Delete Welcome.md']
  const expectShown = (c: string[]) => {
    expect(c).toEqual(expect.arrayContaining(['pointer-events-auto', 'opacity-100']))
    expect(c).not.toContain('opacity-0')
    expect(c).not.toContain('pointer-events-none')
  }

  it('stay hidden until the file is selected', async () => {
    await renderTree(false)
    for (const c of ACTIONS.map(classes)) {
      expect(c).toEqual(
        expect.arrayContaining([
          'pointer-events-none',
          'opacity-0',
          'group-hover:opacity-100',
          'group-focus-within:opacity-100',
        ]),
      )
      expect(c).not.toContain('opacity-100')
      expect(c).not.toContain('pointer-events-auto')
    }

    act(() => useFileTreeStore.getState().setSelectedPath(NOTE))
    ACTIONS.map(classes).forEach(expectShown)
  })

  it('show and take taps on an unselected file where nothing hovers', async () => {
    await renderTree(true)
    expect(noteRow().getAttribute('aria-selected')).toBe('false')
    ACTIONS.map(classes).forEach(expectShown)
  })

  it.each([false, true])('keep a starred file’s star as it is (no hover: %s)', async (noHover) => {
    await renderTree(noHover, [NOTE])
    expect(classes('Remove star')).toEqual([
      'shrink-0',
      'rounded',
      'p-1',
      'transition-opacity',
      'text-accent',
      'opacity-100',
    ])
  })
})

describe('folder row actions', () => {
  const folderFs = {
    ...vaultFs,
    readdir: async (dir: string): Promise<FileEntry[]> =>
      dir ? [] : [{ name: 'Work', path: 'Work', type: 'other', isDirectory: true }],
  } as unknown as FileSystemAdapter

  const renderTree = async (noHover: boolean) => {
    stubHover(noHover)
    useFileTreeStore.setState({ selectedPath: null, expandedPaths: {} })
    useUiStore.setState({ activeView: 'vault' })
    render(
      createElement(VaultFsProvider, {
        value: { vaultFs: folderFs } as unknown as VaultSessionValue,
        children: createElement(NotesFileTree, {
          vaultFs: folderFs,
          starredPaths: [],
          pinnedViews: true,
        }),
      }),
    )
    await screen.findByRole('button', { name: 'Expand Work' })
  }
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  const classes = () =>
    ['New subfolder in Work', 'Rename Work', 'Delete Work'].map((name) =>
      screen.getByRole('button', { name }).className.split(' '),
    )

  it('stay hidden until hover or focus where a pointer hovers', async () => {
    await renderTree(false)
    for (const c of classes()) {
      expect(c).toEqual(
        expect.arrayContaining([
          'pointer-events-none',
          'opacity-0',
          'group-hover:pointer-events-auto',
          'group-hover:opacity-100',
          'group-focus-within:pointer-events-auto',
          'group-focus-within:opacity-100',
        ]),
      )
      expect(c).not.toContain('opacity-100')
      expect(c).not.toContain('pointer-events-auto')
    }
  })

  it('show and take taps where nothing hovers', async () => {
    await renderTree(true)
    for (const c of classes()) {
      expect(c).toEqual(expect.arrayContaining(['pointer-events-auto', 'opacity-100']))
      expect(c).not.toContain('opacity-0')
      expect(c).not.toContain('pointer-events-none')
    }
  })
})
