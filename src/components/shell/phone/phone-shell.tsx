import { lazy, Suspense, useEffect } from 'react'
import { ArrowLeft, Camera, Ellipsis, Images } from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { HOME_VIEW, useRegistryConfig, views } from '@/core/registries'
import { stepBack, trackViewHistory } from '@/lib/browser/view-history'
import { createFolderIn } from '@/lib/notes/file-actions'
import { notebookLabel } from '@/lib/notes/notebooks'
import { useEditorStore } from '@/stores/editor'
import { usePhoneHomeStore } from '@/stores/phone-home'
import { useUiStore } from '@/stores/ui'
import { IconButton } from './icon-button'
import { NoteOptions, NotebookOptions } from './item-options'
import { NameSheet } from './name-sheet'
import { addPhoto } from './photo'
import { Sheet, SheetRow } from './sheet'
import { VaultSheet } from './vault-sheet'

const MentisSheet = lazy(() => import('./mentis-sheet'))
const NewFileSheet = lazy(() => import('./new-file-sheet'))
const VoiceSheet = lazy(() => import('./voice-sheet'))

const useViewId = () => useUiStore((s) => views.resolve(s.activeView)?.def.id ?? HOME_VIEW)

/** The top of every page but Home: back, where this is, and a file's options. */
export function PhoneHeader() {
  useRegistryConfig()
  const viewId = useViewId()
  const path = useEditorStore((s) =>
    viewId === 'vault' ? s.tabs.find((t) => t.id === s.activeTabId)?.path : undefined,
  )
  if (viewId === 'tree') return null
  return (
    <header
      data-testid="phone-header"
      className="bg-bg text-fg flex h-14 shrink-0 items-center gap-1 px-2"
    >
      <IconButton icon={ArrowLeft} label="Back" onClick={() => void stepBack()} />
      <p className="min-w-0 flex-1 truncate text-base font-medium">
        {path === undefined ? views.get(viewId)?.label : notebookLabel(path)}
      </p>
      {path !== undefined && (
        <IconButton
          icon={Ellipsis}
          label="Note options"
          onClick={() => usePhoneHomeStore.getState().openSheet({ kind: 'note', path })}
        />
      )}
    </header>
  )
}

function PhotoSheet({ onClose }: { onClose: () => void }) {
  const { vaultFs } = useVaultSession()
  const add = (from: 'camera' | 'library') => () => {
    void addPhoto(vaultFs, null, from)
    onClose()
  }
  return (
    <Sheet title="Photo" showTitle onClose={onClose}>
      <SheetRow icon={Camera} label="Take a photo" onClick={add('camera')} />
      <SheetRow icon={Images} label="Choose a photo" onClick={add('library')} />
    </Sheet>
  )
}

/** The sheets of a phone's pages, one open at a time, and what every page needs kept track of. */
export function PhoneSheets({
  onCloseVault,
  onOpenSettings,
}: {
  onCloseVault: () => void
  onOpenSettings: () => void
}) {
  const { vaultFs } = useVaultSession()
  const sheet = usePhoneHomeStore((s) => s.sheet)
  const folder = usePhoneHomeStore((s) => s.folder)
  const { openSheet, closeSheet, openFolder, setSearching } = usePhoneHomeStore.getState()
  const onHome = useViewId() === 'tree'

  useEffect(() => trackViewHistory(), [])

  // Leaving Home ends its search: its results are gone when Home is shown again.
  useEffect(() => {
    if (!onHome) setSearching(false)
  }, [onHome, setSearching])

  // Ctrl+N and the palette's New.
  useEffect(() => {
    const onNew = () => openSheet({ kind: 'new-file', folder: onHome ? folder : null })
    window.addEventListener('ink:open-new-popover', onNew)
    return () => window.removeEventListener('ink:open-new-popover', onNew)
  }, [openSheet, onHome, folder])

  switch (sheet?.kind) {
    case 'vault':
      return (
        <VaultSheet
          onClose={closeSheet}
          onNewFile={() => openSheet({ kind: 'new-file', folder: null })}
          onOpenSettings={onOpenSettings}
          onCloseVault={onCloseVault}
        />
      )
    case 'new-notebook':
      return (
        <NameSheet
          title="New notebook"
          confirmLabel="Create"
          onSubmit={async (name) => openFolder(await createFolderIn(vaultFs, '', name))}
          onClose={closeSheet}
        />
      )
    case 'notebook':
      return (
        <NotebookOptions
          folder={sheet.folder}
          onNewFile={() => openSheet({ kind: 'new-file', folder: sheet.folder })}
          onClose={closeSheet}
        />
      )
    case 'note':
      return <NoteOptions path={sheet.path} onClose={closeSheet} />
    case 'new-file':
      return (
        <Suspense fallback={null}>
          <NewFileSheet folder={sheet.folder} onClose={closeSheet} />
        </Suspense>
      )
    case 'mentis':
      return (
        <Suspense fallback={null}>
          <MentisSheet folder={onHome ? folder : null} onClose={closeSheet} />
        </Suspense>
      )
    case 'voice':
      return (
        <Suspense fallback={null}>
          <VoiceSheet folder={sheet.folder} onClose={closeSheet} />
        </Suspense>
      )
    case 'photo':
      return <PhotoSheet onClose={closeSheet} />
    default:
      return null
  }
}
