// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs'
import { collectBrowserFiles } from '@/lib/file-browser/collect-files'
import { collectMarkdownPaths } from '@/lib/notes/collect-markdown-paths'
import { NOTEBOOK_ICONS, readNotebookIcon, writeNotebookIcon } from '@/lib/notes/notebook-config'
import { listTemplates } from '@/lib/notes/template-store'
import { isNotesTreeEntry } from '@/lib/notes/tree-filter'
import { isSyncExcluded } from '@/lib/sync/excludes'
import { walkDir } from '@/lib/sync/change-detector'
import { getFileType, isFolderConfig, type FileEntry } from '@/types/files'

const upserted = vi.hoisted(() => [] as string[])
vi.mock('@/lib/search/index', async (original) => ({
  ...(await original<object>()),
  upsertSearchDocument: async (d: { path: string }) => void upserted.push(d.path),
}))

const PATH = 'Work/_config.md'
let files: Map<string, string>

const fs = {
  type: 'opfs',
  exists: async (p: string) => files.has(p),
  stat: async () => ({ size: 1, createdAt: new Date(0), modifiedAt: new Date(0) }),
  readTextFile: async (p: string) => {
    if (!files.has(p)) throw new Error(`Not found: ${p}`)
    return files.get(p)!
  },
  writeTextFile: async (p: string, s: string) => void files.set(p, s),
  rename: async (from: string, to: string) => {
    files.set(to, files.get(from)!)
    files.delete(from)
  },
  remove: async (p: string) => void files.delete(p),
  readdir: async (dir: string) => {
    const prefix = dir ? `${dir}/` : ''
    const names = [...files.keys()]
      .filter((f) => f.startsWith(prefix))
      .map((f) => f.slice(prefix.length).split('/')[0]!)
    return [...new Set(names)].map(
      (name): FileEntry => ({
        name,
        path: prefix + name,
        isDirectory: !files.has(prefix + name),
        type: getFileType(name),
      }),
    )
  },
} as unknown as FileSystemAdapter

beforeEach(() => {
  files = new Map()
  upserted.length = 0
})

describe('a notebook’s icon', () => {
  it('is written as frontmatter alone and read back, for every icon offered', async () => {
    expect(Object.keys(NOTEBOOK_ICONS)).toHaveLength(24)
    for (const [name, Icon] of Object.entries(NOTEBOOK_ICONS)) {
      expect(Icon, name).toBeTruthy()
      await writeNotebookIcon(fs, 'Work', name)
      expect(files.get(PATH)).toBe(`---\nicon: ${name}\n---\n`)
      expect(await readNotebookIcon(fs, 'Work')).toBe(name)
    }
    expect([...files.keys()]).toEqual([PATH])
  })

  it('says so when it changes', async () => {
    const heard = vi.fn()
    window.addEventListener('ink:vault-changed', heard)
    await writeNotebookIcon(fs, 'Work', 'book')
    window.removeEventListener('ink:vault-changed', heard)
    expect(heard).toHaveBeenCalledOnce()
  })

  it('is none for a missing file, bad YAML, an unknown name or no name', async () => {
    expect(await readNotebookIcon(fs, 'Work')).toBeNull()
    for (const text of [
      '---\nicon: [book\n---\n',
      '---\nicon: rocket\n---\n',
      '---\nicon: constructor\n---\n',
      '---\nicon: 7\n---\n',
      '---\nicon:\n---\n',
      '---\nbook\n---\n',
      '',
    ]) {
      files.set(PATH, text)
      // Twice: the parser caches a text it failed on.
      expect(await readNotebookIcon(fs, 'Work'), text).toBeNull()
      expect(await readNotebookIcon(fs, 'Work'), text).toBeNull()
    }
  })

  it('changes and goes without touching the other keys', async () => {
    files.set(PATH, '---\nicon: book\ntemplate: Weekly\nsort:\n  by: date\n---\n')
    await writeNotebookIcon(fs, 'Work', 'plane')
    expect(files.get(PATH)).toBe('---\nicon: plane\ntemplate: Weekly\nsort:\n  by: date\n---\n')
    await writeNotebookIcon(fs, 'Work', null)
    expect(files.get(PATH)).toBe('---\ntemplate: Weekly\nsort:\n  by: date\n---\n')
  })

  it('takes the file with it when nothing else is in it', async () => {
    await writeNotebookIcon(fs, 'Work', 'book')
    await writeNotebookIcon(fs, 'Work', null)
    expect(files.size).toBe(0)
    await writeNotebookIcon(fs, 'Work', null)
    expect(files.size).toBe(0)
  })

  it('keeps frontmatter it cannot read', async () => {
    const broken = '---\ntemplate: [Weekly\n---\n'
    files.set(PATH, broken)
    await writeNotebookIcon(fs, 'Work', 'book')
    expect(await readNotebookIcon(fs, 'Work')).toBe('book')
    expect(files.get(PATH)).toContain(broken)
    await writeNotebookIcon(fs, 'Work', null)
    expect(files.get(PATH)).toBe(broken)
  })

  it('leaves the old file when the new one cannot be written', async () => {
    await writeNotebookIcon(fs, 'Work', 'book')
    const full = {
      ...fs,
      writeTextFile: () => Promise.reject(new Error('Disk full')),
    } as FileSystemAdapter
    await expect(writeNotebookIcon(full, 'Work', 'plane')).rejects.toThrow('Disk full')
    expect(await readNotebookIcon(fs, 'Work')).toBe('book')
  })
})

describe('_config.md', () => {
  beforeEach(() => {
    files = new Map([
      [PATH, '---\nicon: book\n---\n'],
      ['Work/Plan.md', '# Plan\n'],
    ])
  })

  it('is told by its whole name', () => {
    expect(isFolderConfig('_config.md')).toBe(true)
    expect(isFolderConfig('Work/Deep/_config.md')).toBe(true)
    expect(isFolderConfig('Work/my_config.md')).toBe(false)
    expect(isFolderConfig('Work/_config.md/a.md')).toBe(false)
  })

  it('is in no list of files', async () => {
    const shown = (await fs.readdir('Work')).filter(isNotesTreeEntry).map((e) => e.path)
    expect(shown).toEqual(['Work/Plan.md'])
    expect(await collectMarkdownPaths(fs)).toEqual(['Work/Plan.md'])
    expect((await collectBrowserFiles(fs, 'Work', true)).map((f) => f.path)).toEqual([
      'Work/Plan.md',
    ])
    expect((await listTemplates(fs, 'Work')).map((t) => t.name)).toEqual(['Plan'])
  })

  it('is not indexed, even when asked for by path', async () => {
    const { reindexFilePath } = await import('@/lib/search/build-vault-index')
    const run = async () => ({ content: '' })
    await reindexFilePath(fs, PATH, run)
    await reindexFilePath(fs, 'Work/Plan.md', run)
    expect(upserted).toEqual(['Work/Plan.md'])
  })

  it('syncs like any file', async () => {
    const synced = await walkDir(fs, '', isSyncExcluded)
    expect(synced.map((f) => f.path)).toEqual([PATH, 'Work/Plan.md'])
  })
})
