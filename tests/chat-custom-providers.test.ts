import { afterEach, describe, expect, it, vi } from 'vitest'
import { baseUrlError, newProviderId, providerNameError } from '@/lib/chat/custom-providers'
import { migrateChatSettings } from '@/lib/chat/migrate-settings'
import {
  groupPicks,
  parsePickValue,
  pickValue,
  withoutPick,
  withoutProvider,
  withPick,
} from '@/lib/chat/picks'
import { getProvider } from '@/lib/chat/providers'
import { customInfo, providerNeedsApiKey, typedBaseUrl } from '@/lib/chat/providers/meta'
import { fetchModels } from '@/lib/chat/providers/model-catalog'
import { testConnection } from '@/lib/chat/providers/test-connection'
import { canAsk } from '@/lib/chat/use-ask-available'
import { chatProviderLabel } from '@/lib/chat/vault-chat-ui'
import type { ChatProviderInstance, ChatSettings } from '@/types/chat'

afterEach(() => vi.unstubAllGlobals())

const groq: ChatProviderInstance = {
  id: 'custom:groq-1',
  name: 'Groq',
  baseUrl: 'https://api.groq.test/openai/v1/',
  keyRequired: true,
}
const lan: ChatProviderInstance = {
  id: 'custom:lan-1',
  name: 'LAN box',
  baseUrl: 'http://192.168.1.9:1234/api',
  keyRequired: false,
}
const a = { provider: groq.id, model: 'llama-70b' }
const b = { provider: 'ollama', model: 'qwen3:8b' } as const
const c = { provider: lan.id, model: 'm|1' }

const chat = (over: Partial<ChatSettings> = {}): ChatSettings => ({
  enabled: true,
  provider: groq.id,
  model: 'llama-70b',
  picks: [a, b, c],
  providers: [groq, lan],
  maxContextChars: 40_000,
  ...over,
})

describe('added providers in config.json', () => {
  it('come back as saved, with their picks and windows', () => {
    const s = chat({ contextWindows: { [pickValue(a)]: 8000, [pickValue(c)]: 4000 } })
    expect(migrateChatSettings(JSON.parse(JSON.stringify(s)))).toEqual(s)
  })

  it('an older config has none, and is otherwise unchanged', () => {
    const s = migrateChatSettings({ enabled: true, provider: 'ollama', model: 'm' })
    expect(s.providers).toBeUndefined()
    expect(s).toMatchObject({ provider: 'ollama', model: 'm' })
  })

  it('drops one with no name or address, an odd id, or an id already used', () => {
    const s = migrateChatSettings({
      providers: [
        groq,
        { ...groq, name: 'Again' },
        { ...lan, name: ' ' },
        { ...lan, baseUrl: '' },
        { ...lan, id: 'openai' },
        { ...lan, id: 'custom:a b' },
        null,
        'x',
      ],
    })
    expect(s.providers).toEqual([groq])
  })

  it('a key is required unless it was turned off, and nothing else is carried along', () => {
    const s = migrateChatSettings({
      providers: [{ id: 'custom:x', name: ' X ', baseUrl: ' http://x ', apiKey: 'sk-leak' }],
    })
    expect(s.providers).toEqual([
      { id: 'custom:x', name: 'X', baseUrl: 'http://x', keyRequired: true },
    ])
  })

  it('drops picks and windows of a provider that is gone, and puts the first pick in use', () => {
    const s = migrateChatSettings(
      chat({
        providers: [lan],
        contextWindows: { [pickValue(a)]: 1, [pickValue(b)]: 2, 'device|gemma': 3 },
      }),
    )
    expect(s.picks).toEqual([b, c])
    expect(s.contextWindows).toEqual({ [pickValue(b)]: 2 })
    expect(s).toMatchObject({ provider: 'ollama', model: 'qwen3:8b' })
  })

  it('leaves none in use when nothing is left', () => {
    const s = migrateChatSettings(chat({ providers: [], picks: [a] }))
    expect(s).toMatchObject({ provider: null, model: '', picks: [] })
  })
})

describe('picks of added providers', () => {
  it('are added, removed and written as a select value like any other', () => {
    const none = chat({ provider: null, model: '', picks: [] })
    expect(withPick(none, a)).toMatchObject({ provider: groq.id, model: 'llama-70b', picks: [a] })
    expect(withoutPick(chat(), a)).toMatchObject({ provider: 'ollama', picks: [b, c] })
    expect(parsePickValue(pickValue(c))).toEqual(c)
  })

  it('deleting a provider takes its picks and windows, and the next pick is in use', () => {
    const more = { provider: groq.id, model: 'other' }
    const s = withoutProvider(
      chat({
        picks: [a, more, c, b],
        contextWindows: { [pickValue(a)]: 1, [pickValue(more)]: 2, [pickValue(b)]: 3 },
      }),
      groq.id,
    )
    expect(s.providers).toEqual([lan])
    expect(s.picks).toEqual([c, b])
    expect(s.contextWindows).toEqual({ [pickValue(b)]: 3 })
    expect(s).toMatchObject({ provider: lan.id, model: 'm|1' })
  })

  it('deleting one not in use leaves the one in use alone', () => {
    expect(withoutProvider(chat(), lan.id)).toMatchObject(a)
  })

  it('are grouped under their name, after the built-in ones', () => {
    const s = chat({ picks: [c, a, { provider: 'openai', model: 'g' }, b] })
    expect(groupPicks(s).map((g) => [g.label, g.picks.map((p) => p.model)])).toEqual([
      ['OpenAI', ['g']],
      ['Ollama', ['qwen3:8b']],
      ['Groq', ['llama-70b']],
      ['LAN box', ['m|1']],
    ])
  })
})

