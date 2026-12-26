// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  createImageResolver,
  encodeMediaSrc,
  findVaultMedia,
  folderOfFile,
  imageCandidates,
  mediaSrc,
  noteAttachmentsDir,
} from '@/core/render/resolve-images'
import { DEFAULT_VAULT_CONFIG } from '@/types/vault'

describe('imageCandidates', () => {
  it('tries the attachment folder first, then the vault path as written', () => {
    expect(imageCandidates('pic.png')).toEqual(['Attachments/pic.png', 'pic.png'])
    expect(imageCandidates('./photos/a%20b.png')).toEqual([
      'Attachments/photos/a b.png',
      'photos/a b.png',
    ])
  })

  it('takes an explicit attachment path as is', () => {
    expect(imageCandidates('Attachments/pic.png')).toEqual(['Attachments/pic.png'])
  })

  it('ignores external URLs and paths that climb out of the vault', () => {
    expect(imageCandidates('https://x.test/a.png')).toEqual([])
    expect(imageCandidates('data:image/png;base64,AAAA')).toEqual([])
    expect(imageCandidates('blob:abc')).toEqual([])
    expect(imageCandidates('../secret.png')).toEqual([])
    expect(imageCandidates('')).toEqual([])
  })
})

describe('imageCandidates in a note', () => {
  const inNote = (src: string, noteDir = 'Work/Trips', assetsDir = 'Attachments') =>
    imageCandidates(src, assetsDir, noteDir)

  it("tries the note's folder, then the attachment folder, then the vault's root", () => {
    expect(inNote('pic.png')).toEqual(['Work/Trips/pic.png', 'Attachments/pic.png', 'pic.png'])
    expect(inNote('./pic.png')).toEqual(inNote('pic.png'))
    expect(inNote('/pic.png')).toEqual(inNote('pic.png'))
  })

  it('keeps links written from the root working', () => {
    expect(inNote('Attachments/pic.png')).toEqual([
      'Work/Trips/Attachments/pic.png',
      'Attachments/pic.png',
    ])
  })

  it('takes a note at the root, without naming a path twice', () => {
    expect(inNote('pic.png', '')).toEqual(['pic.png', 'Attachments/pic.png'])
    expect(inNote('Attachments/pic.png', '')).toEqual(['Attachments/pic.png'])
  })

  it('reads encoded and plain paths alike', () => {
    const paths = ['Work/Trips/My Files/a (1).png', 'My Files/a (1).png']
    expect(inNote('My%20Files/a%20%281%29.png', undefined, 'My Files')).toEqual(paths)
    expect(inNote('My Files/a (1).png', undefined, 'My Files')).toEqual(paths)
    expect(inNote('100%/a.png')[0]).toBe('Work/Trips/100%/a.png')
  })

  it('has none for external links or ones that climb out', () => {
    for (const src of ['https://x.test/a.png', '//x.test/a.png', '#a', 'data:,a', 'blob:a', '']) {
      expect(inNote(src)).toEqual([])
    }
    expect(inNote('../a.png')).toEqual([])
    expect(inNote('b/%2E%2E/a.png')).toEqual([])
  })
})

describe('findVaultMedia', () => {
  const find = (files: string[], src: string, noteDir = 'Work') =>
    findVaultMedia({ exists: async (p: string) => files.includes(p) } as never, src, noteDir)

  it("prefers the file in the note's folder", async () => {
    const both = ['Work/Attachments/a.png', 'Attachments/a.png']
    expect(await find(both, 'Attachments/a.png')).toBe('Work/Attachments/a.png')
    expect(await find(['Attachments/a.png'], 'Attachments/a.png')).toBe('Attachments/a.png')
    expect(await find([], 'Attachments/a.png')).toBeNull()
  })

  it('still finds a file whose own name reads as encoded or as a scheme', async () => {
    expect(await find(['Attachments/a%20b.png'], 'Attachments/a%20b.png')).toBe(
      'Attachments/a%20b.png',
    )
    expect(await find(['Files:mine/a.png'], 'Files:mine/a.png')).toBe('Files:mine/a.png')
  })

  it('never looks outside the vault', async () => {
    expect(await find(['../a.png'], '../a.png')).toBeNull()
  })
})

describe('encodeMediaSrc', () => {
  it('encodes only what a markdown link cannot hold', () => {
    expect(encodeMediaSrc('My Files/a (1).png')).toBe('My%20Files/a%20%281%29.png')
    expect(encodeMediaSrc('Files: mine/a.png')).toBe('Files%3A%20mine/a.png')
    expect(encodeMediaSrc('100% me/a.png')).toBe('100%25%20me/a.png')
    expect(encodeMediaSrc('Attachments/café-1.png')).toBe('Attachments/café-1.png')
  })

  it('does not encode twice, nor touch external links', () => {
    for (const src of [
      'My%20Files/a.png',
      'https://x.test/a_(b).png',
      'data:image/svg+xml,<svg>',
    ]) {
      expect(encodeMediaSrc(src)).toBe(src)
    }
    expect(encodeMediaSrc('My%20Files/a b.png')).toBe('My%20Files/a%20b.png')
  })
})

