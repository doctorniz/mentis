// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { JSONContent } from '@tiptap/core'
import type { FileSystemAdapter } from '@/lib/fs'
import { markdownToTiptapJSON } from '@/lib/editor/markdown-bridge'
import { updateLinksAfterMoves } from '@/lib/links/rename'
import { createWikiLinkResolver } from '@/lib/markdown'
import { extractLinkTargets } from '@/lib/markdown/parse'
import {
  moveVaultFile,
  moveVaultNotes,
  renameVaultFile,
  deletableAttachments,
} from '@/lib/notes/file-actions'
import { mediaReferences, rewriteReferences } from '@/lib/notes/media-refs'
import {
  attachmentsOf,
  carryAttachments,
  carryBatch,
  referencedByOther,
  unsharedAttachments,
} from '@/lib/notes/note-attachments'
import { useVaultStore } from '@/stores/vault'

let files: Map<string, string>
let fs: FileSystemAdapter

// The index as it would be: every note, and the wiki-links in it.
vi.mock('@/lib/search/index', () => ({
  whenSearchIndexOpen: async () => {},
  isSearchIndexOpen: () => true,
  getIndexManifest: async () =>
    [...files.keys()].filter((p) => p.endsWith('.md')).map((path) => ({ path, size: 0, mtime: 0 })),
  getIndexLinks: async () =>
    [...files]
      .filter(([p]) => p.endsWith('.md'))
      .flatMap(([source, text]) => extractLinkTargets(text).map((target) => ({ source, target }))),
  removeSearchDocument: () => {},
  removeSearchDocuments: async () => {},
}))
vi.mock('@/lib/search/build-vault-index', () => ({
  isIndexableTextPath: (p: string) => /\.(md|html)$/.test(p),
  reindexFilePath: async () => {},
  reconcileSoon: () => {},
  reconcileVaultSearchIndex: async () => {},
}))

/** Folders exist through the files in them. */
function memoryFs(): FileSystemAdapter {
  const under = (p: string, dir: string) => p === dir || p.startsWith(`${dir}/`)
  const read = (p: string) => {
    if (!files.has(p)) throw new Error(`Not found: ${p}`)
    return files.get(p)!
  }
  return {
    type: 'opfs',
    exists: async (p: string) => [...files.keys()].some((f) => under(f, p)),
    mkdir: async () => {},
    readTextFile: async (p: string) => read(p),
    writeTextFile: async (p: string, s: string) => void files.set(p, s),
    readdir: async (dir: string) => {
      const prefix = dir ? `${dir}/` : ''
      const inside = [...files.keys()].filter((f) => f.startsWith(prefix))
      return [...new Set(inside.map((f) => f.slice(prefix.length).split('/')[0]!))].map((name) => ({
        name,
        path: prefix + name,
        isDirectory: !files.has(prefix + name),
      }))
    },
    copy: async (from: string, to: string) => void files.set(to, read(from)),
    rename: async (from: string, to: string) => {
      if (![...files.keys()].some((f) => under(f, from))) throw new Error(`Not found: ${from}`)
      files = new Map(
        [...files].map(([p, s]) => [under(p, from) ? to + p.slice(from.length) : p, s]),
      )
    },
    remove: async (p: string) => void files.delete(p),
  } as unknown as FileSystemAdapter
}

const vault = (entries: Record<string, string>) => {
  files = new Map(Object.entries(entries))
}
const paths = () => [...files.keys()].sort()

beforeEach(() => {
  vault({})
  fs = memoryFs()
  useVaultStore.setState({ config: null })
})

const targets = (text: string) => mediaReferences(text).map((r) => [r.kind, r.target])

