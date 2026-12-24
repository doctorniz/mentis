import { Brain, Camera, FolderPlus, Mic, NotebookPen, type LucideIcon } from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { captureDestinations } from '@/core/registries'
import { useKeyboardOpen } from '@/lib/browser/use-keyboard-open'
import { createNoteIn } from '@/lib/notes/file-actions'
import { usePhoneHomeStore } from '@/stores/phone-home'
import { toast } from '@/stores/toast'
import { cn } from '@/utils/cn'

function BarButton({
  icon: Icon,
  label,
  onClick,
  accent = false,
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
  accent?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        'pointer-events-auto flex size-14 items-center justify-center rounded-full transition-transform active:scale-95',
        accent ? 'bg-accent text-accent-fg' : 'bg-bg-tertiary text-fg',
      )}
    >
      <Icon className="size-6" strokeWidth={1.8} aria-hidden />
    </button>
  )
}

/**
 * The bottom of Home and of each notebook: a photo, a voice note, a new
 * notebook (inside one: a new note), and Mentis. Hidden while the keyboard is
 * up, so it never covers what is being typed.
 */
export function PhoneBar() {
  const { vaultFs } = useVaultSession()
  const folder = usePhoneHomeStore((s) => s.folder)
  const openSheet = usePhoneHomeStore((s) => s.openSheet)
  if (useKeyboardOpen()) return null

  // Straight from the tap: a browser opens the camera or a file picker only then.
  const addPhoto = () => {
    captureDestinations
      .get('photo')
      ?.pick?.({ vaultFs, scope: {}, now: new Date() })
      .catch((err: unknown) => {
        console.error('Adding a photo failed:', err)
        toast.error('Could not add the photo')
      })
  }
  const addNote = () => {
    createNoteIn(vaultFs, folder ?? '').catch((err: unknown) => {
      console.error('New note failed:', err)
      toast.error('Could not create the note')
    })
  }

  return (
    <div
      role="toolbar"
      aria-label="Add"
      data-testid="phone-bar"
      className="from-bg pointer-events-none absolute inset-x-0 bottom-0 flex justify-center gap-4 bg-gradient-to-t from-55% to-transparent px-4 pt-[34px] pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
    >
      <BarButton icon={Camera} label="Photo" onClick={addPhoto} />
      <BarButton icon={Mic} label="Voice note" onClick={() => openSheet({ kind: 'voice' })} />
      {folder === null ? (
        <BarButton
          icon={FolderPlus}
          label="New notebook"
          onClick={() => openSheet({ kind: 'new-notebook' })}
        />
      ) : (
        <BarButton icon={NotebookPen} label="New note" onClick={addNote} />
      )}
      <BarButton icon={Brain} label="Mentis" accent onClick={() => openSheet({ kind: 'mentis' })} />
    </div>
  )
}
