import { PROVIDERS_META } from '@/lib/chat/providers/meta'
import type { ChatProviderInstance, CustomProviderId } from '@/types/chat'

export const newProviderId = (): CustomProviderId => `custom:${crypto.randomUUID()}`

/** Why an added provider cannot have this name; null when it can. `self` is the one being renamed. */
export function providerNameError(
  name: string,
  added: readonly ChatProviderInstance[] | undefined,
  self?: CustomProviderId,
): string | null {
  const wanted = name.trim().toLowerCase()
  if (!wanted) return 'Enter a name.'
  const taken = [
    ...PROVIDERS_META.map((p) => p.label),
    ...(added ?? []).filter((p) => p.id !== self).map((p) => p.name),
  ]
  return taken.some((n) => n.toLowerCase() === wanted) ? 'That name is already used.' : null
}

/** Why requests cannot go to this address; null when they can. */
export function baseUrlError(url: string): string | null {
  try {
    if (/^https?:$/.test(new URL(url.trim()).protocol)) return null
  } catch {
    /* not a URL */
  }
  return 'Enter a full address, starting with https:// or http://.'
}
