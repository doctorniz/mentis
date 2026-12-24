import type { SettingsSection } from '@/core/registries/settings'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/browser/breakpoints'

const onPhone = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.(MOBILE_NAV_MEDIA_QUERY).matches

/** Phone-only settings: they belong to this device, so they live outside the vault. */
const sections: readonly SettingsSection[] = [
  {
    id: 'shell.pinned-tiles',
    tab: 'Phone',
    order: 71,
    title: 'Pinned to Home',
    when: onPhone,
    panel: () => import('./pinned-tiles-setting'),
  },
  {
    id: 'shell.theme',
    tab: 'Phone',
    order: 72,
    title: 'Theme',
    when: onPhone,
    panel: () => import('./theme-setting'),
  },
]

export default sections
