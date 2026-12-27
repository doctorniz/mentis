// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs'
import { isFolderGone } from '@/lib/notes/pinned-folders'

const KEY = 'ink-pinned-notebooks'
const V = 'vaults/a'

async function freshStore() {
  vi.resetModules()
  return (await import('@/stores/pinned-notebooks')).usePinnedNotebooksStore
}

describe('pinned notebooks store', () => {
  beforeEach(() => localStorage.clear())

  it('starts with none, and keeps pins for the next launch in the order they were made', async () => {
    const first = await freshStore()
    expect(first.getState().pins).toEqual({})
    for (const f of ['Work', 'Recipes', 'Travel', 'Books']) first.getState().togglePinned(V, f)
    expect((await freshStore()).getState().pins[V]).toEqual(['Work', 'Recipes', 'Travel', 'Books'])
  })

  it('unpins without disturbing the others, and pins again at the end', async () => {
    const store = await freshStore()
    const { setPinned, togglePinned, isPinned } = store.getState()
    setPinned(V, ['Work', 'Recipes', 'Travel'])
    togglePinned(V, 'Work')
    expect(isPinned(V, 'Work')).toBe(false)
    expect(store.getState().pins[V]).toEqual(['Recipes', 'Travel'])
    togglePinned(V, 'Work')
    expect(store.getState().pins[V]).toEqual(['Recipes', 'Travel', 'Work'])
  })

  it('keeps each vault its own', async () => {
    const store = await freshStore()
    store.getState().togglePinned(V, 'Work')
    expect(store.getState().isPinned('vaults/b', 'Work')).toBe(false)
    store.getState().togglePinned('vaults/b', 'Home')
    store.getState().togglePinned(V, 'Work')
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ 'vaults/b': ['Home'] })
  })

  it.each(['{not json', '["Work"]', '"Work"', '7', 'null'])('reads %s as none', async (stored) => {
    localStorage.setItem(KEY, stored)
    expect((await freshStore()).getState().pins).toEqual({})
  })

  it('drops what is not a folder path, and repeats', async () => {
    localStorage.setItem(KEY, JSON.stringify({ [V]: ['Work', 3, '', 'Work', null], b: 'Work' }))
    expect((await freshStore()).getState().pins).toEqual({ [V]: ['Work'] })
  })

  // Loads the stores afresh, which is slow while the whole suite runs at once.
  it('follows a folder renamed or deleted in the app', { timeout: 15_000 }, async () => {
    const store = await freshStore()
    const { useVaultStore } = await import('@/stores/vault')
    const { moveStars } = await import('@/lib/vault/starred')
    useVaultStore.getState().setActiveVaultPath(V)
    store.getState().setPinned(V, ['Travel', 'Work/Plans', 'Books'])
    store.getState().setPinned('vaults/b', ['Travel'])
    moveStars('Travel', 'Trips')
    moveStars('Work', 'Jobs')
    expect(store.getState().pins[V]).toEqual(['Trips', 'Jobs/Plans', 'Books'])
    moveStars('Trips', null)
    expect(store.getState().pins).toEqual({ [V]: ['Jobs/Plans', 'Books'], 'vaults/b': ['Travel'] })
  })
})

describe('isFolderGone', () => {
  const disk: Record<string, [name: string, isDirectory: boolean][]> = {
    '': [
      ['Work', true],
      ['Loose', false],
    ],
    Work: [['Plans', true]],
  }
  const fs = {
    readdir: async (dir: string) => {
      if (!disk[dir]) throw new Error('unreadable')
      return disk[dir].map(([name, isDirectory]) => ({ name, isDirectory }))
    },
  } as unknown as FileSystemAdapter

  it.each([
    ['Work', false],
    ['Work/Plans', false],
    ['Travel', true],
    ['Travel/Lisbon', true],
    ['Work/Old', true],
    ['Loose', true],
  ])('%s: %s', async (folder, gone) => {
    expect(await isFolderGone(fs, folder)).toBe(gone)
  })

  it('does not take a vault out of reach for an empty one', async () => {
    const lapsed = { readdir: () => Promise.reject(new Error('denied')) }
    await expect(isFolderGone(lapsed as unknown as FileSystemAdapter, 'Work')).rejects.toThrow()
  })
})
