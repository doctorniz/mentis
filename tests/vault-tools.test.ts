// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyProposal } from '@/lib/chat/vault-proposals'
import { MAX_READS, MAX_TOOL_ROUNDS, proposalHistory, startToolTurn } from '@/lib/chat/vault-tools'
import { parseNote } from '@/lib/markdown'
import { useEditorStore } from '@/stores/editor'
import type { PassageHit } from '@/core/index/protocol'
import type { ToolProposal } from '@/types/chat'
import { memoryVault } from './fixtures/memory-vault'

const index = vi.hoisted(() => ({
  passages: [] as unknown[],
  children: null as unknown,
  reindexed: [] as string[],
}))
vi.mock('@/lib/search/index', () => ({
  isSearchIndexOpen: () => false,
  removeSearchDocument: () => {},
  removeSearchDocuments: async () => {},
  searchPassages: async () => index.passages,
  getTreeChildren: async () => index.children,
}))
vi.mock('@/lib/search/build-vault-index', () => ({
  isIndexableTextPath: (p: string) => p.endsWith('.md'),
  reindexFilePath: async (_fs: unknown, p: string) => void index.reindexed.push(p),
  reconcileSoon: () => {},
  reconcileVaultSearchIndex: async () => {},
}))
vi.mock('@/lib/links/rename', () => ({
  updateLinksAfterRename: async () => {},
  updateLinksAfterMoves: async () => {},
}))

const SOUP = `---
title: Soup
created: '2026-01-02T03:04:05.000Z'
chatAssetId: 11111111-2222-3333-4444-555555555555
tags:
  - food
servings: 4
---
# Soup

Add salt. Add salt twice.

Boil.
`

let vault: ReturnType<typeof memoryVault>
let turn: ReturnType<typeof startToolTurn>

beforeEach(() => {
  vault = memoryVault({
    'Recipes/Soup.md': SOUP,
    'Recipes/Bread.md': 'flour',
    'Recipes/Scan.pdf': 'pdf',
    'Travel/Lisbon.md': 'sun',
    'Plan.kan.md': '---\nkanban-plugin: basic\n---\n## Todo\n',
    '_mentis/config.json': '{}',
  })
  turn = startToolTurn(vault.fs, { maxContextChars: 40_000 })
  Object.assign(index, { passages: [], children: null, reindexed: [] })
  useEditorStore.setState({ tabs: [], activeTabId: null })
})

const live = new AbortController().signal
const text = (path: string) => vault.files.get(path)!

async function call(name: string, args: unknown) {
  const { results } = await turn.answer([{ id: 'c', name, arguments: args }], live)
  return JSON.parse(results[0]!.content)
}

/** Call a tool that proposes; the proposal it made. */
async function propose(name: string, args: unknown): Promise<ToolProposal> {
  const result = await call(name, args)
  expect(result).toEqual({ status: expect.stringContaining('Do not claim it is done') })
  return turn.proposals.at(-1)!
}

/** Call a tool that should refuse; why it did. Nothing is proposed. */
async function refusal(name: string, args: unknown): Promise<string> {
  const before = turn.proposals.length
  const result = await call(name, args)
  expect(turn.proposals).toHaveLength(before)
  return result.error
}

