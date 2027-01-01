import type { SettingsSection } from '@/core/registries/settings'

const sections: readonly SettingsSection[] = [
  {
    id: 'sync.cloud',
    tab: 'sync',
    order: 10,
    title: 'Cloud sync',
    panel: () => import('./settings-panel'),
  },
]

export default sections
