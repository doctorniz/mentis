import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileSystemAdapter } from '@/lib/fs/types'
import { changeConfig, changedSettings, sameConfig } from '@/lib/vault/change-config'
import { followPulledConfig } from '@/lib/vault/pulled-config'
import { startStarredSync } from '@/lib/vault/starred'
import { useFileTreeStore } from '@/stores/file-tree'
import { useVaultStore } from '@/stores/vault'
import { CONFIG_FILE, DEFAULT_VAULT_CONFIG, type VaultConfig } from '@/types/vault'

const sync = { provider: 'dropbox' as const, remotePath: '/Apps/Mentis/V', pollIntervalMs: 30_000 }
const HERE: VaultConfig = { ...DEFAULT_VAULT_CONFIG, name: 'V', sync, starred: ['a.md'] }
const config = () => useVaultStore.getState().config!
const stars = () => useFileTreeStore.getState().starredPaths

/** What `config.json` holds, and each save that wrote it. */
let disk: string
let saved: VaultConfig[]
/** Holds saves back until it settles. */
let held: Promise<void>
let vaultFs: FileSystemAdapter
let stopStars: () => void

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, removeItem: () => {} })
  disk = JSON.stringify(HERE)
  saved = []
  held = Promise.resolve()
  vaultFs = {
    readTextFile: async () => disk,
    writeTextFile: async (path: string, text: string) => {
      expect(path).toBe(CONFIG_FILE)
      await held
      disk = text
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

/** Sync writes the file, then tells of it. */
const pull = (follow: ReturnType<typeof followPulledConfig>, config: unknown) => {
  disk = JSON.stringify(config)
  follow.pulled(new TextEncoder().encode(disk))
}
const hold = () => {
  let release = () => {}
  held = new Promise((resolve) => (release = resolve))
  return release
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('followPulledConfig', () => {
  it('uses another device’s settings and stars, and writes nothing back', async () => {
    const follow = followPulledConfig(vaultFs)
    pull(follow, { ...HERE, thoughtsFolder: 'Ideas', starred: ['b.md'] })
    expect(config().thoughtsFolder).toBe('Ideas')
    expect(stars()).toEqual(['b.md'])
    await follow.runEnded()
    await settle()
    expect(saved).toEqual([])
  })

  it('a star given afterwards keeps the other device’s changes', async () => {
    const follow = followPulledConfig(vaultFs)
    pull(follow, { ...HERE, thoughtsFolder: 'Ideas', starred: ['a.md', 'b.md'] })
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
    pull(followPulledConfig(vaultFs), without)
    expect(stars()).toEqual([])
    await settle()
    expect(saved).toEqual([])
  })

  it('leaves the name and sync section until the run is over', async () => {
    const follow = followPulledConfig(vaultFs)
    const theirs = { ...HERE, name: 'New', sync: { ...sync, pollIntervalMs: 60_000 } }
    pull(follow, theirs)
    expect(config()).toMatchObject({ name: 'V', sync })
    await follow.runEnded()
    expect(config()).toMatchObject({ name: 'New', sync: theirs.sync })
    expect(saved).toEqual([])
  })

  it('writes them again when something was saved during the run', async () => {
    const follow = followPulledConfig(vaultFs)
    pull(follow, { ...HERE, name: 'New' })
    useFileTreeStore.getState().toggleStarred('c.md')
    await settle()
    expect(saved.at(-1)!.name).toBe('V')
    await follow.runEnded()
    expect(saved.at(-1)).toMatchObject({ name: 'New', starred: ['a.md', 'c.md'] })
  })

  it('keeps a name changed here during the run', async () => {
    const follow = followPulledConfig(vaultFs)
    pull(follow, { ...HERE, name: 'Theirs' })
    useVaultStore.getState().updateConfig({ name: 'Mine' })
    await follow.runEnded()
    expect(config().name).toBe('Mine')
  })

  it('keeps both when a setting is still being saved as the pull lands', async () => {
    const follow = followPulledConfig(vaultFs)
    const release = hold()
    const saving = changeConfig(vaultFs, { thoughtsFolder: 'Mine' })
    await settle()
    pull(follow, { ...HERE, name: 'New', listsFolder: 'Theirs', starred: ['z.md'] })
    const ended = follow.runEnded()
    release()
    await Promise.all([saving, ended])
    const both = { name: 'New', thoughtsFolder: 'Mine', listsFolder: 'Theirs', starred: ['z.md'] }
    expect(config()).toMatchObject(both)
    expect(JSON.parse(disk)).toMatchObject(both)
  })

  it('keeps stars still waiting to be saved, and the other device’s name and sync', async () => {
    const follow = followPulledConfig(vaultFs)
    const release = hold()
    useFileTreeStore.getState().toggleStarred('b.md')
    useFileTreeStore.getState().toggleStarred('c.md')
    await settle()
    const theirs = { ...HERE, name: 'W', sync: { ...sync, pollIntervalMs: 60_000 } }
    pull(follow, theirs)
    release()
    await settle()
    await follow.runEnded()
    const both = { name: 'W', sync: theirs.sync, starred: ['a.md', 'b.md', 'c.md'] }
    expect(config()).toMatchObject(both)
    expect(stars()).toEqual(both.starred)
    expect(JSON.parse(disk)).toMatchObject(both)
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

describe('changeConfig', () => {
  it('writes this vault’s settings when another is opened before its turn', async () => {
    const release = hold()
    const first = changeConfig(vaultFs, { listsFolder: 'One' })
    const second = changeConfig(vaultFs, { thoughtsFolder: 'Two' })
    useVaultStore.getState().setActiveVaultPath('vaults/other')
    useVaultStore.getState().setConfig({ ...HERE, name: 'Other' })
    release()
    await Promise.all([first, second])
    expect(JSON.parse(disk)).toMatchObject({
      name: 'V',
      listsFolder: 'One',
      thoughtsFolder: 'Two',
    })
    expect(config().name).toBe('Other')
  })

  it('goes on saving after a save that failed, with what that one changed', async () => {
    held = Promise.reject(new Error('disk full'))
    await expect(changeConfig(vaultFs, { listsFolder: 'One' })).rejects.toThrow('disk full')
    held = Promise.resolve()
    await changeConfig(vaultFs, { thoughtsFolder: 'Two' })
    expect(JSON.parse(disk)).toMatchObject({ listsFolder: 'One', thoughtsFolder: 'Two' })
  })
})

describe('changedSettings', () => {
  it('is only what differs, a setting taken away included', () => {
    const { starred: _, ...without } = HERE
    expect(changedSettings(HERE, { ...without, listsFolder: 'New' })).toEqual({
      listsFolder: 'New',
      starred: undefined,
    })
  })

  it('does not mind the order settings are in', () => {
    const { name, ...rest } = HERE
    expect(sameConfig(HERE, { ...rest, name })).toBe(true)
  })
})
