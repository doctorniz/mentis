import { lazy, Suspense, useState } from 'react'
import {
  FilePlus2,
  FolderInput,
  FolderPlus,
  PenLine,
  Smile,
  Star,
  StarOff,
  Trash2,
} from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { views } from '@/core/registries'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { stepBack } from '@/lib/browser/view-history'
import {
  baseName,
  createFolderIn,
  deleteVaultPath,
  parentFolder,
  renameVaultFile,
  renameVaultFolder,
} from '@/lib/notes/file-actions'
import { UNFILED } from '@/lib/notes/notebooks'
import { titleFromVaultPath } from '@/lib/notes/editor-tab-from-path'
import { useFileTreeStore } from '@/stores/file-tree'
import { usePhoneHomeStore } from '@/stores/phone-home'
import { toast } from '@/stores/toast'
import { useUiStore } from '@/stores/ui'
import { MoveSheet } from './move-sheet'
import { NameSheet } from './name-sheet'
import { Sheet, SheetRow } from './sheet'
import { usePinToggle } from './use-pinned-notebooks'

const AttachmentsOption = lazy(() => import('@/components/notes/attachments-option'))
const NotebookIconPicker = lazy(() => import('@/components/notes/notebook-icon-picker'))

type Step = 'menu' | 'rename' | 'move' | 'section' | 'icon' | 'delete'

function DeleteDialog({
  path,
  name,
  isFolder,
  onConfirm,
  onClose,
}: {
  path: string
  name: string
  isFolder: boolean
  onConfirm: (attachments: string[]) => Promise<void>
  onClose: () => void
}) {
  const { vaultFs } = useVaultSession()
  /** Files to delete with the note; null until it is known what there is. */
  const [attachments, setAttachments] = useState<string[] | null>(null)
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Delete ${name}?`}
      description={`${isFolder ? 'Everything in it is deleted too. ' : ''}This cannot be undone.`}
      busy={!isFolder && attachments === null}
      onConfirm={() => {
        onClose()
        onConfirm(attachments ?? []).catch((err: unknown) => {
          console.error('Delete failed:', err)
          toast.error(`Could not delete ${name}`)
        })
      }}
    >
      {!isFolder && (
        <Suspense fallback={null}>
          <AttachmentsOption fs={vaultFs} paths={[path]} onChange={setAttachments} />
        </Suspense>
      )}
    </ConfirmDialog>
  )
}

/** The ⋯ of the file on screen: rename, move, star, delete. */
export function NoteOptions({ path, onClose }: { path: string; onClose: () => void }) {
  const { vaultFs } = useVaultSession()
  const [step, setStep] = useState<Step>('menu')
  const starred = useFileTreeStore((s) => s.starredPaths.includes(path))
  const title = titleFromVaultPath(path)

  if (step === 'move') return <MoveSheet path={path} onClose={onClose} />
  if (step === 'rename') {
    return (
      <NameSheet
        title="Rename"
        initial={title}
        confirmLabel="Rename"
        onSubmit={async (name) => void (await renameVaultFile(vaultFs, path, name))}
        onClose={onClose}
      />
    )
  }
  if (step === 'delete') {
    return (
      <DeleteDialog
        path={path}
        name={title}
        isFolder={false}
        onClose={onClose}
        onConfirm={async (attachments) => {
          // Leave it first, or the next open file would flash up in its place.
          if (views.resolve(useUiStore.getState().activeView)?.def.id !== 'tree') stepBack()
          await deleteVaultPath(vaultFs, path, false, attachments)
        }}
      />
    )
  }
  return (
    <Sheet title={title} showTitle onClose={onClose}>
      <SheetRow icon={PenLine} label="Rename" onClick={() => setStep('rename')} />
      <SheetRow icon={FolderInput} label="Move" onClick={() => setStep('move')} />
      <SheetRow
        icon={starred ? StarOff : Star}
        label={starred ? 'Remove star' : 'Star'}
        onClick={() => {
          useFileTreeStore.getState().toggleStarred(path)
          onClose()
        }}
      />
      <SheetRow icon={Trash2} label="Delete" danger onClick={() => setStep('delete')} />
    </Sheet>
  )
}

/** The ⋯ of a notebook, a section or Unfiled (`folder` ''). */
export function NotebookOptions({
  folder,
  onNewFile,
  onClose,
}: {
  folder: string
  onNewFile: () => void
  onClose: () => void
}) {
  const { vaultFs } = useVaultSession()
  const [step, setStep] = useState<Step>('menu')
  const openFolder = usePhoneHomeStore((s) => s.openFolder)
  /** Its own page is showing, rather than a list it is in. */
  const inside = usePhoneHomeStore((s) => s.folder === folder)
  const pin = usePinToggle(folder)
  const name = baseName(folder)

  if (step === 'section') {
    return (
      <NameSheet
        title="New section"
        confirmLabel="Create"
        onSubmit={async (n) => void (await createFolderIn(vaultFs, folder, n))}
        onClose={onClose}
      />
    )
  }
  if (step === 'rename') {
    return (
      <NameSheet
        title="Rename"
        initial={name}
        confirmLabel="Rename"
        onSubmit={async (n) => {
          const renamed = await renameVaultFolder(vaultFs, folder, n)
          if (inside) openFolder(renamed)
        }}
        onClose={onClose}
      />
    )
  }
  if (step === 'icon') {
    return (
      <Sheet title="Icon" showTitle onClose={onClose}>
        <Suspense fallback={null}>
          <NotebookIconPicker folder={folder} onClose={onClose} />
        </Suspense>
      </Sheet>
    )
  }
  if (step === 'delete') {
    return (
      <DeleteDialog
        path={folder}
        name={name}
        isFolder
        onClose={onClose}
        onConfirm={async () => {
          if (inside) openFolder(parentFolder(folder) || null)
          await deleteVaultPath(vaultFs, folder, true)
        }}
      />
    )
  }
  return (
    <Sheet title={name || UNFILED} showTitle onClose={onClose}>
      <SheetRow
        icon={FilePlus2}
        label="New file"
        onClick={() => {
          onClose()
          onNewFile()
        }}
      />
      {folder && (
        <>
          <SheetRow icon={FolderPlus} label="New section" onClick={() => setStep('section')} />
          <SheetRow icon={PenLine} label="Rename" onClick={() => setStep('rename')} />
          <SheetRow icon={Smile} label="Icon" onClick={() => setStep('icon')} />
          {pin && (
            <SheetRow
              icon={pin.icon}
              label={pin.label}
              onClick={() => {
                pin.toggle()
                onClose()
              }}
            />
          )}
          <SheetRow icon={Trash2} label="Delete" danger onClick={() => setStep('delete')} />
        </>
      )}
    </Sheet>
  )
}
