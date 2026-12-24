import { House } from 'lucide-react'
import type { ViewComponent, ViewDefinition } from '@/core/registries/views'

declare module '@/core/registries/views' {
  interface ViewIds {
    tree: true
  }
}

/**
 * The phone's Home: the vault's folders as notebooks. A wide screen has the
 * file tree in its sidebar instead, so this stays out of the palette.
 */
const view: ViewDefinition = {
  id: 'tree',
  label: 'Home',
  icon: House,
  component: () =>
    import('@/components/shell/phone/phone-home') as Promise<{ default: ViewComponent }>,
  palette: false,
}

export default view
