import { describe, expect, it } from 'vitest'
import { canAsk, isLoopback } from '@/lib/chat/use-ask-available'
import { DEFAULT_CHAT_SETTINGS, type ChatSettings } from '@/types/chat'

const chat = (over: Partial<ChatSettings>): ChatSettings => ({
  ...DEFAULT_CHAT_SETTINGS,
  enabled: true,
  model: 'some-model',
  ...over,
})
const key = async () => true
const noKey = async () => false

describe('whether this device can ask', () => {
  it('needs chat on, a provider and a model', async () => {
    expect(await canAsk(undefined, key)).toBe(false)
    expect(await canAsk(chat({ provider: 'anthropic', enabled: false }), key)).toBe(false)
    expect(await canAsk(chat({ provider: null }), key)).toBe(false)
    expect(await canAsk(chat({ provider: 'anthropic', model: '' }), key)).toBe(false)
  })

  it('needs the key on this device: settings sync, keys do not', async () => {
    expect(await canAsk(chat({ provider: 'anthropic' }), noKey)).toBe(false)
    expect(await canAsk(chat({ provider: 'anthropic' }), key)).toBe(true)
    const broken = () => Promise.reject(new Error('no store'))
    expect(await canAsk(chat({ provider: 'anthropic' }), broken)).toBe(false)
  })

  it('needs no key for a server on the network, but not one at "this device"', async () => {
    expect(await canAsk(chat({ provider: 'ollama' }), noKey)).toBe(false)
    const lan = chat({ provider: 'ollama', baseUrls: { ollama: 'http://192.168.1.20:11434' } })
    expect(await canAsk(lan, noKey)).toBe(true)
  })

  it('knows the addresses that mean this device', () => {
    for (const url of [
      'http://localhost:11434',
      'http://127.0.0.1:8080',
      'http://0.0.0.0:11434',
      'http://[::1]:1',
      'http://[::ffff:127.0.0.1]:1',
      'x',
    ])
      expect(isLoopback(url)).toBe(true)
    expect(isLoopback('http://192.168.1.20:11434')).toBe(false)
  })
})