describe('mediaReferences', () => {
  it('finds pictures, embeds and a recording, with the place of each', () => {
    const text = [
      '---',
      'title: Trip',
      'audioPath: "Attachments/memo.mp3"',
      '---',
      '',
      'A ![photo|400](Attachments/a.png "Title (1)") and [scan](Attachments/b.pdf#page=2).',
      '- item ![](c.png)',
      '- [ ] task ![](d.png)',
      '',
      '![[Attachments/clip.mp4]] and [[Other note#Part|alias]]',
      '',
      '| x | y |',
      '| - | - |',
      '| ![](e.png) | > |',
    ].join('\n')
    expect(targets(text)).toEqual([
      ['audio', 'Attachments/memo.mp3'],
      ['image', 'Attachments/a.png'],
      ['link', 'Attachments/b.pdf'],
      ['image', 'c.png'],
      ['image', 'd.png'],
      ['embed', 'Attachments/clip.mp4'],
      ['wiki', 'Other note'],
      ['image', 'e.png'],
    ])
    for (const r of mediaReferences(text).slice(1)) {
      expect(text.slice(r.start, r.end)).toBe(r.target)
    }
  })

  it('reads whole paths with brackets and spaces, however they are written', () => {
    expect(targets('![](My%20Files/pic%20%281%29.png) x')).toEqual([
      ['image', 'My%20Files/pic%20%281%29.png'],
    ])
    expect(targets('![](Files/pic(1).png)')).toEqual([['image', 'Files/pic(1).png']])
    expect(targets('![](<My Files/pic (1).png>)')).toEqual([['image', 'My Files/pic (1).png']])
    expect(targets('![a](My Files/pic.png)')).toEqual([['image', 'My Files/pic.png']])
    expect(targets('![](Files/pic\\(1\\).png)')).toEqual([['image', 'Files/pic(1).png']])
  })

  it('reads a linked picture, and one whose path is given below', () => {
    expect(targets('[![a](b.png)](c.pdf)\n\n![x][pic]\n\n[pic]: d.png "T"\n')).toEqual([
      ['image', 'b.png'],
      ['link', 'c.pdf'],
      ['image', 'd.png'],
    ])
  })

  it('leaves code alone, even beside the same link', () => {
    const text = '`![](a.png)`\n\n```md\n![](a.png)\n![[b.mp4]]\n```\n\n![](a.png)\n'
    const refs = mediaReferences(text)
    expect(refs).toHaveLength(1)
    expect(refs[0]!.start).toBe(text.lastIndexOf('a.png'))
  })

  it('keeps its place with Windows line endings and HTML', () => {
    const text = '---\r\ntitle: A\r\n---\r\n\r\n<div>\r\n![](a.png)\r\n</div>\r\n\r\n![](b.png)\r\n'
    expect(mediaReferences(text).map((r) => text.slice(r.start, r.end))).toEqual(['a.png', 'b.png'])
  })

  it('finds the pictures and videos the editor shows', () => {
    const text = [
      '![one](Files/pic(1).png) and ![one](b.png "T")',
      '![two](My Files/b.png)',
      '> ![three](c%20d.png)',
      '1. ![four](<Files/e f.png>)',
      '`![no](g.png)`',
      '![[My clips/h.mp4]]',
    ].join('\n\n')
    const shown: string[] = []
    const walk = (node: JSONContent) => {
      if (node.type === 'image' || node.type === 'vaultVideo') shown.push(String(node.attrs!.src))
      node.content?.forEach(walk)
    }
    walk(markdownToTiptapJSON(text))
    const decoded = (s: string) => decodeURIComponent(s)
    expect(shown).toHaveLength(6)
    expect(mediaReferences(text).map((r) => decoded(r.target))).toEqual(shown.map(decoded))
  })
})

describe('rewriteReferences', () => {
  it('changes only the path', () => {
    const text =
      '---\naudioPath: old.mp3\naudioDuration: 3\n---\n![a|400](old.png "T") ![[old.mp4#t|x]] [l](old.pdf#page=2)'
    const next = rewriteReferences(
      text,
      mediaReferences(text).map((r) => [r, `Attachments/new (1).${r.target.split('.')[1]}`]),
    )
    expect(next).toBe(
      '---\naudioPath: "Attachments/new (1).mp3"\naudioDuration: 3\n---\n' +
        '![a|400](Attachments/new%20%281%29.png "T") ![[Attachments/new (1).mp4#t|x]] ' +
        '[l](Attachments/new%20%281%29.pdf#page=2)',
    )
  })

  it('replaces a path folded over two lines', () => {
    const text = '---\naudioPath: >-\n  My\n  memo.mp3\ntitle: A\n---\n'
    const [ref] = mediaReferences(text)
    expect(ref!.target).toBe('My memo.mp3')
    expect(rewriteReferences(text, [[ref!, 'b.mp3']])).toBe(
      '---\naudioPath: "b.mp3"\ntitle: A\n---\n',
    )
  })
})

