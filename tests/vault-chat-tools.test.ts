// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildVaultSystemMessage } from '@/lib/chat/vault-rag'
import { MAX_TOOL_ROUNDS } from '@/lib/chat/vault-tools'
import type { ChatCompletionRequest, ChatStreamChunk } from '@/lib/chat/providers/types'
import { useVaultChatStore } from '@/stores/vault-chat'
import { DEFAULT_CHAT_SETTINGS, type ChatSettings } from '@/types/chat'
import { memoryVault } from './fixtures/memory-vault'

type Reply = (req: ChatCompletionRequest) => Iterable<ChatStreamChunk>

/** What the model answers, one entry a request; the last is repeated. */
const model = vi.hoisted(() => ({ replies: [] as unknown[], requests: [] as unknown[] }))
const requests = model.requests as ChatCompletionRequest[]

vi.mock('@/lib/chat/providers', async (original) => ({
  ...(await original<typeof import('@/lib/chat/providers')>()),
  getProvider: () => ({
    async *streamChat(req: ChatCompletionRequest) {
      const i = model.requests.push(req) - 1
      const reply = (model.replies[i] ?? model.replies.at(-1)) as Reply
      yield* reply(req)
      yield { type: 'done' }
    },
  }),
}))
vi.mock('@/lib/search/index', () => ({
  isSearchIndexOpen: () => false,
  removeSearchDocument: () => {},
  removeSearchDocuments: async () => {},
  // Nothing for the question itself; the tool's own query finds the note.
  searchPassages: async (query: string) =>
    query === 'sourdough'
      ? [
          {
            path: 'Bread.md',
            title: 'Bread',
            type: 'markdown',
            seq: 0,
            text: 'Feed the starter daily.',
            score: 1,
            queryTerms: ['starter'],
          },
        ]
      : [],
  getTreeChildren: async () => null,
}))
vi.mock('@/lib/search/build-vault-index', () => ({
  isIndexableTextPath: (p: string) => p.endsWith('.md'),
  reindexFilePath: async () => {},
  reconcileSoon: () => {},
}))
vi.mock('@/lib/links/rename', () => ({
  updateLinksAfterRename: async () => {},
  updateLinksAfterMoves: async () => {},
}))

const say =
  (content: string): Reply =>
  () => [{ type: 'delta', content }]
const callTool =
  (name: string, args: unknown, content = ''): Reply =>
  () => [
    ...(content ? [{ type: 'delta' as const, content }] : []),
    { type: 'tool_calls', calls: [{ id: 'c1', name, arguments: args }] },
  ]
const fail =
  (message: string): Reply =>
  () => [{ type: 'error', message }]

const settings = (over: Partial<ChatSettings> = {}): ChatSettings => ({
  ...DEFAULT_CHAT_SETTINGS,
  enabled: true,
  provider: 'ollama',
  model: 'm',
  ...over,
})

let vault: ReturnType<typeof memoryVault>
const store = useVaultChatStore
const answer = () => {
  const s = store.getState()
  return s.threads.find((t) => t.id === s.activeThreadId)!.messages.at(-1)!
}
const proposal = () => answer().proposals![0]!

async function ask(replies: Reply[], input = 'hello', over: Partial<ChatSettings> = {}) {
  model.replies = replies
  model.requests.length = 0
  await store.getState().sendMessage({
    vaultFs: vault.fs,
    settings: settings(over),
    apiKey: 'k',
    input,
  })
}
const apply = () => store.getState().applyProposal({ vaultFs: vault.fs, proposalId: proposal().id })
const discard = () =>
  store.getState().discardProposal({ vaultFs: vault.fs, proposalId: proposal().id })

beforeEach(async () => {
  vault = memoryVault({ 'Bread.md': 'Feed the starter daily.', 'Old/a.md': 'a' })
  store.getState().reset()
  await store.getState().init({ vaultFs: vault.fs, vaultPath: '/v' })
})

const IDEA = { folder: '', title: 'Idea', content: 'A thought.' }

