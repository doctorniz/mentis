// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))

import { decryptSecret, encryptSecret, verifiedStore, type SecretStore } from '@/lib/chat/key-store'

const newKey = (extractable = false) =>
  crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, extractable, ['encrypt', 'decrypt'])

describe('keys encrypted for storage', () => {
  it('round-trips, and the stored bytes do not contain the key', async () => {
    const key = await newKey()
    const rec = await encryptSecret(key, 'sk-test-123')
    expect(await decryptSecret(key, rec)).toBe('sk-test-123')
    const stored = new TextDecoder('latin1').decode(rec.data)
    expect(stored).not.toContain('sk-test')
    expect(rec.data.byteLength).toBeGreaterThan('sk-test-123'.length)
  })

  it('uses a new IV each time, so the same key never looks the same twice', async () => {
    const key = await newKey()
    const a = await encryptSecret(key, 'sk-same')
    const b = await encryptSecret(key, 'sk-same')
    expect(Array.from(a.iv)).not.toEqual(Array.from(b.iv))
    expect(Array.from(new Uint8Array(a.data))).not.toEqual(Array.from(new Uint8Array(b.data)))
  })

  it('does not decrypt under another key, or after tampering', async () => {
    const rec = await encryptSecret(await newKey(), 'sk-test-123')
    await expect(decryptSecret(await newKey(), rec)).rejects.toThrow()
    const key = await newKey()
    const good = await encryptSecret(key, 'sk-test-123')
    const bytes = new Uint8Array(good.data)
    bytes[0] = bytes[0]! ^ 0xff
    await expect(decryptSecret(key, { iv: good.iv, data: bytes.buffer })).rejects.toThrow()
  })

  it('handles non-ASCII keys', async () => {
    const key = await newKey()
    expect(await decryptSecret(key, await encryptSecret(key, 'clé-🔑'))).toBe('clé-🔑')
  })
})

const NAME = 'llm:openai'

function memory(saved: Record<string, string> = {}) {
  const keys = new Map(Object.entries(saved))
  return {
    keys,
    get: vi.fn(async (n: string) => keys.get(n) ?? null),
    set: vi.fn(async (n: string, v: string) => void keys.set(n, v)),
    remove: vi.fn(async (n: string) => void keys.delete(n)),
  } satisfies SecretStore & { keys: Map<string, string> }
}

describe('keys in the Keychain, with the browser copy behind it', () => {
  it('saves to the Keychain and drops the browser copy after reading it back', async () => {
    const [os, web] = [memory(), memory({ [NAME]: 'old' })]
    await verifiedStore(os, web).save(NAME, 'new')
    expect(os.keys.get(NAME)).toBe('new')
    expect(web.keys.size).toBe(0)
    expect(os.get.mock.invocationCallOrder[0]).toBeLessThan(web.remove.mock.invocationCallOrder[0]!)
  })

  it('moves a browser key on first read; later reads need only the Keychain', async () => {
    const [os, web] = [memory(), memory({ [NAME]: 'sk' })]
    const store = verifiedStore(os, web)
    expect(await store.get(NAME)).toBe('sk')
    expect(os.keys.get(NAME)).toBe('sk')
    expect(web.keys.size).toBe(0)
    expect(await store.get(NAME)).toBe('sk')
    expect(web.get).toHaveBeenCalledTimes(1)
  })

  it('keeps the only copy when the Keychain refuses the key, loses it or returns another', async () => {
    const refuses = memory()
    refuses.set.mockRejectedValue(new Error('refused'))
    const loses = memory()
    loses.set.mockResolvedValue(undefined)
    const garbles = memory()
    garbles.set.mockImplementation(async (n) => void garbles.keys.set(n, 'other'))
    for (const os of [refuses, loses, garbles]) {
      const web = memory({ [NAME]: 'sk' })
      const store = verifiedStore(os, web)
      expect(await store.get(NAME)).toBe('sk')
      expect(web.keys.get(NAME)).toBe('sk')
      expect(await store.get(NAME)).toBe('sk')
      await store.save(NAME, 'sk-2')
      expect(web.keys.get(NAME)).toBe('sk-2')
      expect(await store.get(NAME)).toBe('sk-2')
    }
  })

  it('does not move a key when the Keychain could not be read', async () => {
    const [os, web] = [memory(), memory({ [NAME]: 'sk' })]
    os.get.mockRejectedValue(new Error('locked'))
    expect(await verifiedStore(os, web).get(NAME)).toBe('sk')
    expect(os.set).not.toHaveBeenCalled()
    expect(web.keys.get(NAME)).toBe('sk')
  })

  it('a refused save is not hidden by the older key in the Keychain', async () => {
    const [os, web] = [memory({ [NAME]: 'old' }), memory()]
    os.set.mockRejectedValue(new Error('refused'))
    const store = verifiedStore(os, web)
    await store.save(NAME, 'new')
    expect(await store.get(NAME)).toBe('new')
  })

  it('clears both copies, and a move under way does not bring the key back', async () => {
    const [os, web] = [memory(), memory({ [NAME]: 'sk' })]
    const store = verifiedStore(os, web)
    const [read] = await Promise.all([store.get(NAME), store.clear(NAME)])
    expect(read).toBe('sk')
    expect(os.keys.size + web.keys.size).toBe(0)
  })

  it('a key saved while an older one is moving wins', async () => {
    const [os, web] = [memory(), memory({ [NAME]: 'old' })]
    const store = verifiedStore(os, web)
    await Promise.all([store.get(NAME), store.save(NAME, 'new')])
    expect(await store.get(NAME)).toBe('new')
  })

  it('goes on after a failure', async () => {
    const [os, web] = [memory(), memory()]
    web.get.mockRejectedValueOnce(new Error('no storage'))
    const store = verifiedStore(os, web)
    await expect(store.get(NAME)).rejects.toThrow('no storage')
    await store.save(NAME, 'sk')
    expect(await store.get(NAME)).toBe('sk')
  })
})

