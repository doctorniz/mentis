import { FilePlus2, LogOut, Settings } from 'lucide-react'
import { useRegistryConfig, views } from '@/core/registries'
import type { ViewId } from '@/core/registries/views'
import { useUiStore } from '@/stores/ui'
import { useVaultStore } from '@/stores/vault'
import { Sheet, SheetRow } from './sheet'

/** Pages reached from here rather than from a tile; Chat is absent while it is off. */
const PAGES: { id: ViewId; label?: string }[] = [
  { id: 'bookmarks' },
  { id: 'vault-chat', label: 'Chat history' },
  { id: 'graph' },
  { id: 'files' },
]

/** Behind the vault's initial on Home: the other pages, settings, and closing the vault. */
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
  const then = (run: () => void) => () => {
    onClose()
    run()
  }
  return (
    <Sheet title={name ?? 'Vault'} showTitle onClose={onClose}>
      <div className="min-h-0 overflow-y-auto">
        {PAGES.map(({ id, label }) => {
          const def = views.get(id)
          return (
            def && (
              <SheetRow
                key={id}
                icon={def.icon}
                label={label ?? def.label}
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
