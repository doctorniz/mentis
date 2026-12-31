import type { SettingsSection } from '@/core/registries/settings'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/browser/breakpoints'

const onPhone = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.(MOBILE_NAV_MEDIA_QUERY).matches

/** They belong to this device, so they live outside the vault. */
const sections: readonly SettingsSection[] = [
  {
    id: 'shell.theme',
    tab: 'appearance',
    order: 10,
    title: 'Theme',
    panel: () => import('./theme-setting'),
  },
  {
    id: 'shell.tab-view',
    tab: 'appearance',
    order: 20,
    title: 'Editor',
    panel: () => import('./tab-view-setting'),
  },
  {
    id: 'shell.pinned-tiles',
    tab: 'appearance',
    order: 30,
    title: 'Pinned to Home',
    when: onPhone,
    panel: () => import('./pinned-tiles-setting'),
  },
]

export default sections
