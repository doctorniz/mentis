import { describe, expect, it } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs/types'
import { trackPathChanges } from '@/lib/fs/track'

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
