import { useEffect, useState } from 'react'
import { CHAT_KEY_CHANGED_EVENT, hasChatKey } from '@/lib/chat/key-store'
import { isCustomProvider, providerInfo, typedBaseUrl } from '@/lib/chat/providers/meta'
import type { ChatSettings } from '@/types/chat'
import { useVaultStore } from '@/stores/vault'

/** True for an address that means "this device", where a phone runs no AI server. */
export function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return (
      ['localhost', '0.0.0.0', '[::]', '[::1]'].includes(host) ||
      host.startsWith('127.') ||
      // 127.x.x.x written as an IPv6 address
      /^\[::ffff:7f[\da-f]{2}:/.test(host)
    )
  } catch {
    return true
  }
}

/**
 * Whether this device can ask: chat is on, a model is chosen, and its provider
 * can be reached from here. The settings may have synced from another device;
 * the key has not, and the address of a local server or an added provider may
 * mean that other device.
 */
export async function canAsk(
  chat: ChatSettings | undefined,
  hasKey: typeof hasChatKey = hasChatKey,
): Promise<boolean> {
  if (!chat?.enabled || !chat.provider || !chat.model) return false
  const { provider } = chat
  const info = providerInfo(provider, chat.providers)
  if (!info) return false
  const url = typedBaseUrl(provider, chat)?.trim() || info.defaultBaseUrl
  if ((info.local || isCustomProvider(provider)) && isLoopback(url)) return false
  return info.key === 'optional' || hasKey(provider).catch(() => false)
}

/** `canAsk` for the open vault, kept up as settings and keys change. False until known. */
export function useAskAvailable(): boolean {
  const chat = useVaultStore((s) => s.config?.chat)
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    let stale = false
    const check = () => void canAsk(chat).then((ok) => !stale && setAvailable(ok))
    check()
    window.addEventListener(CHAT_KEY_CHANGED_EVENT, check)
    return () => {
      stale = true
      window.removeEventListener(CHAT_KEY_CHANGED_EVENT, check)
    }
  }, [chat])
  return available
}
