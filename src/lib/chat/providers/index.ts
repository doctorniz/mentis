/**
 * Provider registry.
 *
 * Each implementation maps the app's `ChatProvider` contract onto one wire
 * format. The built-in list is fixed; the models are not (see `model-catalog.ts`).
 *
 *   - `openrouter`, `openai`: OpenAI-style `/chat/completions`
 *   - `anthropic`: `/v1/messages`
 *   - `gemini`: `:streamGenerateContent`
 *   - `ollama`, `llamacpp`: a server the user runs, OpenAI-style under `/v1`
 *   - `custom:…`: a provider the user added, OpenAI-style at the address as typed
 */

import type { ChatProviderId, ChatProviderInstance, ChatProviderRef } from '@/types/chat'
import { anthropicProvider } from './anthropic'
import { geminiProvider } from './gemini'
import { llamacppProvider } from './llamacpp'
import { ollamaProvider } from './ollama'
import { isCustomProvider } from './meta'
import { openaiProvider } from './openai'
import { streamOpenAICompat } from './openai-compat'
import { openrouterProvider } from './openrouter'
import type { ChatProvider } from './types'

const PROVIDERS: Record<ChatProviderId, ChatProvider> = {
  openrouter: openrouterProvider,
  openai: openaiProvider,
  anthropic: anthropicProvider,
  gemini: geminiProvider,
  ollama: ollamaProvider,
  llamacpp: llamacppProvider,
}

function customProvider({ id, name, baseUrl }: ChatProviderInstance): ChatProvider {
  return {
    id,
    label: name,
    defaultBaseUrl: baseUrl,
    streamChat: (req) =>
      streamOpenAICompat(
        { ...req, baseUrl },
        { label: name, defaultBaseUrl: baseUrl, unreachableHint: () => '' },
      ),
  }
}

/** What talks to `ref`, with `added` from the settings in use; null for a provider since deleted. */
export function getProvider(
  ref: ChatProviderRef,
  added?: readonly ChatProviderInstance[],
): ChatProvider | null {
  if (!isCustomProvider(ref)) return PROVIDERS[ref] ?? null
  const instance = added?.find((p) => p.id === ref)
  return instance ? customProvider(instance) : null
}

export type { ChatProvider } from './types'
export { toWire } from './types'