describe('attachmentsOf', () => {
  it('has each attachment that exists once, of every kind', async () => {
    vault({
      'Work/Trip.md':
        '---\naudioPath: Attachments/memo.mp3\n---\n![](Attachments/pic%20%281%29.png) ![](Attachments/pic%20%281%29.png)\n' +
        '![[clip.mp4]] ![](gone.png) ![](https://x.test/a.png) [[Trip]] ![](Photos/own.png)',
      'Attachments/memo.mp3': '',
      'Attachments/clip.mp4': '',
      'Work/Attachments/pic (1).png': '',
      'Photos/own.png': '',
    })
    // A picture in a folder of the user's own is not an attachment.
    expect(await attachmentsOf(fs, 'Work/Trip.md')).toEqual([
      'Attachments/memo.mp3',
      'Work/Attachments/pic (1).png',
      'Attachments/clip.mp4',
    ])
  })
})

describe('referencedByOther', () => {
  const used = () => referencedByOther(fs, 'Attachments/pic (1).png', 'A.md')

  it('sees a use however it is written, wherever it is', async () => {
    for (const [path, text] of [
      ['Work/B.md', '![](Attachments/pic%20%281%29.png)'],
      ['Work/B.md', '![](<pic (1).png>)'],
      ['Work/B.md', '![[pic (1).png]]'],
      ['Work/B.md', '[see](Attachments/pic%20%281%29.png)'],
      ['Work/page.html', '<img src="../Attachments/pic (1).png">'],
      ['_mentis/templates/T.md', '![](Attachments/pic%20%281%29.png)'],
    ] as const) {
      vault({ 'A.md': '![](Attachments/pic%20%281%29.png)', 'Attachments/pic (1).png': '' })
      expect(await used()).toBe(false)
      files.set(path, text)
      expect(await used(), text).toBe(true)
    }
  })

  it("is not fooled by another folder's file of the same name, or by code", async () => {
    vault({
      'A.md': '![](Attachments/pic%20%281%29.png)',
      'Attachments/pic (1).png': '',
      'Work/Attachments/pic (1).png': '',
      'Work/B.md': '![](Attachments/pic%20%281%29.png)',
      'C.md': '`![](Attachments/pic%20%281%29.png)`',
    })
    expect(await used()).toBe(false)
    expect(await unsharedAttachments(fs, ['A.md'])).toEqual(['Attachments/pic (1).png'])
  })
})

describe('deletableAttachments', () => {
  it('offers what only the deleted notes use', async () => {
    vault({
      'A.md': '![](Attachments/a.png) ![](Attachments/both.png) ![](Attachments/other.png)',
      'B.md': '![](Attachments/both.png)',
      'C.md': '![](Attachments/other.png)',
      'Attachments/a.png': '',
      'Attachments/both.png': '',
      'Attachments/other.png': '',
    })
    expect(await deletableAttachments(fs, ['A.md'])).toEqual(['Attachments/a.png'])
    expect(await deletableAttachments(fs, ['A.md', 'B.md'])).toEqual([
      'Attachments/a.png',
      'Attachments/both.png',
    ])
    expect(await deletableAttachments(fs, ['Attachments/a.png'])).toEqual([])
  })
})

