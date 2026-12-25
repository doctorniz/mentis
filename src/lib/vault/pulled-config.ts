import type { FileSystemAdapter } from '@/lib/fs'
import { parseVaultConfig } from '@/lib/vault'
import { changedSettings, matchConfigFile, unwrittenSettings } from '@/lib/vault/change-config'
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
  let waiting: { before: VaultConfig; pulled: VaultConfig } | null = null

  return {
    /** `config.json` was pulled. */
    pulled(data: Uint8Array): void {
      const before = useVaultStore.getState().config
      if (!before) return
      let pulled: VaultConfig
      try {
        pulled = parseVaultConfig(new TextDecoder().decode(data))
      } catch {
        return // Damaged: what is in use here stays.
      }
      // A change made here a moment ago, not in the file yet, stays.
      pulled = { ...pulled, ...unwrittenSettings() }
      waiting = { before, pulled }
      useVaultStore.getState().setConfig({ ...pulled, name: before.name, sync: before.sync })
      useFileTreeStore.setState({ starredPaths: pulled.starred ?? [] })
    },

    /** The run that pulled it is over. */
    async runEnded(): Promise<void> {
      const now = useVaultStore.getState().config
      if (!waiting || !now) return
      const { before, pulled } = waiting
      waiting = null
      // Changed here meanwhile: that stays.
      const mine = changedSettings(before, now)
      const rest: Partial<VaultConfig> = {}
      if (!('name' in mine)) rest.name = pulled.name
      if (!('sync' in mine)) rest.sync = pulled.sync
      useVaultStore.getState().updateConfig(rest)
      // A save during the run wrote the older name and sync section.
      await matchConfigFile(vaultFs)
    },
  }
}
