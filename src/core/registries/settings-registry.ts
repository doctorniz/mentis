import { createSettingsRegistry, type SettingsSection } from '@/core/registries/settings'

const registrations = import.meta.glob<{ default: readonly SettingsSection[] }>(
  '/src/modules/*/settings.ts',
  { eager: true },
)

/**
 * Every settings section, discovered from `src/modules/<name>/settings.ts`.
 * Kept out of `registries/index.ts` so it loads with the settings dialog, not
 * at startup.
 */
export const settings = createSettingsRegistry(
  Object.keys(registrations)
    .sort()
    .flatMap((key) => registrations[key].default),
)