describe('asking an added provider', () => {
  const respond = (body: unknown) => {
    const fn = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body })
    vi.stubGlobal('fetch', fn)
    return fn
  }

  it('lists its models at the address as typed, unfiltered, with the key only if there is one', async () => {
    const fn = respond({ data: [{ id: 'whisper-1' }, { id: 'a', context_length: 9 }] })
    expect(await fetchModels(customInfo(groq), 'sk-1', groq.baseUrl)).toEqual([
      { id: 'a', label: 'a', contextWindow: 9 },
      { id: 'whisper-1', label: 'whisper-1' },
    ])
    expect(fn.mock.calls[0]![0]).toBe('https://api.groq.test/openai/v1/models')
    expect(fn.mock.calls[0]![1].headers).toEqual({ Authorization: 'Bearer sk-1' })

    await fetchModels(customInfo(lan), '')
    // No /v1 is added.
    expect(fn.mock.calls[1]![0]).toBe('http://192.168.1.9:1234/api/models')
    expect(fn.mock.calls[1]![1].headers).toEqual({})
  })

  it('names it when it cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect(await testConnection(customInfo(lan), '')).toEqual({
      ok: false,
      error: 'Cannot reach LAN box at http://192.168.1.9:1234/api.',
    })
  })

  it('streams from the address as typed', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(ctl) {
        ctl.enqueue(
          new TextEncoder().encode(
            'data: {"choices":[{"delta":{"content":"Hi"}}]}\ndata: [DONE]\n',
          ),
        )
        ctl.close()
      },
    })
    const fn = vi.fn().mockResolvedValue({ ok: true, status: 200, body })
    vi.stubGlobal('fetch', fn)
    const out = []
    const provider = getProvider(lan.id, [groq, lan])!
    for await (const chunk of provider.streamChat({ model: 'm', messages: [], apiKey: '' })) {
      out.push(chunk)
    }
    expect(out).toEqual([{ type: 'delta', content: 'Hi' }, { type: 'done' }])
    expect(fn.mock.calls[0]![0]).toBe('http://192.168.1.9:1234/api/chat/completions')
    expect(fn.mock.calls[0]![1].headers.Authorization).toBeUndefined()
  })

  it('is nothing once deleted', () => {
    expect(getProvider(groq.id, [lan])).toBeNull()
    expect(getProvider(groq.id)).toBeNull()
    expect(typedBaseUrl(groq.id, { providers: [lan] })).toBeUndefined()
  })

  it('needs a key only where it says so', () => {
    expect(providerNeedsApiKey(groq.id, [groq, lan])).toBe(true)
    expect(providerNeedsApiKey(lan.id, [groq, lan])).toBe(false)
  })

  it('is shown by its name', () => {
    expect(chatProviderLabel(chat())).toBe('Groq')
    expect(chatProviderLabel(chat({ provider: 'openai' }))).toBe('OpenAI')
    expect(chatProviderLabel(chat({ provider: null }))).toBe('—')
  })
})

describe('whether this device can ask an added provider', () => {
  const key = async () => true
  const noKey = async () => false
  const at = (over: Partial<ChatProviderInstance>) =>
    chat({ providers: [{ ...groq, ...over }], picks: [a] })

  it('needs its key only where one is required', async () => {
    expect(await canAsk(at({}), noKey)).toBe(false)
    expect(await canAsk(at({}), key)).toBe(true)
    expect(await canAsk(at({ keyRequired: false }), noKey)).toBe(true)
  })

  it('not at an address that means the device it was typed on, even with a key', async () => {
    for (const baseUrl of ['http://localhost:1234/v1', 'http://127.0.0.1:1234', 'nonsense']) {
      expect(await canAsk(at({ baseUrl, keyRequired: false }), key)).toBe(false)
    }
    expect(await canAsk(at({ baseUrl: lan.baseUrl, keyRequired: false }), noKey)).toBe(true)
  })

  it('not one that was deleted', async () => {
    expect(await canAsk(chat({ providers: [] }), key)).toBe(false)
  })
})

describe('what an added provider may be called, and where it may be', () => {
  it('a name no other has, whatever its case', () => {
    expect(providerNameError(' ', [groq])).toMatch(/Enter a name/)
    expect(providerNameError('openai', [])).toMatch(/already used/)
    expect(providerNameError(' GROQ ', [groq])).toMatch(/already used/)
    expect(providerNameError('groq', [groq], groq.id)).toBeNull()
    expect(providerNameError('Mistral', [groq])).toBeNull()
  })

  it('an http or https address', () => {
    for (const bad of ['', 'api.x.com/v1', 'ftp://x', 'localhost:8080', 'javascript:alert(1)'])
      expect(baseUrlError(bad)).not.toBeNull()
    expect(baseUrlError('https://api.x.com/v1')).toBeNull()
    expect(baseUrlError(' http://192.168.1.5:1 ')).toBeNull()
  })

  it('an id of its own, that the desktop key store takes', () => {
    const id = newProviderId()
    expect(id).not.toBe(newProviderId())
    expect(`llm:${id}`).toMatch(/^llm:[\w:.-]{1,60}$/)
    expect(migrateChatSettings({ providers: [{ ...groq, id }] }).providers).toHaveLength(1)
  })
})
