// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import matter from 'gray-matter'
import type { FileSystemAdapter } from '@/lib/fs'
import { mediaNoteTitle, savePhoto, saveVoiceNote } from '@/lib/notes/media-notes'
import { useBoardStore } from '@/stores/board'
import { useUiStore } from '@/stores/ui'
import { useVaultStore } from '@/stores/vault'
import { DEFAULT_VAULT_CONFIG } from '@/types/vault'

const reindexed = vi.hoisted(() => [] as string[])
vi.mock('@/lib/search/build-vault-index', () => ({
  isIndexableTextPath: (p: string) => p.endsWith('.md'),
  reindexFilePath: async (_fs: unknown, p: string) => void reindexed.push(p),
  reconcileSoon: () => {},
  reconcileVaultSearchIndex: async () => {},
}))

const texts = new Map<string, string>()
const blobs = new Map<string, Uint8Array>()
const fs = {
  type: 'opfs',
  exists: async (p: string) => p === 'Garden/Beds' || texts.has(p) || blobs.has(p),
  mkdir: async () => {},
  writeTextFile: async (p: string, s: string) => void texts.set(p, s),
  writeFile: async (p: string, b: Uint8Array) => void blobs.set(p, b),
} as unknown as FileSystemAdapter

const photo = () => new File([new Uint8Array([1, 2, 3])], 'image.jpg', { type: 'image/jpeg' })
const only = <T>(it: Iterable<T>): T => {
  const all = [...it]
  expect(all).toHaveLength(1)
  return all[0]!
}

beforeEach(() => {
  texts.clear()
  blobs.clear()
  reindexed.length = 0
  useBoardStore.setState({ items: [], activeItemPath: null, highlightPath: null })
  useVaultStore.setState({ config: { ...DEFAULT_VAULT_CONFIG, attachmentFolder: 'Files: mine' } })
  useUiStore.setState({ activeView: 'tree' })
})

describe('photos and voice notes from the bottom bar', () => {
  it('names a note by local date and time, with nothing a file name cannot hold', () => {
    expect(mediaNoteTitle('Photo', new Date(2026, 0, 5, 9, 7))).toBe('Photo 2026-01-05 09.07')
  })

  it('a photo in a notebook is a note there, its image in Attachments beside it', async () => {
    await savePhoto(fs, 'Garden/Beds', photo())
    const image = only(blobs.keys())
    expect(image).toMatch(/^Garden\/Beds\/Attachments\/image-.+\.jpg$/)
    const [path, raw] = only(texts)
    expect(path).toMatch(/^Garden\/Beds\/Photo .+\.md$/)
    expect(raw).toContain(`](${image.replace('Garden/Beds/', '')})`)
    expect(reindexed).toEqual([path])
    expect(useBoardStore.getState().items).toHaveLength(0)
  })

  it('an unfiled photo, and one that is a thought, use the vault’s attachment folder', async () => {
    for (const folder of ['', null]) {
      texts.clear()
      blobs.clear()
      await savePhoto(fs, folder, photo())
      const image = only(blobs.keys())
      expect(image).toMatch(/^Files: mine\/image-.+\.jpg$/)
      // Encoded, or markdown would not read a path with a space as an image.
      expect(only(texts.values())).toContain(
        `](${image.replace('Files: mine', 'Files%3A%20mine')})`,
      )
    }
  })

  it('a second photo in the same minute does not replace the first', async () => {
    await savePhoto(fs, '', photo())
    await savePhoto(fs, '', photo())
    expect(texts.size).toBe(2)
  })

  it('a voice note in a notebook names its recording from beside it', async () => {
    await saveVoiceNote(fs, 'Garden/Beds', new Uint8Array([9]), 1000, 'audio/mp4')
    const recording = only(blobs.keys())
    expect(recording).toMatch(/^Garden\/Beds\/Attachments\/recording-.+\.mp4$/)
    const [path, raw] = only(texts)
    expect(path).toMatch(/^Garden\/Beds\/Voice note .+\.md$/)
    expect(matter(raw).data.audioPath).toBe(recording.replace('Garden/Beds/', ''))
  })

  it('an unfiled voice note is a note that plays its recording', async () => {
    await saveVoiceNote(fs, '', new Uint8Array([9]), 4200, 'audio/webm;codecs=opus')
    const audioPath = only(blobs.keys())
    expect(audioPath).toMatch(/^Files: mine\/.+\.webm$/)
    const [path, raw] = only(texts)
    expect(path).toMatch(/^Voice note [^/]+\.md$/)
    expect(matter(raw).data).toMatchObject({ type: 'audio', audioPath, audioDuration: 4 })
  })

  it('with no notebook both are thoughts, not opened for editing', async () => {
    await savePhoto(fs, null, photo())
    await saveVoiceNote(fs, null, new Uint8Array([9]), 1000, 'audio/mp4')
    const items = useBoardStore.getState().items
    expect(items).toHaveLength(2)
    expect(items.every((i) => i.path.startsWith('Thoughts/'))).toBe(true)
    expect(useBoardStore.getState().activeItemPath).toBeNull()
  })

  it('goes to Thoughts when its notebook is gone by the time it is taken', async () => {
    await savePhoto(fs, 'Renamed', photo())
    await saveVoiceNote(fs, 'Renamed', new Uint8Array([9]), 1000, 'audio/mp4')
    const paths = [...texts.keys()]
    expect(paths).toHaveLength(2)
    expect(paths.every((p) => p.startsWith('Thoughts/'))).toBe(true)
  })

  it('on Thoughts itself the new one is pointed out', async () => {
    useUiStore.setState({ activeView: 'board' })
    await savePhoto(fs, null, photo())
    const { items, highlightPath } = useBoardStore.getState()
    expect(highlightPath).toBe(items[0]!.path)
  })
})
