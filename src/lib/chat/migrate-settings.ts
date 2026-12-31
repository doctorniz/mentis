import {
  DEFAULT_CHAT_SETTINGS,
  type ChatPick,
  type ChatProviderId,
  type ChatProviderInstance,
  type ChatProviderRef,
  type ChatSettings,
  type CustomProviderId,
} from '@/types/chat'

const KNOWN: readonly string[] = [
  'openrouter',
  'anthropic',
  'openai',
  'gemini',
  'ollama',
  'llamacpp',
]

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(Boolean) : [])
/** Absent from `config.json` while empty. */
const filled = <T extends object>(v: T) => (Object.keys(v).length ? v : undefined)

/**
 * Read a saved `chat` block from `config.json`, which may predate this shape:
 *
 * - no `enabled`: chat stays off until it is switched on;
 * - the on-device model is gone, and with it `device`, `webllm` and
 *   `huggingface`: no provider is chosen;
 * - no `picks`: the chosen model is the only pick;
 * - one `baseUrl` becomes the URL of the provider that was chosen;
 * - no `providers`: none were added.
 *
 * What names a provider that is neither built in nor in `providers` is dropped.
 * If the model in use was from one, such as an added provider since deleted, the
 * first pick takes its place.
 */
export function migrateChatSettings(saved: unknown): ChatSettings {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>
  const providers: ChatProviderInstance[] = []
  const known = (p: unknown): p is ChatProviderRef =>
    KNOWN.includes(p as string) || providers.some((x) => x.id === p)
  for (const x of list(s.providers)) {
    const id = text(x.id) as CustomProviderId
    const name = text(x.name)
    const baseUrl = text(x.baseUrl)
    if (/^custom:[\w-]{1,50}$/.test(id) && name && baseUrl && !known(id)) {
      providers.push({ id, name, baseUrl, keyRequired: x.keyRequired !== false })
    }
  }

  let provider = known(s.provider) ? s.provider : null

  const baseUrls = { ...(s.baseUrls as Partial<Record<ChatProviderId, string>> | undefined) }
  // From before providers could be added, so it is a built-in one's.
  const old = provider as ChatProviderId
  if (text(s.baseUrl) && old) baseUrls[old] ||= text(s.baseUrl)

  let model = provider && typeof s.model === 'string' ? s.model : ''
  const picks: ChatPick[] = []
  const add = (p: unknown, m: unknown) => {
    if (!known(p) || typeof m !== 'string' || !m) return
    if (!picks.some((x) => x.provider === p && x.model === m)) picks.push({ provider: p, model: m })
  }
  for (const x of list(s.picks)) add(x.provider, x.model)
  add(provider, model)
  if (!provider && s.provider && picks[0]) ({ provider, model } = picks[0])

  const windows: Record<string, number> = {}
  for (const [k, v] of Object.entries((s.contextWindows ?? {}) as Record<string, number>)) {
    if (known(k.split('|')[0]) && Number.isFinite(v) && v > 0) windows[k] = Math.round(v)
  }

  return {
    ...DEFAULT_CHAT_SETTINGS,
    enabled: s.enabled === true,
    provider,
    model,
    picks,
    providers: filled(providers),
    contextWindows: filled(windows),
    baseUrls: filled(baseUrls),
    systemPrompt: typeof s.systemPrompt === 'string' ? s.systemPrompt : undefined,
    maxContextChars:
      typeof s.maxContextChars === 'number'
        ? s.maxContextChars
        : DEFAULT_CHAT_SETTINGS.maxContextChars,
  }
}
