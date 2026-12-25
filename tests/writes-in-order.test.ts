import { describe, expect, it, vi } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs/types'
import { trackPathChanges } from '@/lib/fs/track'
import { moveToLocalTrash } from '@/lib/sync/trash'

/** A vault whose writes end only when told to, in whatever order the test likes. */
function slowVault() {
  const files = new Map<string, string>()
  const started: { path: string; end: (error?: Error) => void }[] = []
  const write = (path: string, text: string) =>
    new Promise<void>((resolve, reject) => {
      let ended = false
      started.push({
        path,
        end: (error) => {
          if (ended) return
          ended = true
          if (error) return reject(error)
          files.set(path, text)
          resolve()
        },
      })
    })
  const inner = {
    type: 'opfs',
    writeTextFile: write,
    writeFile: (path: string, data: Uint8Array) => write(path, new TextDecoder().decode(data)),
  } as unknown as FileSystemAdapter
  return { files, started, fs: trackPathChanges(inner, {}) }
}

const settle = () => new Promise((r) => setTimeout(r))

describe('writes to one file', () => {
  it('land in the order they were made', async () => {
    const { files, started, fs } = slowVault()
    const autosave = fs.writeTextFile('a.md', 'one')
    const closing = fs.writeFile('a.md', new TextEncoder().encode('one two'))
    await settle()
    // The last one to start ends first, if both have.
    started[1]?.end()
    started[0].end()
    await autosave
    await settle()
    started[1].end()
    await closing
    expect(files.get('a.md')).toBe('one two')
  })

  it('go on after one fails, and only its own caller hears', async () => {
    const { files, started, fs } = slowVault()
    const first = fs.writeTextFile('a.md', 'one')
    const second = fs.writeTextFile('a.md', 'two')
    started[0].end(new Error('disk full'))
    await expect(first).rejects.toThrow('disk full')
    await settle()
    started[1].end()
    await second
    expect(files.get('a.md')).toBe('two')
  })

  it('do not hold up another file, nor a later write once done', async () => {
    const { started, fs } = slowVault()
    void fs.writeTextFile('a.md', 'one')
    void fs.writeTextFile('b.md', 'one')
    expect(started.map((s) => s.path)).toEqual(['a.md', 'b.md'])
    started[0].end()
    await settle()
    void fs.writeTextFile('a.md', 'two')
    expect(started).toHaveLength(3)
  })
})

/** Records what reaches storage; writes wait to be ended. */
function loggingVault() {
  const log: string[] = []
  const ends: (() => void)[] = []
  const now = async (what: string) => void log.push(what)
  const inner = {
    type: 'opfs',
    writeTextFile: (path: string) =>
      new Promise<void>((resolve) =>
        ends.push(() => {
          log.push(`write ${path}`)
          resolve()
        }),
      ),
    rename: (from: string, to: string) => now(`rename ${from} ${to}`),
    remove: (path: string) => now(`remove ${path}`),
    removeDir: (path: string) => now(`removeDir ${path}`),
    stat: async (path: string) => {
      log.push(`stat ${path}`)
      return { size: 0, createdAt: new Date(0), modifiedAt: new Date(0) }
    },
  } as unknown as FileSystemAdapter
  return { log, ends, fs: trackPathChanges(inner, {}) }
}

describe('a rename or delete', () => {
  it.each([
    ['remove', (fs: FileSystemAdapter) => fs.remove('n/a.md'), 'remove n/a.md'],
    ['rename', (fs: FileSystemAdapter) => fs.rename('n/a.md', 'n/b.md'), 'rename n/a.md n/b.md'],
    ['folder delete', (fs: FileSystemAdapter) => fs.removeDir('n'), 'removeDir n'],
    ['folder rename', (fs: FileSystemAdapter) => fs.rename('n', 'm'), 'rename n m'],
    ['stat', (fs: FileSystemAdapter) => fs.stat('n/a.md'), 'stat n/a.md'],
  ])('waits for the write ahead of it: %s', async (_name, act, entry) => {
    const { log, ends, fs } = loggingVault()
    void fs.writeTextFile('n/a.md', 'one')
    const done = act(fs)
    await settle()
    expect(log).toEqual([])
    ends[0]()
    await done
    expect(log).toEqual(['write n/a.md', entry])
  })

  it('does not wait for a file whose path only starts the same', async () => {
    const { log, fs } = loggingVault()
    void fs.writeTextFile('notes/a.md', 'one')
    await fs.removeDir('note')
    await fs.remove('notes/a.md.bak')
    expect(log).toEqual(['removeDir note', 'remove notes/a.md.bak'])
  })
})

it('a write that never ends holds up the next for 30 seconds, not for good', async () => {
  vi.useFakeTimers()
  try {
    const { ends, fs } = loggingVault()
    void fs.writeTextFile('a.md', 'lost')
    const next = fs.writeTextFile('a.md', 'two')
    await vi.advanceTimersByTimeAsync(29_000)
    expect(ends).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(ends).toHaveLength(2)
    ends[1]()
    await next
  } finally {
    vi.useRealTimers()
  }
})

describe('sync trashing a file deleted elsewhere', () => {
  /** A small vault whose writes to `n.md` take a moment, like real storage. */
  function vault() {
    const files = new Map([['n.md', { text: 'old', at: 1 }]])
    const inner = {
      type: 'opfs',
      exists: async (path: string) => files.has(path),
      mkdir: async () => {},
      readFile: async (path: string) => new TextEncoder().encode(files.get(path)!.text),
      stat: async (path: string) => ({
        size: files.get(path)!.text.length,
        createdAt: new Date(0),
        modifiedAt: new Date(files.get(path)!.at),
      }),
      writeFile: async (path: string, data: Uint8Array) => {
        files.set(path, { text: new TextDecoder().decode(data), at: 2 })
      },
      writeTextFile: async (path: string, text: string) => {
        await new Promise((r) => setTimeout(r, 20))
        files.set(path, { text, at: 3 })
      },
      remove: async (path: string) => void files.delete(path),
    } as unknown as FileSystemAdapter
    return { files, inner, fs: trackPathChanges(inner, {}) }
  }

  it('moves an untouched file', async () => {
    const { files, fs } = vault()
    const dest = await moveToLocalTrash(fs, 'n.md')
    expect(files.has('n.md')).toBe(false)
    expect(files.get(dest!)?.text).toBe('old')
  })

  it('keeps one being saved meanwhile', async () => {
    const { files, inner, fs } = vault()
    let save: Promise<void> | undefined
    const read = inner.readFile
    inner.readFile = (path) => {
      save ??= fs.writeTextFile('n.md', 'new')
      return read(path)
    }
    expect(await moveToLocalTrash(fs, 'n.md')).toBeNull()
    await save
    expect(files.get('n.md')?.text).toBe('new')
  })
})
