// @vitest-environment happy-dom
import { createElement } from 'react'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { Folder } from 'lucide-react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FolderIcon } from '@/components/notes/folder-icon'
import { VaultFsProvider, type VaultSessionValue } from '@/contexts/vault-fs-context'
import type { FileSystemAdapter } from '@/lib/fs'
import { trackPathChanges, type TrackedFs } from '@/lib/fs/track'
import { writeNotebookIcon } from '@/lib/notes/notebook-config'
import { useFileTreeStore } from '@/stores/file-tree'

const config = (icon: string) => `---\nicon: ${icon}\n---\n`

let files: Map<string, string>
let vaultFs: TrackedFs
const readTextFile = vi.fn(async (path: string) => {
  if (!files.has(path)) throw new DOMException('No such file', 'NotFoundError')
  return files.get(path)!
})

const show = (...folders: string[]) =>
  render(
    createElement(VaultFsProvider, {
      value: { vaultFs } as unknown as VaultSessionValue,
      children: folders.map((folder, i) =>
        createElement(FolderIcon, { key: i, folder, icon: Folder }),
      ),
    }),
  )
type View = ReturnType<typeof show>
const shown = (view: View, icon: string) =>
  waitFor(() => {
    const all = view.container.querySelectorAll('svg')
    expect(view.container.querySelectorAll(`svg.lucide-${icon}`)).toHaveLength(all.length)
  })
/** Let every read under way finish, and what it draws. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))
const refresh = () => act(() => useFileTreeStore.getState().refreshTree())
/** What the tree does when it hears the event. */
const onVaultChanged = () => useFileTreeStore.getState().refreshTree()

beforeEach(() => {
  files = new Map([['Work/_config.md', config('book')]])
  readTextFile.mockClear()
  vaultFs = trackPathChanges(
    {
      type: 'opfs',
      exists: async (p: string) => files.has(p),
      readTextFile,
      writeTextFile: async (p: string, s: string) => void files.set(p, s),
      rename: async (from: string, to: string) => {
        for (const [path, text] of [...files]) {
          if (path !== from && !path.startsWith(`${from}/`)) continue
          files.delete(path)
          files.set(to + path.slice(from.length), text)
        }
      },
      remove: async (p: string) => void files.delete(p),
    } as unknown as FileSystemAdapter,
    {},
  )
  window.addEventListener('ink:vault-changed', onVaultChanged)
})
afterEach(() => {
  window.removeEventListener('ink:vault-changed', onVaultChanged)
  cleanup()
})

describe('a folder’s icon is read once', () => {
  it('for every mount at the same time, a later one and a refresh', async () => {
    const view = show('Work', 'Work')
    await shown(view, 'book')
    expect(readTextFile).toHaveBeenCalledTimes(1)

    view.unmount()
    await shown(show('Work'), 'book')
    refresh()
    await settle()
    expect(readTextFile).toHaveBeenCalledTimes(1)
  })

  it('where it has none', async () => {
    show('Plain', 'Plain').unmount()
    await settle()
    const view = show('Plain')
    refresh()
    await settle()
    await shown(view, 'folder')
    expect(readTextFile).toHaveBeenCalledTimes(1)
  })
})

describe('a folder’s icon is read again', () => {
  it('when another is picked', async () => {
    const view = show('Work', 'Work')
    await shown(view, 'book')
    await act(() => writeNotebookIcon(vaultFs, 'Work', 'plane'))
    await shown(view, 'plane')
    // The first read, the one before writing, and one for both icons.
    expect(readTextFile).toHaveBeenCalledTimes(3)
  })

  it('when sync or another program changed it, once however many show it', async () => {
    const view = show('Work', 'Work')
    await shown(view, 'book')
    files.set('Work/_config.md', config('plane'))
    act(() => void window.dispatchEvent(new CustomEvent('ink:vault-changed')))
    await shown(view, 'plane')
    expect(readTextFile).toHaveBeenCalledTimes(2)
  })

  it('when another folder takes its name, though no event says so', async () => {
    files.set('Trips/_config.md', config('plane'))
    show('Work', 'Trips').unmount()
    await settle()
    await vaultFs.rename('Work', 'Old')
    await vaultFs.rename('Trips', 'Work')
    await shown(show('Work'), 'plane')
  })

  it('by the next mount, when the read failed', async () => {
    for (const failure of [new DOMException('Busy', 'NotReadableError'), 'permission denied']) {
      readTextFile.mockRejectedValueOnce(failure)
      const folder = failure === 'permission denied' ? 'Work' : 'Trips'
      files.set(`${folder}/_config.md`, config('book'))
      readTextFile.mockClear()
      const failed = show(folder, folder)
      await settle()
      await shown(failed, 'folder')
      failed.unmount()
      expect(readTextFile).toHaveBeenCalledTimes(1)
      await shown(show(folder), 'book')
      expect(readTextFile).toHaveBeenCalledTimes(2)
      cleanup()
    }
  })
})
