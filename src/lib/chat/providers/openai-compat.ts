/**
 * The OpenAI `/chat/completions` wire format, shared by every provider that
 * speaks it: OpenAI, OpenRouter, and the local servers (Ollama, llama.cpp).
 *
 * SSE: one `data: {json}` line per delta, ended by `data: [DONE]`. The text of
 * each delta is `choices[0].delta.content`. A tool call arrives in pieces
 * (`delta.tool_calls`), put together here and passed on once, whole.
 */

import type { ChatCompletionRequest, ChatStreamChunk, WireMessage } from './types'

type Usage = { prompt_tokens?: number; completion_tokens?: number }

interface ToolCallDelta {
  index?: number
  id?: string
  function?: { name?: string; arguments?: string }
}

/** A call as its pieces come in. */
interface PartialCall {
  index: number | undefined
  id: string
  name: string
  args: string
}

/**
 * Add one piece to the call it belongs to: the latest with its index. Some
 * servers send no index, or 0 for every call, so a new id starts a new call.
 */
function addToolCallDelta(calls: PartialCall[], piece: ToolCallDelta) {
  let call = [...calls].reverse().find((c) => piece.index === undefined || c.index === piece.index)
  if (!call || (piece.id && call.id && piece.id !== call.id)) {
    call = { index: piece.index, id: '', name: '', args: '' }
    calls.push(call)
  }
  if (piece.id) call.id = piece.id
  if (piece.function?.name) call.name = piece.function.name
  if (typeof piece.function?.arguments === 'string') call.args += piece.function.arguments
}

/** Arguments that are not JSON count as none: the tool then refuses, and the model can try again. */
function parseArguments(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch {
    return {}
  }
}

/** A message as the API takes it. One that has nothing to do with tools goes as it is. */
function toApiMessage(m: WireMessage) {
  if (m.toolCalls?.length) {
    return {
      role: m.role,
      content: m.content || null,
      tool_calls: m.toolCalls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: JSON.stringify(c.arguments) },
      })),
    }
  }
  if (m.role === 'tool') {
    return { role: m.role, tool_call_id: m.toolCallId, name: m.name, content: m.content }
  }
  return m
}

export interface OpenAICompatOptions {
  /** Shown in errors: "OpenAI 401: …". */
  label: string
  defaultBaseUrl: string
  /** Sent in addition to Content-Type and Authorization. */
  headers?: Record<string, string>
  /** The server is local: add a hint to "cannot reach" errors. */
  unreachableHint?: (base: string) => string
  /** Turn the base the user typed into the one requests go to. */
  resolveBase?: (typed: string | undefined, fallback: string) => string
}

/** The base a user typed, or the default, without a trailing slash. */
export function plainBase(typed: string | undefined, fallback: string): string {
  return (typed?.trim() || fallback).replace(/\/+$/, '')
}

/**
 * Local servers publish the OpenAI API under `/v1`; people type the host with
 * or without it. Both end up at `…/v1`.
 */
export function v1Base(typed: string | undefined, fallback: string): string {
  const base = plainBase(typed, fallback)
  return /\/v1$/.test(base) ? base : `${base}/v1`
}

export async function* streamOpenAICompat(
  req: ChatCompletionRequest,
  opts: OpenAICompatOptions,
): AsyncGenerator<ChatStreamChunk> {
  const base = (opts.resolveBase ?? plainBase)(req.baseUrl, opts.defaultBaseUrl)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...opts.headers,
  }
  if (req.apiKey) headers.Authorization = `Bearer ${req.apiKey}`

  let res: Response
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: req.model,
        messages: req.messages.map(toApiMessage),
        stream: true,
        stream_options: { include_usage: true },
        ...(req.tools?.length
          ? {
              tools: req.tools.map(({ name, description, parameters }) => ({
                type: 'function',
                function: { name, description, parameters },
              })),
              tool_choice: 'auto',
            }
          : {}),
      }),
      signal: req.signal,
    })
  } catch (err) {
    if (req.signal?.aborted) {
      yield { type: 'error', message: 'Cancelled' }
      return
    }
    const msg = err instanceof Error ? err.message : String(err)
    yield {
      type: 'error',
      message: opts.unreachableHint
        ? `Could not reach ${opts.label} at ${base} — is the server running? (${msg})${opts.unreachableHint(base)}`
        : `Network error: ${msg}`,
    }
    return
  }

  if (!res.ok || !res.body) {
    let detail = ''
    try {
      detail = (await res.text()).slice(0, 500)
    } catch {
      /* swallow */
    }
    yield { type: 'error', message: `${opts.label} ${res.status}${detail ? `: ${detail}` : ''}` }
    return
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let usage: { input: number; output: number } | null = null
  const calls: PartialCall[] = []

  /** What closes a stream. The calls of one that was cancelled are dropped. */
  function* finish(): Generator<ChatStreamChunk> {
    const named = calls.filter((c) => c.name)
    if (named.length > 0) {
      if (req.signal?.aborted) {
        yield { type: 'error', message: 'Cancelled' }
        return
      }
      yield {
        type: 'tool_calls',
        calls: named.map((c) => ({
          id: c.id || `call_${crypto.randomUUID()}`,
          name: c.name,
          arguments: parseArguments(c.args),
        })),
      }
    }
    if (usage) yield { type: 'usage', ...usage }
    yield { type: 'done' }
  }

  try {
    while (true) {
      if (req.signal?.aborted) {
        yield { type: 'error', message: 'Cancelled' }
        return
      }
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      let nl: number
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).replace(/\r$/, '')
        buffer = buffer.slice(nl + 1)
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (!payload) continue
        if (payload === '[DONE]') {
          yield* finish()
          return
        }
        try {
          const json = JSON.parse(payload) as {
            choices?: { delta?: { content?: string; tool_calls?: ToolCallDelta[] | null } }[]
            usage?: Usage | null
          }
          if (json.usage && typeof json.usage.prompt_tokens === 'number') {
            usage = { input: json.usage.prompt_tokens, output: json.usage.completion_tokens ?? 0 }
          }
          const delta = json.choices?.[0]?.delta
          for (const piece of delta?.tool_calls ?? []) addToolCallDelta(calls, piece)
          if (typeof delta?.content === 'string' && delta.content.length > 0) {
            yield { type: 'delta', content: delta.content }
          }
        } catch {
          /* a keep-alive or partial line: skip it */
        }
      }
    }
    yield* finish()
  } catch (err) {
    if (req.signal?.aborted) {
      yield { type: 'error', message: 'Cancelled' }
      return
    }
    const msg = err instanceof Error ? err.message : String(err)
    yield { type: 'error', message: `Stream error: ${msg}` }
  } finally {
    try {
      await reader.cancel()
    } catch {
      /* swallow */
    }
  }
}
