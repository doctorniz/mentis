import { useState } from 'react'
import { AudioRecorderBar } from '@/components/audio/audio-recorder-bar'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { saveVoiceNote } from '@/lib/notes/media-notes'
import { toast } from '@/stores/toast'
import { Sheet } from './sheet'

/** Records a voice note straight away and saves it to `folder`, or to Thoughts for null. */
export default function VoiceSheet({
  folder,
  onClose,
}: {
  folder: string | null
  onClose: () => void
}) {
  const { vaultFs } = useVaultSession()
  const [saving, setSaving] = useState(false)

  async function save(bytes: Uint8Array, durationMs: number, mimeType: string) {
    setSaving(true)
    try {
      await saveVoiceNote(vaultFs, folder, bytes, durationMs, mimeType)
    } catch (err) {
      console.error('Saving the voice note failed:', err)
      toast.error('Could not save the voice note')
    }
    onClose()
  }

  return (
    <Sheet title="Voice note" showTitle onClose={() => !saving && onClose()}>
      <AudioRecorderBar
        onComplete={(bytes, ms, mime) => void save(bytes, ms, mime)}
        onCancel={onClose}
      />
    </Sheet>
  )
}