describe('a turn with tools', () => {
  it('searches, then answers from what it found, in one message', async () => {
    await ask([
      callTool('search_vault', { query: 'sourdough' }, 'Looking.'),
      say('Feed it daily (Bread.md).'),
    ])
    expect(answer()).toMatchObject({
      content: 'Looking.\n\nFeed it daily (Bread.md).',
      streaming: false,
    })
    expect(answer().error).toBeUndefined()
    expect(answer().proposals).toBeUndefined()

    expect(requests).toHaveLength(2)
    expect(requests[1]!.messages.slice(-2)).toEqual([
      {
        role: 'assistant',
        content: 'Looking.',
        toolCalls: [{ id: 'c1', name: 'search_vault', arguments: { query: 'sourdough' } }],
      },
      {
        role: 'tool',
        toolCallId: 'c1',
        name: 'search_vault',
        content: expect.stringContaining('Feed the starter daily.'),
      },
    ])
  })

  it('proposes, and changes nothing until Apply', async () => {
    await ask([callTool('create_note', IDEA), say('I have proposed a note.')])
    expect(proposal()).toMatchObject({ status: 'pending', kind: 'create_note', path: 'Idea.md' })
    expect(requests[1]!.messages.at(-1)!.content).toContain('Do not claim it is done')
    expect(vault.changes()).toEqual([])
    expect(vault.files.has('Idea.md')).toBe(false)

    await apply()
    expect(vault.files.get('Idea.md')).toContain('A thought.')
    expect(proposal()).toMatchObject({ status: 'applied', result: { finalPath: 'Idea.md' } })
  })

  it('applies once, however often it is asked', async () => {
    await ask([callTool('create_note', IDEA), say('ok')])
    await Promise.all([apply(), apply()])
    await apply()
    await discard()
    expect([...vault.files.keys()].filter((p) => p.startsWith('Idea'))).toEqual(['Idea.md'])
    expect(proposal().status).toBe('applied')
  })

  it('discards for good', async () => {
    await ask([callTool('delete_paths', { paths: ['Old'] }), say('ok')])
    await discard()
    await apply()
    expect(proposal().status).toBe('discarded')
    expect(vault.changes()).toEqual([])
    expect(vault.files.has('Old/a.md')).toBe(true)
  })

  it.each([
    ['move_notes', { paths: ['Old/a.md'], toFolder: 'New' }, ['Bread.md', 'New/a.md']],
    ['delete_paths', { paths: ['Old'] }, ['Bread.md']],
  ])('applies %s through to the vault', async (name, args, left) => {
    await ask([callTool(name, args), say('ok')])
    expect(vault.changes()).toEqual([])
    await apply()
    const user = [...vault.files.keys()].filter((p) => !p.startsWith('_mentis'))
    expect(user.sort()).toEqual(left)
  })

  it('keeps the cards and their states in the saved chat', async () => {
    await ask([callTool('create_note', IDEA), say('ok')])
    const { id } = proposal()
    const reload = async () => {
      store.getState().reset()
      await store.getState().init({ vaultFs: vault.fs, vaultPath: '/v' })
    }
    await reload()
    expect(proposal()).toMatchObject({ id, status: 'pending' })
    await apply()
    await reload()
    expect(proposal()).toMatchObject({ id, status: 'applied' })
  })

  it('tells the next turn what became of them', async () => {
    await ask([callTool('create_note', IDEA), say('ok')])
    await discard()
    await ask([say('fine')], 'and now?')
    expect(requests[0]!.messages[0]!.content).toContain('new note Idea.md: discarded by the user')
  })

  it('keeps a proposal when the answer after it fails', async () => {
    await ask([callTool('create_note', IDEA), fail('Ollama 503: busy')])
    expect(answer().error).toBe('Ollama 503: busy')
    expect(proposal().status).toBe('pending')
  })

  it('keeps a proposal made before Stop', async () => {
    await ask([
      callTool('create_note', IDEA),
      () => {
        store.getState().cancel()
        return [{ type: 'delta', content: 'never shown' }]
      },
    ])
    expect(answer().content).toBe('')
    expect(answer().error).toBe('Cancelled')
    expect(proposal().status).toBe('pending')
    expect(store.getState().isStreaming).toBe(false)
  })

  it('ends a model that never stops calling, with a last request without tools', async () => {
    await ask([
      (req) => (req.tools ? callTool('list_folder', {})(req) : say('This is what I found.')(req)),
    ])
    expect(requests).toHaveLength(MAX_TOOL_ROUNDS + 2)
    expect(requests.at(-1)!.tools).toBeUndefined()
    expect(requests.at(-1)!.messages.at(-1)!.content).toContain('budget for this turn is used up')
    expect(answer().content).toBe('This is what I found.')
  })
})

describe('without tools', () => {
  const NO_HITS = { query: '', hits: [], content: '', truncated: false, fillRatio: 0 }
  const plain = () => buildVaultSystemMessage(NO_HITS, settings())

  it.each([
    ['anthropic', {}],
    ['gemini', {}],
    [
      'custom:1',
      { providers: [{ id: 'custom:1', name: 'Mine', baseUrl: 'http://x/v1', keyRequired: false }] },
    ],
  ] as const)('%s gets the request it always did', async (provider, over) => {
    await ask([say('hi')], 'hello', { provider, ...over } as Partial<ChatSettings>)
    expect(requests).toHaveLength(1)
    expect(requests[0]).not.toHaveProperty('tools')
    expect(requests[0]!.messages).toEqual([
      { role: 'system', content: plain() },
      { role: 'user', content: 'hello' },
    ])
    expect(plain()).toContain('you cannot yet create, edit or organise notes')
    expect(answer().content).toBe('hi')
  })

  it('a model that refuses tools is asked once more, without, and no error shows', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await ask([fail('Ollama 400: m does not support tools'), say('hi')])
    expect(requests.map((r) => r.tools !== undefined)).toEqual([true, false])
    expect(requests[0]!.messages[0]!.content).toContain('a card the user must apply')
    expect(requests[1]!.messages[0]!.content).toBe(plain())
    expect(answer()).toMatchObject({ content: 'hi' })
    expect(answer().error).toBeUndefined()
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })

  it('only once, and not for another error', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await ask([fail('Ollama 400: m does not support tools')])
    expect(requests).toHaveLength(2)
    expect(answer().error).toContain('does not support tools')

    await ask([fail('Ollama 401: no')])
    expect(requests).toHaveLength(1)
    vi.restoreAllMocks()
  })
})
