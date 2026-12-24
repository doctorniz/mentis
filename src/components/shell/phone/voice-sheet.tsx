import { useState } from 'react'
import { AudioRecorderBar } from '@/components/audio/audio-recorder-bar'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { useBoardStore } from '@/stores/board'
import { toast } from '@/stores/toast'
import { useUiStore } from '@/stores/ui'
import { Sheet } from './sheet'

/** Records a voice note straight away and saves it to Thoughts. */
export default function VoiceSheet({ onClose }: { onClose: () => void }) {
  const { vaultFs } = useVaultSession()
  const [saving, setSaving] = useState(false)

  async function save(bytes: Uint8Array, durationMs: number, mimeType: string) {
    setSaving(true)
    try {
      const board = useBoardStore.getState()
      const item = await board.addAudioThought(vaultFs, bytes, durationMs, undefined, mimeType)
      window.dispatchEvent(new CustomEvent('ink:vault-changed'))
      toast.withAction('Voice note saved to Thoughts', {
        label: 'Open',
        run: () => {
          board.setHighlight(item.path)
          useUiStore.getState().setActiveView('board')
        },
      })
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
