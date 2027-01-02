import { afterEach, describe, expect, it, vi } from 'vitest'
import { getProvider } from '@/lib/chat/providers'
import { customInfo, PROVIDERS_META } from '@/lib/chat/providers/meta'
import type {
  ChatCompletionRequest,
  ChatStreamChunk,
  ToolDefinition,
} from '@/lib/chat/providers/types'
import { refusesTools } from '@/lib/chat/vault-tools'

afterEach(() => vi.unstubAllGlobals())

const TOOLS: ToolDefinition[] = [
  { name: 'read_note', description: 'Read', parameters: { type: 'object', properties: {} } },
]

/** Answers with these SSE lines; `onPull` runs before each one is handed over. */
function sse(lines: string[], onPull?: (i: number) => void) {
  let i = 0
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (i === lines.length) return controller.close()
        onPull?.(i)
        controller.enqueue(new TextEncoder().encode(`${lines[i++]}\n`))
      },
    },
    { highWaterMark: 0 },
  )
  const fn = vi.fn().mockResolvedValue({ ok: true, status: 200, body })
  vi.stubGlobal('fetch', fn)
  return fn
}

async function run(req: Partial<ChatCompletionRequest> = {}) {
  const out: ChatStreamChunk[] = []
  const stream = getProvider('openai')!.streamChat({
    model: 'm',
    messages: [{ role: 'user', content: 'hi' }],
    apiKey: 'k',
    ...req,
  })
  for await (const c of stream) out.push(c)
  return out
}

const delta = (d: unknown) => `data: ${JSON.stringify({ choices: [{ delta: d }] })}`
const piece = (p: { index?: number; id?: string; name?: string; args?: string }) =>
  delta({
    tool_calls: [
      { index: p.index, id: p.id, type: 'function', function: { name: p.name, arguments: p.args } },
    ],
  })
const DONE = 'data: [DONE]'
const sentBody = (fn: ReturnType<typeof vi.fn>) => (fn.mock.calls[0]![1] as { body: string }).body

describe('tool calls in an OpenAI-style stream', () => {
  it('puts interleaved pieces together by index, once, after the text and before done', async () => {
    sse([
      delta({ content: 'Let me ' }),
      piece({ index: 0, id: 'a', name: 'read_note', args: '{"pa' }),
      piece({ index: 1, id: 'b', name: 'search_vault', args: '' }),
      delta({ content: 'look.' }),
      piece({ index: 1, args: '{"query":"x"}' }),
      piece({ index: 0, args: 'th":"A.md"}' }),
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 9, completion_tokens: 3 } })}`,
      DONE,
    ])
    expect(await run({ tools: TOOLS })).toEqual([
      { type: 'delta', content: 'Let me ' },
      { type: 'delta', content: 'look.' },
      {
        type: 'tool_calls',
        calls: [
          { id: 'a', name: 'read_note', arguments: { path: 'A.md' } },
          { id: 'b', name: 'search_vault', arguments: { query: 'x' } },
        ],
      },
      { type: 'usage', input: 9, output: 3 },
      { type: 'done' },
    ])
  })

  it('keeps calls apart where a server gives every one index 0, or none', async () => {
    for (const index of [0, undefined]) {
      sse([
        piece({ index, id: 'a', name: 'read_note', args: '{"path":"A.md"}' }),
        piece({ index, id: 'b', name: 'read_note', args: '{"path":"B.md"}' }),
        DONE,
      ])
      const [chunk] = await run({ tools: TOOLS })
      expect(chunk).toMatchObject({
        calls: [{ arguments: { path: 'A.md' } }, { arguments: { path: 'B.md' } }],
      })
    }
  })

  it('takes arguments that are not JSON as none, and makes up a missing id', async () => {
    sse([piece({ index: 0, name: 'read_note', args: '{"path":"A' }), DONE])
    const [chunk] = await run({ tools: TOOLS })
    expect(chunk).toEqual({
      type: 'tool_calls',
      calls: [{ id: expect.stringMatching(/^call_/), name: 'read_note', arguments: {} }],
    })
  })

  it('passes them on when the stream ends without [DONE]', async () => {
    sse([piece({ index: 0, id: 'a', name: 'read_note', args: '{}' })])
    expect((await run({ tools: TOOLS })).map((c) => c.type)).toEqual(['tool_calls', 'done'])
  })

  it('drops a half-made call when cancelled', async () => {
    const abort = new AbortController()
    sse(
      [
        piece({ index: 0, id: 'a', name: 'read_note', args: '{"path":' }),
        piece({ index: 0, args: '"A.md"}' }),
        DONE,
      ],
      (i) => i === 2 && abort.abort(),
    )
    expect(await run({ tools: TOOLS, signal: abort.signal })).toEqual([
      { type: 'error', message: 'Cancelled' },
    ])
  })
})

describe('tools in an OpenAI-style request', () => {
  it('without any, is the request it always was', async () => {
    const expected = JSON.stringify({
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      stream_options: { include_usage: true },
    })
    for (const tools of [undefined, []]) {
      const fn = sse([DONE])
      await run({ tools })
      expect(sentBody(fn)).toBe(expected)
    }
  })

  it('offers the tools, and sends calls back ahead of their results', async () => {
    const fn = sse([DONE])
    await run({
      tools: TOOLS,
      messages: [
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'a', name: 'read_note', arguments: { path: 'A.md' } }],
        },
        { role: 'tool', toolCallId: 'a', name: 'read_note', content: '{"content":"x"}' },
      ],
    })
    const body = JSON.parse(sentBody(fn))
    expect(body.tools).toEqual([{ type: 'function', function: TOOLS[0] }])
    expect(body.tool_choice).toBe('auto')
    expect(body.messages.slice(1)).toEqual([
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'a',
            type: 'function',
            function: { name: 'read_note', arguments: '{"path":"A.md"}' },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'a', name: 'read_note', content: '{"content":"x"}' },
    ])
  })
})

describe('which providers get tools', () => {
  it('is the built-in OpenAI-style ones', () => {
    expect(PROVIDERS_META.filter((p) => p.supportsTools).map((p) => p.id)).toEqual([
      'openrouter',
      'openai',
      'ollama',
      'llamacpp',
    ])
    const added = { id: 'custom:1', name: 'Mine', baseUrl: 'http://x/v1', keyRequired: false }
    expect(customInfo(added as Parameters<typeof customInfo>[0]).supportsTools).toBe(false)
  })

  it.each([
    ['Ollama 400: registry.ollama.ai/library/gemma3 does not support tools', true],
    ['OpenAI 400: Unsupported parameter', true],
    ['OpenRouter 404: No endpoints found that support tool use', true],
    ['llama.cpp 500: tools param requires --jinja flag', true],
    ['OpenAI 400: maximum context length exceeded', false],
    ['OpenAI 401: bad key', false],
    ['OpenAI 429: too many requests using tools', false],
    ['OpenAI 404: no such model', false],
    ['Network error: Failed to fetch', false],
  ])('%s → asked again without tools: %s', (error, again) => {
    expect(refusesTools(error)).toBe(again)
  })
})
