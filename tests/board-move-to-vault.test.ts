// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import matter from 'gray-matter'
import type { FileSystemAdapter } from '@/lib/fs/types'
import { parseBoardItem } from '@/lib/board'
import { useBoardStore } from '@/stores/board'

/** Files by vault path, each call answered on a later turn, as the app shell answers them. */
function memVault(files: Record<string, string>) {
  const disk = new Map(Object.entries(files))
  const turn = () => new Promise((r) => setTimeout(r, 0))
  const fs = {
    type: 'tauri',
    exists: async (p: string) => {
      await turn()
      return disk.has(p)
    },
    readTextFile: async (p: string) => {
      await turn()
      const text = disk.get(p)
      if (text === undefined) throw new Error(`not found: ${p}`)
      return text
    },
    writeTextFile: vi.fn(async (p: string, text: string) => {
      await turn()
      disk.set(p, text)
    }),
    remove: async (p: string) => {
      await turn()
      disk.delete(p)
    },
  }
  return { fs, vaultFs: fs as unknown as FileSystemAdapter, disk }
}

const PATH = 'Thoughts/2026-12-23 0845 Call the bank.md'
const CREATED = '2026-12-23T08:45:00.000Z'
const thought = (body: string) =>
  `---\ntype: thought\ncreated: '${CREATED}'\nmodified: '${CREATED}'\ncolor: yellow\n---\n${body}`

function show(raw: string) {
  useBoardStore.setState({ items: [parseBoardItem(PATH, raw)], activeItemPath: null })
}

describe('moveToVault', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useBoardStore.setState({ items: [], activeItemPath: null })
  })

  it('moves a thought that has no heading', async () => {
    const raw = thought('Call the bank\n')
    const { vaultFs, disk } = memVault({ [PATH]: raw })
    show(raw)

    const dest = await useBoardStore.getState().moveToVault(vaultFs, PATH)

    expect(dest).toBe('2026-12-23 0845 Call the bank.md')
    expect([...disk.keys()]).toEqual([dest])
    const { data, content } = matter(disk.get(dest!)!)
    expect(content.trim()).toBe('Call the bank')
    expect(data.created).toBe(CREATED)
    expect(data).not.toHaveProperty('title')
    expect(useBoardStore.getState().items).toEqual([])
  })

  it('moves a note put in Thoughts by hand, with no frontmatter', async () => {
    const raw = '# Plan\n\nText\n'
    const { vaultFs, disk } = memVault({ [PATH]: raw })
    show(raw)

    expect(await useBoardStore.getState().moveToVault(vaultFs, PATH)).toBe('Plan.md')
    const { data } = matter(disk.get('Plan.md')!)
    expect(data.title).toBe('Plan')
    expect(data).not.toHaveProperty('created')
  })

  it('keeps the thought when the new file cannot be written', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const raw = thought('Call the bank\n')
    const { fs, vaultFs, disk } = memVault({ [PATH]: raw })
    fs.writeTextFile.mockRejectedValueOnce(new Error('Operation not permitted'))
    show(raw)

    expect(await useBoardStore.getState().moveToVault(vaultFs, PATH)).toBeNull()
    expect([...disk]).toEqual([[PATH, raw]])
    expect(useBoardStore.getState().items).toHaveLength(1)
  })

  it('waits for an edit still being saved, and moves the edited text', async () => {
    const raw = thought('\n')
    const { vaultFs, disk } = memVault({ [PATH]: raw })
    show(raw)

    // Leaving the editor saves without waiting, and the same tap starts the move.
    const { updateItem, moveToVault } = useBoardStore.getState()
    const saves = [
      updateItem(vaultFs, PATH, '\n# Bank\n\nTyped just now\n'),
      updateItem(vaultFs, PATH, '\n# Bank\n\nTyped just now\n'),
    ]
    const dest = await moveToVault(vaultFs, PATH)
    await Promise.all(saves)

    expect(dest).toBe('Bank.md')
    expect([...disk.keys()]).toEqual(['Bank.md'])
    expect(disk.get('Bank.md')).toContain('Typed just now')
  })
})
