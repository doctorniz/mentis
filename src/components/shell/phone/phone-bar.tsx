import type { ReactNode } from 'react'
import {
  Brain,
  Camera,
  Ellipsis,
  FolderPlus,
  Lightbulb,
  Mic,
  NotebookPen,
  PenTool,
  type LucideIcon,
} from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { useIsTablet } from '@/lib/browser/use-is-tablet'
import { useKeyboardOpen } from '@/lib/browser/use-keyboard-open'
import { createNoteIn } from '@/lib/notes/file-actions'
import { newFileFolder } from '@/lib/notes/new-files'
import { usePhoneHomeStore } from '@/stores/phone-home'
import { toast } from '@/stores/toast'
import { cn } from '@/utils/cn'
import { newDrawing } from './drawing'
import { addPhoto } from './photo'

export function BarButton({
  icon: Icon,
  label,
  onClick,
  accent = false,
  small = false,
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
  accent?: boolean
  /** A tablet's size. */
  small?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        'pointer-events-auto flex shrink-0 items-center justify-center rounded-full transition-transform active:scale-95',
        // Five of them fit the narrowest phone (320px) at a finger's size.
        small ? 'size-12' : 'size-[min(3.5rem,15vw)]',
        accent ? 'bg-accent text-accent-fg' : 'bg-bg-tertiary text-fg',
      )}
    >
      <Icon className="size-6" strokeWidth={1.8} aria-hidden />
    </button>
  )
}

/** The bar itself, with Mentis at its right end. Hidden while the keyboard is up, so it never covers what is being typed. */
function Bar({ children }: { children: ReactNode }) {
  const openSheet = usePhoneHomeStore((s) => s.openSheet)
  if (useKeyboardOpen()) return null
  return (
    <div
      role="toolbar"
      aria-label="Add"
      data-testid="phone-bar"
      className="from-bg pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center gap-[min(1rem,3.5vw)] bg-gradient-to-t from-55% to-transparent px-4 pt-[34px] pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
    >
      {children}
      <BarButton icon={Brain} label="Mentis" accent onClick={() => openSheet({ kind: 'mentis' })} />
    </div>
  )
}

/** Clears the bar at the end of what scrolls under it. */
export const BAR_CLEARANCE = 'pb-[calc(8rem+env(safe-area-inset-bottom))]'

function NewNoteButton({ folder }: { folder: string }) {
  const { vaultFs } = useVaultSession()
  const addNote = () => {
    createNoteIn(vaultFs, folder).catch((err: unknown) => {
      console.error('New note failed:', err)
      toast.error('Could not create the note')
    })
  }
  return <BarButton icon={NotebookPen} label="New note" onClick={addNote} />
}

/**
 * The bottom of Tasks and of the calendar's day. As on a tablet: photos and
 * voice notes are thoughts, and a note goes to the default folder.
 */
export function PageBar() {
  const { vaultFs } = useVaultSession()
  const openSheet = usePhoneHomeStore((s) => s.openSheet)
  return (
    <Bar>
      <BarButton icon={Camera} label="Photo" onClick={() => void addPhoto(vaultFs, null)} />
      <BarButton
        icon={Mic}
        label="Voice note"
        onClick={() => openSheet({ kind: 'voice', folder: null })}
      />
      <NewNoteButton folder={newFileFolder()} />
    </Bar>
  )
}

/**
 * The bottom of Home and of each notebook: a photo, a voice note and a new
 * notebook; inside one, a new note and every other kind of file. On a tablet
 * narrow enough for the phone's layout, a pen for a new canvas too. What is added
 * in a notebook stays in it; from Home, photos and voice notes are thoughts.
 */
export function PhoneBar() {
  const { vaultFs } = useVaultSession()
  const folder = usePhoneHomeStore((s) => s.folder)
  const openSheet = usePhoneHomeStore((s) => s.openSheet)
  const isTablet = useIsTablet()

  return (
    <Bar>
      <BarButton icon={Camera} label="Photo" onClick={() => void addPhoto(vaultFs, folder)} />
      <BarButton
        icon={Mic}
        label="Voice note"
        onClick={() => openSheet({ kind: 'voice', folder })}
      />
      {folder === null ? (
        <BarButton
          icon={FolderPlus}
          label="New notebook"
          onClick={() => openSheet({ kind: 'new-notebook' })}
        />
      ) : (
        <>
          <NewNoteButton folder={folder} />
          <BarButton
            icon={Ellipsis}
            label="New file"
            onClick={() => openSheet({ kind: 'new-file', folder })}
          />
        </>
      )}
      {isTablet && (
        <BarButton
          icon={PenTool}
          label="New canvas"
          onClick={() => void newDrawing(vaultFs, folder)}
        />
      )}
    </Bar>
  )
}

/** The bottom of Thoughts: everything added here is a thought. */
export function ThoughtsBar({ onNewThought }: { onNewThought: () => void }) {
  const openSheet = usePhoneHomeStore((s) => s.openSheet)
  return (
    <Bar>
      <BarButton icon={Camera} label="Photo" onClick={() => openSheet({ kind: 'photo' })} />
      <BarButton
        icon={Mic}
        label="Voice note"
        onClick={() => openSheet({ kind: 'voice', folder: null })}
      />
      <BarButton icon={Lightbulb} label="New thought" onClick={onNewThought} />
    </Bar>
  )
}