/** Node has no IndexedDB, so the browser copy always fails here: an answer came from the OS store. */
describe('which store each app uses', () => {
  const app = (mobile: boolean, tauri: boolean, userAgent: string) => {
    vi.stubGlobal('__MENTIS_MOBILE__', mobile)
    vi.stubGlobal('window', tauri ? { __TAURI_INTERNALS__: {} } : {})
    vi.stubGlobal('navigator', { userAgent, maxTouchPoints: 5 })
  }
  const commands = () => invoke.mock.calls.map(([cmd]) => cmd as string)

  beforeEach(() => {
    vi.resetModules()
    const keychain = memory()
    invoke.mockReset()
    invoke.mockImplementation(async (cmd: string, args: { name: string; value: string }) => {
      if (cmd === 'secret_get') return keychain.get(args.name)
      if (cmd === 'secret_set') return keychain.set(args.name, args.value)
      if (cmd === 'secret_delete') return keychain.remove(args.name)
      throw new Error(`unexpected command ${cmd}`)
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['iPhone', 'Mozilla/5.0 (iPhone)'],
    ['iPad', 'Mozilla/5.0 (Macintosh)'],
  ])('%s: the Keychain, read back after saving', async (_, userAgent) => {
    app(true, true, userAgent)
    const keys = await import('@/lib/chat/key-store')
    await keys.setChatKey('openai', { apiKey: 'sk' })
    expect(commands()).toEqual(['secret_set', 'secret_get'])
    expect(await keys.getChatKey('openai')).toEqual({ apiKey: 'sk' })
    expect(await keys.hasChatKey('openai')).toBe(true)
    await keys.clearChatKey('openai')
    expect(commands()).toContain('secret_delete')
  })

  it('desktop: as before, with no reading back', async () => {
    app(false, true, 'Mozilla/5.0 (Windows NT 10.0)')
    const keys = await import('@/lib/chat/key-store')
    await keys.setChatKey('openai', { apiKey: 'sk' })
    expect(commands()).toEqual(['secret_set'])
    expect(await keys.getChatKey('openai')).toEqual({ apiKey: 'sk' })
  })

  it.each([
    ['Android', true, true, 'Mozilla/5.0 (Linux; Android 15)'],
    ['the website on an iPhone', false, false, 'Mozilla/5.0 (iPhone)'],
  ])('%s: never the OS store', async (_, mobile, tauri, userAgent) => {
    app(mobile, tauri, userAgent)
    const keys = await import('@/lib/chat/key-store')
    await expect(keys.setChatKey('openai', { apiKey: 'sk' })).rejects.toThrow()
    await expect(keys.getChatKey('openai')).rejects.toThrow()
    await keys.clearChatKey('openai')
    expect(invoke).not.toHaveBeenCalled()
  })
})
