import type { FileSystemAdapter } from '@/lib/fs'
import { loadVaultConfig, saveVaultConfig } from '@/lib/vault'
import { useVaultStore } from '@/stores/vault'
import type { VaultConfig } from '@/types/vault'

type Settings = Partial<VaultConfig>

/** One write at a time, so the last one holds the last change. */
let writing: Promise<unknown> = Promise.resolve()
const unwritten = new Set<{ vaultPath: string | null; patch: Settings }>()

/** Run `write` after the writes before it, with the vault's settings as they are by then. */
function inTurn(write: (config: VaultConfig) => Promise<void>): Promise<void> {
  const { activeVaultPath, config } = useVaultStore.getState()
  if (!config) return Promise.resolve()
  const turn = writing.then(() => {
    const now = useVaultStore.getState()
    // Another vault was opened meanwhile: its settings are not this one's.
    return write(now.activeVaultPath === activeVaultPath && now.config ? now.config : config)
  })
  writing = turn.catch(() => {})
  return turn
}

/** Change settings: used at once, then written to `config.json`. The only way to change them here. */
export async function changeConfig(vaultFs: FileSystemAdapter, patch: Settings): Promise<void> {
  const { activeVaultPath: vaultPath, updateConfig } = useVaultStore.getState()
  updateConfig(patch)
  const change = { vaultPath, patch }
  unwritten.add(change)
  try {
    await inTurn((config) => saveVaultConfig(vaultFs, config))
  } finally {
    unwritten.delete(change)
  }
}

/** What was changed here and is still being written. */
export function unwrittenSettings(): Settings {
  const { activeVaultPath } = useVaultStore.getState()
  const mine = [...unwritten].filter((change) => change.vaultPath === activeVaultPath)
  return Object.assign({}, ...mine.map((change) => change.patch))
}

/** Write the settings in use if `config.json` holds others. */
export function matchConfigFile(vaultFs: FileSystemAdapter): Promise<void> {
  return inTurn(async (config) => {
    if (!sameConfig(await loadVaultConfig(vaultFs), config)) await saveVaultConfig(vaultFs, config)
  })
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** The settings in `next` that are not as in `base`. */
export function changedSettings(base: VaultConfig, next: VaultConfig): Settings {
  const keys = [...new Set([...Object.keys(base), ...Object.keys(next)])] as (keyof VaultConfig)[]
  return Object.fromEntries(
    keys.filter((key) => !same(base[key], next[key])).map((key) => [key, next[key]]),
  )
}

export function sameConfig(a: VaultConfig, b: VaultConfig): boolean {
  return Object.keys(changedSettings(a, b)).length === 0
}