describe('reading', () => {
  it('searches, a few files at most, with capped excerpts', async () => {
    const hit = (path: string, seq: number): PassageHit => ({
      path,
      title: path,
      type: 'markdown',
      seq,
      text: 'salt '.repeat(1000),
      score: 1,
      queryTerms: ['salt'],
    })
    index.passages = Array.from({ length: 20 }, (_, i) => hit(`N${i}.md`, 0))
    const { results } = await call('search_vault', { query: 'salt', limit: 99 })
    expect(results).toHaveLength(12)
    expect(results[0].excerpt.length).toBeLessThan(900)
    expect((await call('search_vault', { query: 'salt' })).results).toHaveLength(6)
    expect(await refusal('search_vault', { query: ' ' })).toMatch(/empty/)
  })

  it('reads a note without its frontmatter, and says when it cut it', async () => {
    expect(await call('read_note', { path: 'recipes/soup.md' })).toEqual({
      path: 'Recipes/Soup.md',
      title: 'Soup',
      content: expect.stringMatching(/^# Soup/),
    })
    vault.seed('Long.md', 'x'.repeat(5000))
    turn = startToolTurn(vault.fs, { maxContextChars: 1000 })
    const long = await call('read_note', { path: 'Long.md' })
    expect(long.truncated).toBe(true)
    expect(long.content).toHaveLength(1000)
  })

  it.each([
    ['Recipes/Scan.pdf', /Only .md notes/],
    ['Recipes/Nothing.md', /no file/],
    ['Recipes', /no file/],
    ['../secrets.md', /Not a path/],
    ['Recipes/../../x.md', /Not a path/],
    ['C:\\x.md', /Not a path/],
    ['.git/x.md', /Not a path/],
    ['_mentis/config.json', /belongs to the app/],
    ['_MENTIS/x.md', /belongs to the app/],
    ['Recipes/_config.md', /belongs to the app/],
    [7, /must be a string/],
  ])('refuses to read %s', async (path, why) => {
    expect(await refusal('read_note', { path })).toMatch(why)
  })

  it('lists a folder from the index, else the disk, without the app’s own', async () => {
    const names = async (args: unknown) =>
      (await call('list_folder', args)).entries.map((e: { name: string }) => e.name)
    expect(await names({})).toEqual(['Recipes', 'Travel', 'Plan.kan.md'])
    index.children = [{ name: 'Soup.md', path: 'Recipes/Soup.md', isDirectory: false }]
    expect(await names({ path: 'Recipes' })).toEqual(['Soup.md'])
    expect(await refusal('list_folder', { path: 'Nowhere' })).toMatch(/no folder/)
  })

  it('shows a note’s own fields, not the app’s', async () => {
    expect(await call('note_metadata', { path: 'Recipes/Soup.md' })).toEqual({
      path: 'Recipes/Soup.md',
      title: 'Soup',
      created: '2026-01-02T03:04:05.000Z',
      tags: ['food'],
      servings: 4,
    })
  })

  it('refuses a tool there is none of, and arguments that are not an object', async () => {
    expect(await refusal('constructor', {})).toMatch(/no tool/)
    expect(await refusal('read_note', null)).toMatch(/must be an object/)
  })
})

describe('proposing changes nothing', () => {
  it('whatever is proposed', async () => {
    const calls = Object.entries({
      create_note: { folder: 'New', title: 'A', content: 'b' },
      edit_note: { path: 'Recipes/Soup.md', mode: 'append', text: 'Serve.' },
      move_notes: { paths: ['Recipes/Bread.md'], toFolder: 'Baking' },
      create_folder: { name: 'Empty' },
      rename_file: { path: 'Recipes/Bread.md', newName: 'Loaf' },
      rename_folder: { path: 'Travel', newName: 'Trips' },
      delete_paths: { paths: ['Travel'] },
    }).map(([name, args]) => ({ id: name, name, arguments: args }))
    await turn.answer(calls, live)
    expect(turn.proposals.map((p) => p.status)).toEqual(Array(7).fill('pending'))
    expect(vault.changes()).toEqual([])
  })
})

describe('creating a note', () => {
  it('makes the folder, the frontmatter and the note, and indexes it', async () => {
    const p = await propose('create_note', {
      folder: 'Recipes/Soups',
      title: 'What: "broth"?',
      content: 'Simmer.',
      tags: ['#food', 'food', 'slow'],
    })
    expect(p).toMatchObject({
      path: 'Recipes/Soups/What broth.md',
      createFolders: ['Recipes/Soups'],
      tags: ['food', 'slow'],
    })
    const done = await applyProposal(vault.fs, p)
    expect(done).toMatchObject({
      status: 'applied',
      result: { finalPath: 'Recipes/Soups/What broth.md' },
    })
    const note = parseNote('', text('Recipes/Soups/What broth.md'))
    expect(note.frontmatter).toEqual({
      title: 'What broth',
      tags: ['food', 'slow'],
      created: expect.any(String),
      modified: expect.any(String),
    })
    expect(note.content.trim()).toBe('Simmer.')
    expect(index.reindexed).toEqual(['Recipes/Soups/What broth.md'])
    expect(useEditorStore.getState().tabs).toEqual([])
  })

  it('takes the next free name when the one shown was taken meanwhile', async () => {
    const p = await propose('create_note', { folder: '', title: 'Idea', content: 'mine' })
    expect(p).toMatchObject({ path: 'Idea.md' })
    vault.seed('Idea.md', 'theirs')
    expect((await applyProposal(vault.fs, p)).result?.finalPath).toBe('Idea 2.md')
    expect(text('Idea.md')).toBe('theirs')
  })

  it.each([
    [{ folder: '_mentis', title: 'A', content: '' }, /belongs to the app/],
    [{ folder: '../up', title: 'A', content: '' }, /Not a path/],
    [{ folder: 'Recipes/_x', title: 'A', content: '' }, /cannot start with/],
    [{ folder: 'What?', title: 'A', content: '' }, /cannot have that name/],
    [{ folder: 'Recipes/Soup.md', title: 'A', content: '' }, /is a file/],
    [{ folder: '', title: '???', content: '' }, /nothing a file/],
    [{ folder: '', title: '.hidden', content: '' }, /Not a path/],
    [{ folder: '', title: '_config', content: '' }, /belongs to the app/],
    [{ folder: '', title: 'Board.kan', content: '' }, /plain note/],
    [{ folder: '', title: 'A', content: '---\nchatAssetId: x\n---\nhi' }, /frontmatter/],
    [{ folder: '', title: 'A' }, /"content" must be/],
  ])('refuses %j', async (args, why) => {
    expect(await refusal('create_note', args)).toMatch(why)
  })
})

describe('editing a note', () => {
  const SOUP_PATH = 'Recipes/Soup.md'
  const edit = (args: object) => propose('edit_note', { path: SOUP_PATH, ...args })

  it('appends, replaces and rewrites, keeping every frontmatter key', async () => {
    const before = parseNote('', SOUP).frontmatter
    for (const [args, body] of [
      [{ mode: 'append', text: 'Serve.' }, /twice\.\n\nBoil\.\n\nServe\.\n$/],
      [
        { mode: 'replace', find: 'Boil.', replacement: "Simmer $& $1 '." },
        /\n\nSimmer \$& \$1 '\./,
      ],
      [{ mode: 'rewrite', content: 'All new' }, /^All new\n$/],
    ] as const) {
      vault.seed(SOUP_PATH, SOUP)
      turn = startToolTurn(vault.fs, { maxContextChars: 40_000 })
      const done = await applyProposal(vault.fs, await edit(args))
      expect(done.status).toBe('applied')
      const after = parseNote('', text(SOUP_PATH))
      expect(after.content).toMatch(body)
      expect(after.frontmatter).toEqual({ ...before, modified: expect.any(String) })
    }
  })

  it('matches text across Windows line ends, and keeps them', async () => {
    vault.seed('Win.md', 'one\r\ntwo\r\nthree')
    const args = { path: 'Win.md', mode: 'replace', find: 'one\ntwo', replacement: '1\n2' }
    await applyProposal(vault.fs, await propose('edit_note', args))
    expect(text('Win.md')).toContain('1\r\n2\r\nthree')
  })

  it.each([
    [{ mode: 'replace', find: 'Fry.', replacement: '' }, /not in the note/],
    [{ mode: 'replace', find: 'Add salt', replacement: '' }, /more than once/],
    [{ mode: 'replace', find: 'Boil.', replacement: 'Boil.' }, /changes nothing/],
    [{ mode: 'replace', find: 'Boil.' }, /"replacement" must be/],
    [{ mode: 'rewrite', content: '---\na: 1\n---\n' }, /frontmatter/],
    [{ mode: 'tidy' }, /"mode" must be/],
  ])('refuses %j', async (args, why) => {
    expect(await refusal('edit_note', { path: SOUP_PATH, ...args })).toMatch(why)
  })

  it('refuses boards, files that are not notes, and frontmatter it cannot read', async () => {
    const append = { mode: 'append', text: 'x' }
    expect(await refusal('edit_note', { path: 'Plan.kan.md', ...append })).toMatch(/plain notes/)
    expect(await refusal('edit_note', { path: 'Recipes/Scan.pdf', ...append })).toMatch(/Only .md/)
    vault.seed('Bad.md', '---\na: [1\n---\nbody')
    // Twice: the parser only throws the first time it meets a text.
    for (let i = 0; i < 2; i++) {
      expect(await refusal('edit_note', { path: 'Bad.md', ...append })).toMatch(/cannot be read/)
    }
  })

  it('allows one edit to a note in a turn: a second could never be applied', async () => {
    await edit({ mode: 'append', text: 'a' })
    expect(await refusal('edit_note', { path: SOUP_PATH, mode: 'append', text: 'b' })).toMatch(
      /already has an edit/,
    )
  })

  it('leaves a note alone that changed since, but not for its frontmatter', async () => {
    const p = await edit({ mode: 'append', text: 'x' })
    const changed = SOUP.replace('Boil.', 'Boil well.')
    vault.seed(SOUP_PATH, changed)
    expect((await applyProposal(vault.fs, p)).error).toMatch(/has changed since/)
    expect(text(SOUP_PATH)).toBe(changed)

    vault.seed(SOUP_PATH, SOUP.replace('servings: 4', 'servings: 6'))
    expect((await applyProposal(vault.fs, p)).status).toBe('applied')
    expect(parseNote('', text(SOUP_PATH)).frontmatter.servings).toBe(6)
  })

  it('waits for an open editor to save, and refuses where it does not', async () => {
    const p = await edit({ mode: 'append', text: 'x' })
    const tab = { id: 't', path: SOUP_PATH, type: 'markdown', title: 'Soup', isDirty: true }
    useEditorStore.setState({ tabs: [tab], activeTabId: 't' })
    vi.useFakeTimers()
    try {
      const applying = applyProposal(vault.fs, p)
      await vi.advanceTimersByTimeAsync(3500)
      expect((await applying).error).toMatch(/unsaved changes/)
    } finally {
      vi.useRealTimers()
    }
    expect(vault.changes()).toEqual([])

    const again = applyProposal(vault.fs, p)
    setTimeout(() => useEditorStore.getState().markDirty('t', false), 10)
    expect((await again).status).toBe('applied')
  })
})

describe('moving notes', () => {
  it('makes the folder and moves them into it', async () => {
    const p = await propose('move_notes', {
      paths: ['Recipes/Soup.md', 'Recipes/Bread.md', 'Recipes/Bread.md'],
      toFolder: 'Food/Warm',
    })
    expect(p).toMatchObject({
      paths: ['Recipes/Soup.md', 'Recipes/Bread.md'],
      createFolders: ['Food', 'Food/Warm'],
    })
    expect(await applyProposal(vault.fs, p)).toEqual({
      status: 'applied',
      result: { message: 'Moved 2 notes to Food/Warm' },
    })
    expect(text('Food/Warm/Bread.md')).toBe('flour')
    expect(vault.files.has('Recipes/Soup.md')).toBe(false)
  })

  it('lists names already taken, and moves the rest before it stops at them', async () => {
    vault.seed('Travel/Soup.md', 'another soup')
    const p = await propose('move_notes', {
      paths: ['Recipes/Soup.md', 'Recipes/Bread.md'],
      toFolder: 'Travel',
    })
    expect(p).toMatchObject({ collisions: ['Recipes/Soup.md'] })
    expect(await applyProposal(vault.fs, p)).toEqual({
      status: 'error',
      error: expect.stringContaining('already there'),
      result: { message: 'Moved 1 of 2 notes to Travel' },
    })
    expect(text('Travel/Bread.md')).toBe('flour')
    expect(text('Travel/Soup.md')).toBe('another soup')
    expect(text('Recipes/Soup.md')).toBe(SOUP)
  })

  it('moves none when one is gone', async () => {
    const paths = ['Recipes/Soup.md', 'Recipes/Bread.md']
    const p = await propose('move_notes', { paths, toFolder: 'Food' })
    vault.files.delete('Recipes/Bread.md')
    expect((await applyProposal(vault.fs, p)).error).toMatch(/no longer there/)
    expect(vault.changes()).toEqual([])
  })

  it.each([
    [{ paths: [], toFolder: 'X' }, /list of paths/],
    [{ paths: ['Recipes/Scan.pdf'], toFolder: 'X' }, /Only .md/],
    [{ paths: ['Recipes/Gone.md'], toFolder: 'X' }, /no file/],
    [{ paths: ['Recipes/Soup.md'], toFolder: 'Recipes' }, /already in/],
    [{ paths: ['Recipes/Soup.md'], toFolder: '_mentis' }, /belongs to the app/],
  ])('refuses %j', async (args, why) => {
    expect(await refusal('move_notes', args)).toMatch(why)
  })
})

describe('folders and names', () => {
  it('makes a folder, and not over one that came since', async () => {
    const p = await propose('create_folder', { parent: 'Recipes', name: 'Cold' })
    expect((await applyProposal(vault.fs, p)).status).toBe('applied')
    expect(vault.dirs.has('Recipes/Cold')).toBe(true)
    expect((await applyProposal(vault.fs, p)).error).toMatch(/already a folder/)
    expect(await refusal('create_folder', { name: 'Recipes' })).toMatch(/already a folder/)
    expect(await refusal('create_folder', { name: '_x' })).toMatch(/cannot start with/)
  })

  it('shows a renamed file with its type’s whole suffix, and renames it so', async () => {
    const p = await propose('rename_file', { path: 'Plan.kan.md', newName: 'Roadmap' })
    expect(p).toMatchObject({ newPath: 'Roadmap.kan.md' })
    expect((await applyProposal(vault.fs, p)).result?.finalPath).toBe('Roadmap.kan.md')
    expect(vault.files.has('Roadmap.kan.md')).toBe(true)
  })

  it('renames a folder, and neither kind onto something else', async () => {
    const p = await propose('rename_folder', { path: 'Travel', newName: 'Trips' })
    vault.seed('Trips/x.md', '')
    expect((await applyProposal(vault.fs, p)).error).toMatch(/already used/)
    expect(vault.files.has('Travel/Lisbon.md')).toBe(true)

    const other = await propose('rename_folder', { path: 'Travel', newName: 'Journeys' })
    expect((await applyProposal(vault.fs, other)).status).toBe('applied')
    expect(text('Journeys/Lisbon.md')).toBe('sun')

    const file = { path: 'Recipes/Soup.md' }
    expect(await refusal('rename_file', { ...file, newName: 'Bread' })).toMatch(/already something/)
    expect(await refusal('rename_file', { ...file, newName: 'a/b' })).toMatch(/slashes/)
    expect(await refusal('rename_file', { ...file, newName: 'Soup' })).toMatch(/already its name/)
  })
})

describe('deleting', () => {
  beforeEach(() => {
    vault.seed('Recipes/Soup.md', '![](Attachments/pot.png) ![](Attachments/shared.png)')
    vault.seed('Recipes/Bread.md', '![](Attachments/shared.png)')
    vault.seed('Recipes/Attachments/pot.png', 'pot')
    vault.seed('Recipes/Attachments/shared.png', 'shared')
  })

  it('lists files, folders with their counts, and attachments nothing else uses', async () => {
    const p = await propose('delete_paths', {
      paths: ['Recipes/Soup.md', 'Travel', 'Travel/Lisbon.md'],
    })
    expect(p).toMatchObject({
      items: [
        { path: 'Recipes/Soup.md', isFolder: false },
        { path: 'Travel', isFolder: true, fileCount: 1 },
      ],
      attachments: ['Recipes/Attachments/pot.png'],
    })
    expect(await applyProposal(vault.fs, p)).toEqual({
      status: 'applied',
      result: { message: 'Deleted 2 items' },
    })
    expect([...vault.files.keys()].sort()).toEqual([
      'Plan.kan.md',
      'Recipes/Attachments/shared.png',
      'Recipes/Bread.md',
      'Recipes/Scan.pdf',
      '_mentis/config.json',
    ])
    expect(vault.dirs.has('Travel')).toBe(false)
    expect(vault.changes()).toEqual([
      'remove Recipes/Soup.md',
      'removeDir Travel',
      'remove Recipes/Attachments/pot.png',
    ])
  })

  it.each([
    ['a file joined the folder', () => vault.seed('Travel/Porto.md', '')],
    [
      'the folder holds as many files, but others',
      () => {
        vault.files.delete('Travel/Lisbon.md')
        vault.seed('Travel/Porto.md', '')
      },
    ],
    ['a file is gone', () => void vault.files.delete('Recipes/Soup.md')],
    [
      'another note now uses the attachment',
      () => vault.seed('Recipes/Bread.md', '![](Attachments/pot.png)'),
    ],
  ])('deletes nothing when %s', async (_, change) => {
    const p = await propose('delete_paths', { paths: ['Recipes/Soup.md', 'Travel'] })
    change()
    expect((await applyProposal(vault.fs, p)).status).toBe('error')
    expect(vault.changes()).toEqual([])
  })

  it('refuses the vault itself, the app’s folder, and what is not there', async () => {
    expect(await refusal('delete_paths', { paths: [''] })).toMatch(/nothing to delete/)
    expect(await refusal('delete_paths', { paths: ['/'] })).toMatch(/nothing to delete/)
    expect(await refusal('delete_paths', { paths: ['_mentis'] })).toMatch(/belongs to the app/)
    expect(await refusal('delete_paths', { paths: ['Travel', 'Gone.md'] })).toMatch(/nothing to/)
  })
})

describe('a turn’s limits', () => {
  const read = (id: string) => ({
    id,
    name: 'note_metadata',
    arguments: { path: 'Recipes/Soup.md' },
  })
  const errors = (results: { content: string }[]) =>
    results.filter((r) => r.content.includes('budget for this turn is used up')).length

  it('answers every call, but reads only so many times', async () => {
    const calls = Array.from({ length: MAX_READS + 2 }, (_, i) => read(`r${i}`))
    const { results, exhausted } = await turn.answer(calls, live)
    expect(results.map((r) => r.toolCallId)).toEqual(calls.map((c) => c.id))
    expect(errors(results)).toBe(2)
    expect(exhausted).toBe(true)
  })

  it('stops after so many rounds', async () => {
    for (let i = 0; i < MAX_TOOL_ROUNDS; i++) {
      expect((await turn.answer([read('r')], live)).exhausted).toBe(false)
    }
    const over = await turn.answer(
      [{ id: 'x', name: 'create_folder', arguments: { name: 'Late' } }],
      live,
    )
    expect(over.exhausted).toBe(true)
    expect(errors(over.results)).toBe(1)
    expect(turn.proposals).toEqual([])
  })

  it('reads only so much text', async () => {
    vault.seed('Long.md', 'x'.repeat(5000))
    turn = startToolTurn(vault.fs, { maxContextChars: 1000 })
    const calls = Array.from({ length: 5 }, (_, i) => ({
      id: `${i}`,
      name: 'read_note',
      arguments: { path: 'Long.md' },
    }))
    const { results, exhausted } = await turn.answer(calls, live)
    expect(exhausted).toBe(true)
    expect(results.reduce((n, r) => n + r.content.length, 0)).toBeLessThan(3500)
  })

  it('does nothing more once stopped', async () => {
    const abort = new AbortController()
    abort.abort()
    expect((await turn.answer([read('r')], abort.signal)).results).toEqual([])
  })
})

describe('telling the model what became of its proposals', () => {
  it('names each with its state, and says nothing without any', async () => {
    expect(proposalHistory([])).toBe('')
    const p = await propose('create_note', { folder: '', title: 'Idea', content: '' })
    const message = { id: 'm', role: 'assistant' as const, content: '', createdAt: '' }
    const history = proposalHistory([
      {
        ...message,
        proposals: [{ ...p, status: 'applied', result: { message: '', finalPath: 'Idea 2.md' } }],
      },
      { ...message, proposals: [{ ...p, status: 'discarded' }] },
    ])
    expect(history).toContain('- new note Idea 2.md: applied')
    expect(history).toContain('- new note Idea.md: discarded by the user')
  })
})
