import type { SettingsSection } from '@/core/registries/settings'

const sections: readonly SettingsSection[] = [
  {
    id: 'organizer.calendar',
    tab: 'behaviour',
    group: 'Vault',
    order: 16,
    title: 'Calendar',
    panel: () => import('./calendar-settings-panel'),
  },
]

export default sections
