import type { ComponentType } from 'react'
import type { FileSystemAdapter } from '@/lib/fs/types'
import type { VaultConfig } from '@/types/vault'

/**
 * Settings registry.
 *
 * Every section of the settings dialog is contributed by a module from
 * `src/modules/<name>/settings.ts`. A section is either a list of fields the
 * dialog renders itself, or a lazily loaded panel for settings that need
 * their own UI (AI providers, Dropbox), or both. A section names its tab from
 * the fixed list `SETTINGS_TABS`, and optionally a group within it.
 *
 * Fields read and write the vault config through `get` and `set`; the dialog
 * keeps a draft and saves it, so a module never touches `config.json` itself.
 */

export type ConfigPatch = Partial<VaultConfig>

interface FieldBase {
  id: string
  label: string
  hint?: string
  /** Hide the field unless this holds for the current draft. */
  visible?: (config: VaultConfig) => boolean
}

export type SettingsField =
  | (FieldBase & {
      kind: 'toggle'
      get: (config: VaultConfig) => boolean
      set: (config: VaultConfig, value: boolean) => ConfigPatch
    })
  | (FieldBase & {
      kind: 'number'
      get: (config: VaultConfig) => number
      set: (config: VaultConfig, value: number) => ConfigPatch
      min?: number
      max?: number
      suffix?: string
    })
  | (FieldBase & {
      kind: 'text'
      get: (config: VaultConfig) => string
      set: (config: VaultConfig, value: string) => ConfigPatch
      placeholder?: string
    })
  | (FieldBase & {
      kind: 'select'
      get: (config: VaultConfig) => string
      set: (config: VaultConfig, value: string) => ConfigPatch
      options: readonly { value: string; label: string }[]
    })
  | (FieldBase & {
      kind: 'folder'
      get: (config: VaultConfig) => string
      set: (config: VaultConfig, value: string) => ConfigPatch
    })
  | (FieldBase & {
      /** A button that does something now rather than changing the config. */
      kind: 'action'
      button: string
      busyButton: string
      run: (ctx: { vaultFs: FileSystemAdapter }) => Promise<void>
    })

export interface SettingsPanelProps {
  /** The draft being edited. */
  config: VaultConfig
  /** Change the draft; it is saved shortly after. */
  update: (patch: ConfigPatch) => void
  /** Change the draft and save it now, skipping the delay (before leaving the page, after moving files). */
  saveNow: (patch: ConfigPatch) => Promise<void>
  vaultId: string
}

export interface SettingsSection {
  /** Unique across all modules. */
  id: string
  /** The tab it is on. */
  tab: SettingsTabId
  /** Heading over the sections of a long tab that share it; groups follow their first section. */
  group?: string
  /** Position within the tab. */
  order: number
  title?: string
  description?: string
  fields?: readonly SettingsField[]
  /** Rendered after `fields`. Loaded when its tab is first shown. */
  panel?: () => Promise<{ default: ComponentType<SettingsPanelProps> }>
  /** Shown only where this holds, e.g. in the desktop app. A tab with no sections left is hidden. */
  when?: () => boolean
}

/** The tabs, in the order shown. Callers open settings by id; labels may change. */
export const SETTINGS_TABS = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'behaviour', label: 'Behaviour' },
  { id: 'models', label: 'Models & Providers' },
  { id: 'sync', label: 'Sync' },
] as const

export type SettingsTabId = (typeof SETTINGS_TABS)[number]['id']

export interface SettingsTab {
  id: SettingsTabId
  label: string
  sections: readonly SettingsSection[]
}

export interface SettingsRegistry {
  /** The tabs, without sections whose `when` fails, and without tabs left empty. */
  tabs(): readonly SettingsTab[]
}

export function createSettingsRegistry(sections: readonly SettingsSection[]): SettingsRegistry {
  const seen = new Set<string>()
  for (const s of sections) {
    if (seen.has(s.id)) throw new Error(`Settings section "${s.id}" is registered twice`)
    seen.add(s.id)
  }

  const sorted = [...sections].sort((a, b) => a.order - b.order)
  const tabs: SettingsTab[] = SETTINGS_TABS.map((tab) => ({
    ...tab,
    sections: sorted.filter((s) => s.tab === tab.id),
  }))

  return {
    tabs: () =>
      tabs
        .map((t) => ({ ...t, sections: t.sections.filter((s) => !s.when || s.when()) }))
        .filter((t) => t.sections.length > 0),
  }
}