describe('moving a note', () => {
  it('takes its attachments along and rewrites every kind of link', async () => {
    vault({
      'Home/Trip.md':
        '---\naudioPath: Attachments/memo.mp3\n---\n![a|400](Attachments/pic%201.png "T")\n![[Attachments/my clip.mp4]]\n![](https://x.test/a.png)\n',
      'Attachments/memo.mp3': 'memo',
      'Home/Attachments/pic 1.png': 'pic',
      'Attachments/my clip.mp4': 'clip',
    })
    await moveVaultFile(fs, 'Home/Trip.md', 'Work')
    expect(paths()).toEqual([
      'Work/Attachments/memo.mp3',
      'Work/Attachments/my clip.mp4',
      'Work/Attachments/pic 1.png',
      'Work/Trip.md',
    ])
    // The links already say `Attachments/…`, which is now the new folder's.
    expect(files.get('Work/Trip.md')).toBe(
      '---\naudioPath: Attachments/memo.mp3\n---\n![a|400](Attachments/pic%201.png "T")\n![[Attachments/my clip.mp4]]\n![](https://x.test/a.png)\n',
    )
  })

  it('copies a file another note uses, and numbers a name that is taken', async () => {
    vault({
      'Home/A.md': '![](Attachments/pic.png) ![](own.png)',
      'Home/B.md': '![](Attachments/pic.png)',
      'Home/Attachments/pic.png': 'shared',
      'Attachments/own.png': 'own',
      'Work/Attachments/pic.png': 'something else',
    })
    await moveVaultFile(fs, 'Home/A.md', 'Work')
    expect(files.get('Work/A.md')).toBe('![](Attachments/pic%202.png) ![](Attachments/own.png)')
    expect(files.get('Work/Attachments/pic 2.png')).toBe('shared')
    expect(files.get('Work/Attachments/pic.png')).toBe('something else')
    expect(files.get('Home/Attachments/pic.png')).toBe('shared')
    expect(files.has('Attachments/own.png')).toBe(false)
  })

  it('uses the one attachment folder for the root and for Thoughts', async () => {
    useVaultStore.setState({ config: { attachmentFolder: 'Media' } as never })
    vault({ 'Home/A.md': '![](Attachments/pic.png)', 'Home/Attachments/pic.png': '' })
    await moveVaultFile(fs, 'Home/A.md', '')
    expect(paths()).toEqual(['A.md', 'Media/pic.png'])
    expect(files.get('A.md')).toBe('![](Media/pic.png)')
    await moveVaultFile(fs, 'A.md', 'Thoughts')
    expect(paths()).toEqual(['Media/pic.png', 'Thoughts/A.md'])
    expect(files.get('Thoughts/A.md')).toBe('![](Media/pic.png)')
    // And for templates: notes made from one are in other folders.
    await moveVaultFile(fs, 'Thoughts/A.md', '_mentis/templates')
    expect(paths()).toEqual(['Media/pic.png', '_mentis/templates/A.md'])
  })

  it("leaves a picture in the user's own folder, and keeps the link to it", async () => {
    vault({
      'Home/A.md': '![](Photos/a.png) ![](Pictures/b.png)',
      'Home/Photos/a.png': '',
      'Pictures/b.png': '',
    })
    await moveVaultFile(fs, 'Home/A.md', 'Work')
    expect(paths()).toEqual(['Home/Photos/a.png', 'Pictures/b.png', 'Work/A.md'])
    expect(files.get('Work/A.md')).toBe('![](Home/Photos/a.png) ![](Pictures/b.png)')
  })

  it('puts everything back when the note cannot be moved', async () => {
    const before = {
      'Home/A.md': '![](Attachments/a.png) ![](Attachments/b.png)',
      'Home/B.md': '![](Attachments/b.png)',
      'Home/Attachments/a.png': 'a',
      'Home/Attachments/b.png': 'b',
    }
    vault(before)
    const write = vi.spyOn(fs, 'readTextFile')
    write.mockImplementation(async (p) => {
      if (p === 'Work/A.md') throw new Error('Disk full')
      return files.get(p)!
    })
    await expect(moveVaultFile(fs, 'Home/A.md', 'Work')).rejects.toThrow('Disk full')
    expect(Object.fromEntries(files)).toEqual(before)
  })

  it('copies when it cannot tell whether another note uses the file', async () => {
    vault({ 'A.md': '![](a.png)', 'Attachments/a.png': '', 'B.md': 'unreadable' })
    const read = fs.readTextFile
    fs.readTextFile = async (p) => {
      if (p === 'B.md') throw new Error('No access')
      return read(p)
    }
    expect((await carryAttachments(fs, 'A.md', 'Work/A.md')).moves).toEqual([])
    expect(paths()).toContain('Attachments/a.png')
    expect(paths()).toContain('Work/Attachments/a.png')
  })
})

