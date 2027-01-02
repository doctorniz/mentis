/**
 * The providers chat offers: the built-in ones, and those the person added.
 * Their models are not listed here — those come from each provider's own API
 * (see `model-catalog.ts`).
 */

import type {
  ChatProviderId,
  ChatProviderInstance,
  ChatProviderRef,
  ChatSettings,
  CustomProviderId,
} from '@/types/chat'

export const isCustomProvider = (ref: ChatProviderRef): ref is CustomProviderId =>
  ref.startsWith('custom:')

/** What the app needs to know of a provider, built in or added. */
export interface ProviderInfo {
  id: ChatProviderRef
  label: string
  /** A hint under the provider picker, only where it prevents a mistake. */
  hint?: string
  /** `required`: cloud. `optional`: a local server, usually open. */
  key: 'required' | 'optional'
  keyPlaceholder: string
  defaultBaseUrl: string
  /** Runs on this machine or the user's network. */
  local: boolean
  /**
   * Vault chat may offer this provider its tools. It says our adapter speaks
   * them, not that every model does: one that refuses is asked again without.
   */
  supportsTools: boolean
}

export interface ProviderMeta extends ProviderInfo {
  id: ChatProviderId
}

export const PROVIDERS_META: readonly ProviderMeta[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    key: 'required',
    keyPlaceholder: 'sk-or-v1-…',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    local: false,
    supportsTools: true,
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    key: 'required',
    keyPlaceholder: 'sk-ant-…',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    local: false,
    supportsTools: false,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    key: 'required',
    keyPlaceholder: 'sk-…',
    defaultBaseUrl: 'https://api.openai.com/v1',
    local: false,
    supportsTools: true,
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    key: 'required',
    keyPlaceholder: 'AIza…',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    local: false,
    supportsTools: false,
  },
  {
    id: 'ollama',
    label: 'Ollama',
    hint: 'Run `ollama serve`. For another machine, use its address, e.g. http://192.168.1.5:11434.',
    key: 'optional',
    keyPlaceholder: '(optional)',
    defaultBaseUrl: 'http://localhost:11434',
    local: true,
    supportsTools: true,
  },
  {
    id: 'llamacpp',
    label: 'llama.cpp',
    hint: 'Run `llama-server -m <model.gguf>`.',
    key: 'optional',
    keyPlaceholder: '(optional)',
    defaultBaseUrl: 'http://localhost:8080',
    local: true,
    supportsTools: true,
  },
]

export function providerMeta(id: ChatProviderId): ProviderMeta {
  return PROVIDERS_META.find((p) => p.id === id)!
}

/** An added provider, described as the built-in ones are. */
export const customInfo = (p: ChatProviderInstance): ProviderInfo => ({
  id: p.id,
  label: p.name,
  key: p.keyRequired ? 'required' : 'optional',
  keyPlaceholder: '',
  defaultBaseUrl: p.baseUrl,
  local: false,
  // Nothing says whether a server the person added takes tools.
  supportsTools: false,
})

/** The provider `ref` names, or undefined for one that was deleted. */
export function providerInfo(
  ref: ChatProviderRef,
  added: readonly ChatProviderInstance[] | undefined,
): ProviderInfo | undefined {
  if (!isCustomProvider(ref)) return providerMeta(ref)
  const instance = added?.find((p) => p.id === ref)
  return instance && customInfo(instance)
}

/** Whether chatting needs a key. Local servers do not; an added provider says. */
export function providerNeedsApiKey(
  ref: ChatProviderRef,
  added?: readonly ChatProviderInstance[],
): boolean {
  return providerInfo(ref, added)?.key !== 'optional'
}

/** The address typed for the provider; undefined where a built-in one's default applies. */
export function typedBaseUrl(
  ref: ChatProviderRef,
  chat: Pick<ChatSettings, 'baseUrls' | 'providers'>,
): string | undefined {
  return isCustomProvider(ref)
    ? chat.providers?.find((p) => p.id === ref)?.baseUrl
    : chat.baseUrls?.[ref]
}

/** The URL requests go to: the one saved for this provider, else its default. */
export function effectiveBaseUrl(
  id: ChatProviderId,
  baseUrls: Partial<Record<ChatProviderId, string>> | undefined,
): string {
  return baseUrls?.[id]?.trim() || providerMeta(id).defaultBaseUrl
}
