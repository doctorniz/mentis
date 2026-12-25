import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs/types'
import { followPulledConfig, mergeConfig, sameConfig } from '@/lib/vault/pulled-config'
import { startStarredSync } from '@/lib/vault/starred'
import { useFileTreeStore } from '@/stores/file-tree'
import { useVaultStore } from '@/stores/vault'
import { CONFIG_FILE, DEFAULT_VAULT_CONFIG, type VaultConfig } from '@/types/vault'

const sync = { provider: 'dropbox' as const, remotePath: '/Apps/Mentis/V', pollIntervalMs: 30_000 }
const HERE: VaultConfig = { ...DEFAULT_VAULT_CONFIG, name: 'V', sync, starred: ['a.md'] }
const bytes = (config: unknown) => new TextEncoder().encode(JSON.stringify(config))
const config = () => useVaultStore.getState().config!
const stars = () => useFileTreeStore.getState().starredPaths

let saved: VaultConfig[]
let vaultFs: FileSystemAdapter
let stopStars: () => void

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, removeItem: () => {} })
  saved = []
  vaultFs = {
    writeTextFile: async (path: string, text: string) => {
      expect(path).toBe(CONFIG_FILE)
      saved.push(JSON.parse(text))
    },
  } as unknown as FileSystemAdapter
  useVaultStore.getState().setConfig(HERE)
  stopStars = startStarredSync(vaultFs, 'vaults/v')
})

afterEach(() => {
  stopStars()
  useVaultStore.getState().reset()
  vi.unstubAllGlobals()
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('followPulledConfig', () => {
  it('uses another device’s settings and stars, and writes nothing back', async () => {
    const follow = followPulledConfig(vaultFs)
    follow.pulled(bytes({ ...HERE, thoughtsFolder: 'Ideas', starred: ['b.md'] }))
    expect(config().thoughtsFolder).toBe('Ideas')
    expect(stars()).toEqual(['b.md'])
    await follow.runEnded()
    await settle()
    expect(saved).toEqual([])
  })

  it('a star given afterwards keeps the other device’s changes', async () => {
    const follow = followPulledConfig(vaultFs)
    follow.pulled(bytes({ ...HERE, thoughtsFolder: 'Ideas', starred: ['a.md', 'b.md'] }))
    await follow.runEnded()
    useFileTreeStore.getState().toggleStarred('c.md')
    await settle()
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({
      thoughtsFolder: 'Ideas',
      starred: ['a.md', 'b.md', 'c.md'],
    })
  })

  it('takes away every star when the other device has none', async () => {
    const { starred: _, ...without } = HERE
    followPulledConfig(vaultFs).pulled(bytes(without))
    expect(stars()).toEqual([])
    await settle()
    expect(saved).toEqual([])
  })

  it('leaves the name and sync section until the run is over', async () => {
    const follow = followPulledConfig(vaultFs)
    const theirs = { ...HERE, name: 'New', sync: { ...sync, pollIntervalMs: 60_000 } }
    follow.pulled(bytes(theirs))
    expect(config()).toMatchObject({ name: 'V', sync })
    await follow.runEnded()
    expect(config()).toMatchObject({ name: 'New', sync: theirs.sync })
    expect(saved).toEqual([])
  })

  it('writes them again when something was saved during the run', async () => {
    const follow = followPulledConfig(vaultFs)
    follow.pulled(bytes({ ...HERE, name: 'New' }))
    useFileTreeStore.getState().toggleStarred('c.md')
    await settle()
    expect(saved.at(-1)!.name).toBe('V')
    await follow.runEnded()
    expect(saved.at(-1)).toMatchObject({ name: 'New', starred: ['a.md', 'c.md'] })
  })

  it('keeps a name changed here during the run', async () => {
    const follow = followPulledConfig(vaultFs)
    follow.pulled(bytes({ ...HERE, name: 'Theirs' }))
    useVaultStore.getState().updateConfig({ name: 'Mine' })
    await follow.runEnded()
    expect(config().name).toBe('Mine')
  })

  it.each(['{"name": "V", "sta', 'null', '[]', '"text"'])(
    'ignores a damaged file: %s',
    async (raw) => {
      const follow = followPulledConfig(vaultFs)
      follow.pulled(new TextEncoder().encode(raw))
      await follow.runEnded()
      await settle()
      expect(config()).toEqual(HERE)
      expect(stars()).toEqual(['a.md'])
      expect(saved).toEqual([])
    },
  )
})

describe('mergeConfig', () => {
  it('keeps what was edited here and takes the rest', () => {
    const mine = { ...HERE, thoughtsFolder: 'Mine' }
    const theirs = { ...HERE, thoughtsFolder: 'Theirs', listsFolder: 'Theirs' }
    expect(mergeConfig(HERE, mine, theirs)).toEqual({ ...theirs, thoughtsFolder: 'Mine' })
  })

  it('is the other’s settings when nothing was edited, in whatever order they are', () => {
    const { name, ...rest } = { ...HERE, listsFolder: 'Theirs' }
    const theirs = { ...rest, name }
    expect(sameConfig(mergeConfig(HERE, HERE, theirs), theirs)).toBe(true)
    expect(sameConfig(HERE, theirs)).toBe(false)
  })
})
