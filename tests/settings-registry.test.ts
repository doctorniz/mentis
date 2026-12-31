import { describe, expect, it } from 'vitest'
import {
  createSettingsRegistry,
  type SettingsSection,
  type SettingsTabId,
} from '@/core/registries/settings'
import { settings } from '@/core/registries/settings-registry'
import { DEFAULT_VAULT_CONFIG } from '@/types/vault'

const section = (id: string, tab: SettingsTabId, order: number): SettingsSection => ({
  id,
  tab,
  order,
})

describe('createSettingsRegistry', () => {
  it('puts sections on their tab in order, whatever order the tabs are first named in', () => {
    const registry = createSettingsRegistry([
      section('ai', 'models', 1),
      section('vault.b', 'behaviour', 18),
      section('theme', 'appearance', 20),
      section('vault.a', 'behaviour', 10),
    ])
    expect(registry.tabs().map((t) => [t.id, t.label, t.sections.map((s) => s.id)])).toEqual([
      ['appearance', 'Appearance', ['theme']],
      ['behaviour', 'Behaviour', ['vault.a', 'vault.b']],
      ['models', 'Models & Providers', ['ai']],
    ])
  })

  it('leaves out a section where it does not apply, and a tab left with none', () => {
    const registry = createSettingsRegistry([
      { ...section('a', 'appearance', 1), when: () => false },
      { ...section('b', 'behaviour', 1), when: () => false },
      section('c', 'behaviour', 2),
    ])
    expect(registry.tabs().map((t) => [t.id, t.sections.map((s) => s.id)])).toEqual([
      ['behaviour', ['c']],
    ])
  })

  it('refuses a section id registered twice', () => {
    expect(() =>
      createSettingsRegistry([section('x', 'behaviour', 1), section('x', 'sync', 2)]),
    ).toThrow('Settings section "x" is registered twice')
  })
})

describe('registered settings', () => {
  it('has the four tabs in their usual order', () => {
    expect(settings.tabs().map((t) => [t.id, t.label])).toEqual([
      ['appearance', 'Appearance'],
      ['behaviour', 'Behaviour'],
      ['models', 'Models & Providers'],
      ['sync', 'Sync'],
    ])
  })

  it('keeps each group of Behaviour together', () => {
    const groups = settings
      .tabs()
      .find((t) => t.id === 'behaviour')!
      .sections.map((s) => s.group)
    expect(groups.filter((g, i) => g !== groups[i - 1])).toEqual(['Vault', 'Editor', 'Data'])
  })

  it('reads and writes every config field through the draft, leaving the rest alone', () => {
    const config = { ...DEFAULT_VAULT_CONFIG }
    for (const tab of settings.tabs()) {
      for (const s of tab.sections) {
        for (const field of s.fields ?? []) {
          if (field.kind === 'action') continue
          const patch =
            field.kind === 'toggle'
              ? field.set(config, !field.get(config))
              : field.kind === 'number'
                ? field.set(config, field.get(config) + 1)
                : field.set(config, field.get(config))
          // A patch only names top-level config keys, and nested objects keep their siblings.
          for (const [key, value] of Object.entries(patch)) {
            expect(key in DEFAULT_VAULT_CONFIG).toBe(true)
            const before = (config as Record<string, unknown>)[key]
            if (before && typeof before === 'object') {
              expect(Object.keys(value as object).sort()).toEqual(Object.keys(before).sort())
            }
          }
        }
      }
    }
  })

  it('stores the auto-save interval in milliseconds and shows seconds', () => {
    const interval = settings
      .tabs()
      .flatMap((t) => t.sections)
      .flatMap((s) => s.fields ?? [])
      .find((f) => f.id === 'autoSaveInterval')
    if (interval?.kind !== 'number') throw new Error('no auto-save interval field')
    const config = { ...DEFAULT_VAULT_CONFIG }
    expect(interval.get(config)).toBe(config.autoSave.intervalMs / 1000)
    expect(interval.set(config, 30)).toEqual({
      autoSave: { ...config.autoSave, intervalMs: 30_000 },
    })
  })
})
