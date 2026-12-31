import type { SettingsSection } from '@/core/registries/settings'

const sections: readonly SettingsSection[] = [
  {
    id: 'canvas.maintenance',
    tab: 'behaviour',
    group: 'Data',
    order: 31,
    title: 'Maintenance',
    fields: [
      {
        id: 'drawingCleanup',
        kind: 'action',
        label: 'Drawing data',
        hint: 'Removes pixel files left behind by deleted canvases and layers.',
        button: 'Clean up',
        busyButton: 'Cleaning…',
        run: async ({ vaultFs }) => (await import('./cleanup')).cleanUpDrawingData(vaultFs),
      },
    ],
  },
  {
    // Palm rejection for the canvas and PDF ink; only where there is a touch screen.
    id: 'canvas.pen',
    tab: 'behaviour',
    group: 'Editor',
    order: 20,
    title: 'Pen',
    when: () => typeof matchMedia === 'function' && matchMedia('(any-pointer: coarse)').matches,
    panel: () => import('./pen-setting'),
  },
]

export default sections
