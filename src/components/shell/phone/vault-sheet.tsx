import { FilePlus2, LogOut, Settings } from 'lucide-react'
import { useRegistryConfig, views } from '@/core/registries'
import type { ViewId } from '@/core/registries/views'
import { usePinnedTilesStore } from '@/stores/pinned-tiles'
import { useUiStore } from '@/stores/ui'
import { useVaultStore } from '@/stores/vault'
import { Sheet, SheetRow } from './sheet'
import { tileOptions } from './tiles'

/** Pages that cannot be pinned. */
const MORE_PAGES: ViewId[] = ['graph', 'files']

/** Behind the vault's initial on Home: every page not pinned there, settings, and closing the vault. */
export function VaultSheet({
  onClose,
  onNewFile,
  onOpenSettings,
  onCloseVault,
}: {
  onClose: () => void
  onNewFile: () => void
  onOpenSettings: () => void
  onCloseVault: () => void
}) {
  useRegistryConfig()
  const name = useVaultStore((s) => s.config?.name)
  const pinned = usePinnedTilesStore((s) => s.tiles)
  const then = (run: () => void) => () => {
    onClose()
    run()
  }
  return (
    <Sheet title={name ?? 'Vault'} showTitle onClose={onClose}>
      <div className="min-h-0 overflow-y-auto">
        {tileOptions()
          .filter((o) => !pinned.includes(o.key))
          .map(({ key, label, icon, run }) => (
            <SheetRow
              key={key}
              icon={icon}
              label={key === 'chat' ? 'Chat history' : label}
              onClick={then(run)}
            />
          ))}
        {MORE_PAGES.map((id) => {
          const def = views.get(id)
          return (
            def && (
              <SheetRow
                key={id}
                icon={def.icon}
                label={def.label}
                onClick={then(() => useUiStore.getState().setActiveView(id))}
              />
            )
          )
        })}
        <SheetRow icon={FilePlus2} label="New file" onClick={then(onNewFile)} />
        <SheetRow icon={Settings} label="Settings" onClick={then(onOpenSettings)} />
        <SheetRow icon={LogOut} label="Close vault" onClick={then(onCloseVault)} />
      </div>
    </Sheet>
  )
}