describe('moving notes together', () => {
  const both = '![](Attachments/photo.png)'

  it('moves a photo they share once', async () => {
    vault({ 'Home/A.md': both, 'Home/B.md': both, 'Home/Attachments/photo.png': 'photo' })
    await moveVaultNotes(fs, ['Home/A.md', 'Home/B.md'], 'Work')
    expect(Object.fromEntries(files)).toEqual({
      'Work/A.md': both,
      'Work/B.md': both,
      'Work/Attachments/photo.png': 'photo',
    })
  })

  it('writes the links of each for a name that was taken, plain links too', async () => {
    vault({
      'Home/A.md': '[see](Attachments/photo.png)',
      'Home/B.md': both,
      'Home/Attachments/photo.png': 'photo',
      'Work/Attachments/photo.png': 'another',
    })
    await moveVaultNotes(fs, ['Home/A.md', 'Home/B.md'], 'Work')
    expect(Object.fromEntries(files)).toEqual({
      'Work/A.md': '[see](Attachments/photo%202.png)',
      'Work/B.md': '![](Attachments/photo%202.png)',
      'Work/Attachments/photo.png': 'another',
      'Work/Attachments/photo 2.png': 'photo',
    })
  })

  it('copies once a photo that a note left behind uses', async () => {
    vault({
      'Home/A.md': both,
      'Home/B.md': both,
      'Home/C.md': both,
      'Home/Attachments/photo.png': 'photo',
    })
    await moveVaultNotes(fs, ['Home/A.md', 'Home/B.md'], 'Work')
    expect(Object.fromEntries(files)).toEqual({
      'Home/C.md': both,
      'Home/Attachments/photo.png': 'photo',
      'Work/A.md': both,
      'Work/B.md': both,
      'Work/Attachments/photo.png': 'photo',
    })
  })

  it('copies when only one of the two that share it moves', async () => {
    vault({ 'Home/A.md': both, 'Home/B.md': both, 'Home/Attachments/photo.png': 'photo' })
    await moveVaultNotes(fs, ['Home/A.md'], 'Work')
    expect(Object.fromEntries(files)).toEqual({
      'Home/B.md': both,
      'Home/Attachments/photo.png': 'photo',
      'Work/A.md': both,
      'Work/Attachments/photo.png': 'photo',
    })
  })

  it('keeps apart different photos of the same name', async () => {
    vault({
      'Home/A.md': both,
      'Trips/B.md': both,
      'Home/Attachments/photo.png': 'home',
      'Trips/Attachments/photo.png': 'trips',
    })
    await moveVaultNotes(fs, ['Home/A.md', 'Trips/B.md'], 'Work')
    expect(Object.fromEntries(files)).toEqual({
      'Work/A.md': both,
      'Work/B.md': '![](Attachments/photo%202.png)',
      'Work/Attachments/photo.png': 'home',
      'Work/Attachments/photo 2.png': 'trips',
    })
  })

  it('moves once a photo they name in different case, where case does not count', async () => {
    vault({
      'Home/A.md': both,
      'Home/B.md': '![](Attachments/Photo.png)',
      'Home/Attachments/photo.png': 'photo',
    })
    const { exists } = fs
    fs.exists = async (p) =>
      (await exists(p)) || paths().some((f) => f.toLowerCase() === p.toLowerCase())
    await moveVaultNotes(fs, ['Home/A.md', 'Home/B.md'], 'Work')
    expect(paths()).toEqual(['Work/A.md', 'Work/Attachments/photo.png', 'Work/B.md'])
  })

  it('undo puts back what moved and removes what was copied, once', async () => {
    const before = {
      'Home/A.md': `${both} ![](Attachments/a.png)`,
      'Home/B.md': both,
      'Home/C.md': '![](Attachments/a.png)',
      'Home/Attachments/photo.png': 'photo',
      'Home/Attachments/a.png': 'a',
    }
    vault(before)
    const [a, b] = await carryBatch(fs, ['Home/A.md', 'Home/B.md'], 'Work')
    expect(a!.moves).toEqual([['Home/Attachments/photo.png', 'Work/Attachments/photo.png']])
    expect(b!.moves).toEqual(a!.moves)
    expect(files.has('Work/Attachments/a.png')).toBe(true)
    await b!.undo()
    expect(Object.fromEntries(files)).toEqual(before)
    await a!.undo()
    expect(Object.fromEntries(files)).toEqual(before)
  })

  it('puts everything back when an attachment cannot be moved', async () => {
    const before = {
      'Home/A.md': both,
      'Home/B.md': '![](Attachments/b.png)',
      'Home/Attachments/photo.png': 'photo',
      'Home/Attachments/b.png': 'b',
    }
    vault(before)
    const { rename } = fs
    fs.rename = async (from, to) => {
      if (from.endsWith('/b.png')) throw new Error('Disk full')
      return rename(from, to)
    }
    await expect(moveVaultNotes(fs, ['Home/A.md', 'Home/B.md'], 'Work')).rejects.toThrow(
      'Disk full',
    )
    expect(Object.fromEntries(files)).toEqual(before)
  })

  it('leaves every note its attachments when one of them cannot be moved', async () => {
    const a = `${both} ![](Attachments/a.png)`
    const b = `${both} ![](Attachments/b.png) ![](Attachments/kept.png)`
    const c = '![](Attachments/c.png) [a](Attachments/a.png)'
    vault({
      'Home/A.md': a,
      'Home/B.md': b,
      'Home/C.md': c,
      'Home/D.md': '![](Attachments/kept.png)',
      'Home/Attachments/photo.png': 'photo',
      'Home/Attachments/a.png': 'a',
      'Home/Attachments/b.png': 'b',
      'Home/Attachments/c.png': 'c',
      'Home/Attachments/kept.png': 'kept',
    })
    const read = fs.readTextFile
    fs.readTextFile = async (p) => {
      if (p === 'Work/B.md') throw new Error('Disk full')
      return read(p)
    }
    await expect(
      moveVaultNotes(fs, ['Home/A.md', 'Home/B.md', 'Home/C.md'], 'Work'),
    ).rejects.toThrow('Disk full')
    // A arrived with its files; what B and C also use is in both places.
    expect(Object.fromEntries(files)).toEqual({
      'Work/A.md': a,
      'Work/Attachments/photo.png': 'photo',
      'Work/Attachments/a.png': 'a',
      'Home/B.md': b,
      'Home/C.md': c,
      'Home/D.md': '![](Attachments/kept.png)',
      'Home/Attachments/photo.png': 'photo',
      'Home/Attachments/a.png': 'a',
      'Home/Attachments/b.png': 'b',
      'Home/Attachments/c.png': 'c',
      'Home/Attachments/kept.png': 'kept',
    })
  })
})

