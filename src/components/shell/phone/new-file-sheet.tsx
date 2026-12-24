import { useRef } from 'react'
import { Camera, Lightbulb, Mic, Upload } from 'lucide-react'
import { useNewFileActions, type NewMenuItem } from '@/lib/notes/use-new-file-actions'
import { useUiStore } from '@/stores/ui'
import { Sheet, SheetRow } from './sheet'

/**
 * Every kind of file, and the app's own kinds of item among them by the same
 * order numbers. Files go to `folder`; without one, to the default folder, and
 * what the app keeps in Thoughts is listed too.
 */
export default function NewFileSheet({
  folder,
  onClose,
}: {
  folder: string | null
  onClose: () => void
}) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const photoInputRef = useRef<HTMLInputElement>(null)
  const { fileTypeMenuItems, createThought, importFiles, busy } = useNewFileActions(
    onClose,
    folder ?? undefined,
  )

  // In a notebook these have buttons of their own, or belong to Thoughts.
  const thoughtItems: NewMenuItem[] = [
    {
      label: 'Thought',
      icon: Lightbulb,
      accent: 'text-yellow-500',
      order: 20,
      action: () => void createThought(),
    },
    {
      label: 'Recording',
      icon: Mic,
      accent: 'text-red-500',
      order: 60,
      action: () => {
        useUiStore.getState().requestRecord()
        onClose()
      },
    },
    {
      label: 'Photo',
      icon: Camera,
      accent: 'text-sky-500',
      order: 70,
      action: () => photoInputRef.current?.click(),
    },
  ]
  const items: NewMenuItem[] = [
    ...fileTypeMenuItems,
    ...(folder === null ? thoughtItems : []),
    {
      label: 'File',
      icon: Upload,
      accent: 'text-emerald-500',
      order: 80,
      action: () => fileInputRef.current?.click(),
    },
  ].sort((a, b) => a.order - b.order)

  const onPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) void importFiles(e.target.files)
    e.currentTarget.value = ''
  }

  return (
    <Sheet title="New" showTitle onClose={onClose}>
      <div className="min-h-0 overflow-y-auto" inert={busy}>
        {items.map(({ label, icon, accent, action }) => (
          <SheetRow key={label} icon={icon} iconClass={accent} label={label} onClick={action} />
        ))}
      </div>
      <input ref={fileInputRef} type="file" multiple className="hidden" onChange={onPicked} />
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={onPicked}
      />
    </Sheet>
  )
}