describe('noteAttachmentsDir', () => {
  const config = { ...DEFAULT_VAULT_CONFIG, attachmentFolder: '/My Files/' }

  it('is Attachments beside a note in a folder, whatever the setting', () => {
    expect(noteAttachmentsDir('Work', config)).toBe('Work/Attachments')
    expect(noteAttachmentsDir('Work/Trips', null)).toBe('Work/Trips/Attachments')
    // Only the whole name counts.
    expect(noteAttachmentsDir('Thoughts on trees', config)).toBe('Thoughts on trees/Attachments')
  })

  it("is the vault's attachment folder at the root, in Thoughts and for templates", () => {
    expect(noteAttachmentsDir('', null)).toBe('Attachments')
    for (const dir of ['', 'Thoughts', 'Thoughts/Old', '_mentis/templates']) {
      expect(noteAttachmentsDir(dir, config)).toBe('My Files')
    }
    const moved = { ...config, thoughtsFolder: 'Ideas', templateFolder: '/Forms' }
    expect(noteAttachmentsDir('Ideas', moved)).toBe('My Files')
    expect(noteAttachmentsDir('Forms', moved)).toBe('My Files')
    expect(noteAttachmentsDir('Thoughts', moved)).toBe('Thoughts/Attachments')
  })
})

describe('mediaSrc', () => {
  it("names a file from the note's folder, else from the root", () => {
    expect(mediaSrc('Work', 'Work/Attachments/a.png')).toBe('Attachments/a.png')
    expect(mediaSrc('Work', 'Workshop/a.png')).toBe('Workshop/a.png')
    expect(mediaSrc('', 'Attachments/a.png')).toBe('Attachments/a.png')
  })

  it('is found again, also once it is written in markdown', async () => {
    for (const [dir, path] of [
      ['Work', 'Work/Attachments/a.png'],
      ['Work', 'Work/Attachments/a%20b (1).png'],
      ['Work', 'Photos: mine/100%/a.png'],
      ['', 'My Files/a b.png'],
    ] as const) {
      const fs = { exists: async (p: string) => p === path } as never
      const src = mediaSrc(dir, path)
      expect(await findVaultMedia(fs, src, dir)).toBe(path)
      expect(await findVaultMedia(fs, encodeMediaSrc(src), dir)).toBe(path)
    }
  })
})

describe('folderOfFile', () => {
  it("is '' at the root", () => {
    expect(folderOfFile('Note.md')).toBe('')
    expect(folderOfFile('Work/Trips/Note.md')).toBe('Work/Trips')
  })
})

describe('createImageResolver', () => {
  const files = new Map<string, Uint8Array>([['Attachments/a.png', new Uint8Array([1])]])
  const fs = {
    exists: async (p: string) => files.has(p),
    readFile: async (p: string) => {
      const f = files.get(p)
      if (!f) throw new Error('missing')
      return f
    },
  } as never

  afterEach(() => vi.restoreAllMocks())

  it('points vault images and Marp backgrounds at blob URLs, once per file', async () => {
    let n = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`)
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const root = document.createElement('div')
    root.innerHTML =
      `<img src="a.png"><img src="Attachments/a.png"><img src="https://x.test/b.png"><img src="missing.png">` +
      `<figure style="background-image:url(&quot;a.png&quot;);"></figure>`
    const resolver = createImageResolver(fs)
    await resolver.resolve(root)

    const srcs = [...root.querySelectorAll('img')].map((i) => i.getAttribute('src'))
    expect(srcs).toEqual(['blob:test/1', 'blob:test/1', 'https://x.test/b.png', 'missing.png'])
    expect(root.querySelector('figure')!.getAttribute('style')).toContain('url("blob:test/1")')
    expect(n).toBe(1)

    resolver.dispose()
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:test/1'))
  })

  it("finds images in the deck's own folder when it is given one", async () => {
    files.set('Talks/Attachments/b.png', new Uint8Array([2]))
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test/b')
    const srcIn = async (folder?: string) => {
      const root = document.createElement('div')
      root.innerHTML = '<img src="Attachments/b.png">'
      await createImageResolver(fs, undefined, folder).resolve(root)
      return root.querySelector('img')!.getAttribute('src')
    }
    expect(await srcIn('Talks')).toBe('blob:test/b')
    expect(await srcIn()).toBe('Attachments/b.png')
  })
})