describe('renaming', () => {
  it('a note leaves its text and attachments as they are', async () => {
    vault({ 'Home/A.md': '![](Attachments/a.png)', 'Home/Attachments/a.png': '' })
    await renameVaultFile(fs, 'Home/A.md', 'B')
    expect(Object.fromEntries(files)).toEqual({
      'Home/B.md': '![](Attachments/a.png)',
      'Home/Attachments/a.png': '',
    })
  })

  describe.each([['where case counts'], ['where case does not count']])(
    'only the case, %s',
    (on) => {
      beforeEach(() => {
        if (on === 'where case counts') return
        const { exists, readTextFile, rename } = fs
        const onDisk = (p: string) => paths().find((f) => f.toLowerCase() === p.toLowerCase())
        fs.exists = async (p) => onDisk(p) !== undefined || exists(p)
        fs.readTextFile = async (p) => readTextFile(onDisk(p) ?? p)
        fs.rename = async (from, to) => {
          if (onDisk(to)) throw new Error('taken')
          return rename(onDisk(from) ?? from, to)
        }
      })

      it('renames the note, and links to it find it as they are written', async () => {
        const links = '[[Plan]] [[Home/Plan#Part|it]] ![[plan]]'
        vault({ 'Home/Plan.md': 'Plan [[Plan]]', 'Work/B.md': links })
        expect(await renameVaultFile(fs, 'Home/Plan.md', 'PLAN')).toBe('Home/PLAN.md')
        expect(await updateLinksAfterMoves(fs, [['Home/Plan.md', 'Home/PLAN.md']])).toBe(0)
        expect(Object.fromEntries(files)).toEqual({
          'Home/PLAN.md': 'Plan [[Plan]]',
          'Work/B.md': links,
        })
        const resolve = createWikiLinkResolver(paths())
        for (const link of ['Plan', 'Home/Plan', 'plan']) expect(resolve(link)).toBe('Home/PLAN.md')
      })

      it('renames a picture, and links to it by path follow', async () => {
        vault({ 'Home/A.md': '![](Attachments/pic.png)', 'Home/Attachments/pic.png': 'pic' })
        await renameVaultFile(fs, 'Home/Attachments/pic.png', 'Pic')
        await vi.waitFor(() =>
          expect(Object.fromEntries(files)).toEqual({
            'Home/A.md': '![](Attachments/Pic.png)',
            'Home/Attachments/Pic.png': 'pic',
          }),
        )
      })
    },
  )

  it('a note never takes the name of another that differs only in case', async () => {
    vault({ 'Plan.md': 'one', 'PLAN.md': 'another, where case counts' })
    await expect(renameVaultFile(fs, 'Plan.md', 'PLAN')).rejects.toThrow('already exists')
    expect(Object.fromEntries(files)).toEqual({
      'Plan.md': 'one',
      'PLAN.md': 'another, where case counts',
    })
  })

  it('a picture is followed by the links to it, and only those', async () => {
    vault({
      'Home/A.md': '![a|40](Attachments/pic.png) ![[Attachments/pic.png]]',
      'Work/B.md': '![](Home/Attachments/pic.png)',
      // Its own file of the same name.
      'Work/C.md': '![](Attachments/pic.png) ![[Attachments/pic.png]]',
      'Work/Attachments/pic.png': '',
      'Home/Attachments/my beach.png': '',
    })
    expect(
      await updateLinksAfterMoves(fs, [
        ['Home/Attachments/pic.png', 'Home/Attachments/my beach.png'],
      ]),
    ).toBe(2)
    expect(files.get('Home/A.md')).toBe(
      '![a|40](Attachments/my%20beach.png) ![[Attachments/my beach.png]]',
    )
    expect(files.get('Work/B.md')).toBe('![](Home/Attachments/my%20beach.png)')
    expect(files.get('Work/C.md')).toBe('![](Attachments/pic.png) ![[Attachments/pic.png]]')
  })

  it('a folder is followed from outside it, and inside it nothing changes', async () => {
    const inside = '---\naudioPath: Attachments/m.mp3\n---\n![](Attachments/pic.png)'
    vault({
      'New/A.md': inside,
      'New/Attachments/pic.png': '',
      'New/Attachments/m.mp3': '',
      'B.md': '---\naudioPath: Old/Attachments/m.mp3\n---\n![](Old/Attachments/pic.png)',
    })
    await updateLinksAfterMoves(fs, [
      ['Old/A.md', 'New/A.md'],
      ['Old/Attachments/pic.png', 'New/Attachments/pic.png'],
      ['Old/Attachments/m.mp3', 'New/Attachments/m.mp3'],
    ])
    expect(files.get('New/A.md')).toBe(inside)
    expect(files.get('B.md')).toBe(
      '---\naudioPath: "New/Attachments/m.mp3"\n---\n![](New/Attachments/pic.png)',
    )
  })
})
