import type { SettingsSection } from '@/core/registries/settings'

const sections: readonly SettingsSection[] = [
  {
    id: 'chat.ai',
    tab: 'models',
    order: 10,
    panel: () => import('./settings-panel'),
  },
]

export default sections
