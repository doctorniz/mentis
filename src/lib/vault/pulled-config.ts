import type { FileSystemAdapter } from '@/lib/fs'
import { parseVaultConfig, saveVaultConfig } from '@/lib/vault'
import { useFileTreeStore } from '@/stores/file-tree'
import { useVaultStore } from '@/stores/vault'
import type { VaultConfig } from '@/types/vault'

/**
 * Settings changed on another device, used here as soon as sync brings them. Every save
 * writes the whole of `config.json`, so one made from the older settings would undo them.
 *
 * The vault's name and its sync section wait for the end of the run: sync starts again
 * when they change, and would leave the run half told.
 */
export function followPulledConfig(vaultFs: FileSystemAdapter) {
  let waiting: { shown: VaultConfig; before: VaultConfig; pulled: VaultConfig } | null = null

  return {
    /** `config.json` was pulled. */
    pulled(data: Uint8Array): void {
      const before = useVaultStore.getState().config
      if (!before) return
      let config: VaultConfig
      try {
        config = parseVaultConfig(new TextDecoder().decode(data))
      } catch {
        return // Damaged: what is in use here stays.
      }
      useVaultStore.getState().setConfig({ ...config, name: before.name, sync: before.sync })
      waiting = { shown: useVaultStore.getState().config!, before, pulled: config }
      useFileTreeStore.setState({ starredPaths: config.starred ?? [] })
    },

    /** The run that pulled it is over. */
    async runEnded(): Promise<void> {
      const now = useVaultStore.getState().config
      if (!waiting || !now) return
      const { shown, before, pulled } = waiting
      waiting = null
      // Changed here meanwhile: that stays.
      const rest: Partial<VaultConfig> = {}
      if (same(now.name, before.name) && !same(pulled.name, now.name)) rest.name = pulled.name
      if (same(now.sync, before.sync) && !same(pulled.sync, now.sync)) rest.sync = pulled.sync
      if (Object.keys(rest).length === 0) return
      useVaultStore.getState().updateConfig(rest)
      // Saved since, so with the older name and sync section.
      if (now !== shown) await saveVaultConfig(vaultFs, useVaultStore.getState().config!)
    },
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const settingsOf = (...configs: VaultConfig[]) =>
  [...new Set(configs.flatMap((c) => Object.keys(c)))] as (keyof VaultConfig)[]

export function sameConfig(a: VaultConfig, b: VaultConfig): boolean {
  return settingsOf(a, b).every((key) => same(a[key], b[key]))
}

/** `mine`, with every setting not changed in it since `base` taken from `theirs`. */
export function mergeConfig(
  base: VaultConfig,
  mine: VaultConfig,
  theirs: VaultConfig,
): VaultConfig {
  const taken = settingsOf(mine, theirs).filter((key) => same(mine[key], base[key]))
  return { ...mine, ...Object.fromEntries(taken.map((key) => [key, theirs[key]])) }
}
