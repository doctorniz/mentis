import { lazy, Suspense } from 'react'
import { Brain, Camera, Mic, NotebookPen, PenTool } from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { useKeyboardOpen } from '@/lib/browser/use-keyboard-open'
import { createNoteIn } from '@/lib/notes/file-actions'
import { newFileFolder } from '@/lib/notes/new-files'
import { toast } from '@/stores/toast'
import { newDrawing } from './phone/drawing'
import { BarButton } from './phone/phone-bar'
import { addPhoto } from './phone/photo'
import { destinationForView } from './view-destination'

const MentisSheet = lazy(() => import('./phone/mentis-sheet'))
const VoiceSheet = lazy(() => import('./phone/voice-sheet'))

export type TabletSheet = 'mentis' | 'voice'

/**
 * The phone's bottom bar on a tablet, in the corner where a wide screen has
 * Capture, with a pen for a new canvas. Files go to the default folder; photos
 * and voice notes are thoughts.
 */
export default function TabletBar({
  hidden,
  sheet,
  onSheet,
}: {
  hidden: boolean
  sheet: string | null
  onSheet: (sheet: TabletSheet | null) => void
}) {
  const { vaultFs } = useVaultSession()
  const keyboardOpen = useKeyboardOpen()
  const close = () => onSheet(null)

  const addNote = () => {
    createNoteIn(vaultFs, newFileFolder()).catch((err: unknown) => {
      console.error('New note failed:', err)
      toast.error('Could not create the note')
    })
  }

  return (
    <>
      {!hidden && !keyboardOpen && (
        <div
          role="toolbar"
          aria-label="Add"
          data-testid="tablet-bar"
          className="border-border bg-bg fixed right-[calc(1.25rem+env(safe-area-inset-right))] bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 flex gap-2 rounded-full border p-1 shadow-lg"
        >
          <BarButton
            small
            icon={Camera}
            label="Photo"
            onClick={() => void addPhoto(vaultFs, null)}
          />
          <BarButton small icon={Mic} label="Voice note" onClick={() => onSheet('voice')} />
          <BarButton small icon={NotebookPen} label="New note" onClick={addNote} />
          <BarButton
            small
            icon={PenTool}
            label="New canvas"
            onClick={() => void newDrawing(vaultFs, null)}
          />
          <BarButton small icon={Brain} label="Mentis" accent onClick={() => onSheet('mentis')} />
        </div>
      )}
      <Suspense fallback={null}>
        {sheet === 'mentis' && (
          <MentisSheet folder={null} initialDestination={destinationForView()} onClose={close} />
        )}
        {sheet === 'voice' && <VoiceSheet folder={null} onClose={close} />}
      </Suspense>
    </>
  )
}
