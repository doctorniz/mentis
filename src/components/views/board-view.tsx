import { useCallback, useEffect, useState } from 'react'
import { Camera, Loader2 } from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { ThoughtCard } from '@/components/board/thought-card'
import { AudioRecorderBar } from '@/components/audio/audio-recorder-bar'
import { BAR_CLEARANCE, ThoughtsBar } from '@/components/shell/phone/phone-bar'
import { addPhoto } from '@/components/shell/phone/photo'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/browser/breakpoints'
import { useMediaQuery } from '@/lib/browser/use-media-query'
import { useBoardStore } from '@/stores/board'
import { usePhoneHomeStore } from '@/stores/phone-home'
import { useUiStore } from '@/stores/ui'
import { useVaultStore } from '@/stores/vault'
import { cn } from '@/utils/cn'
import { CaptureBar } from '@/modules/capture/capture-bar'

export function BoardView() {
  const { vaultFs } = useVaultSession()
  const items = useBoardStore((s) => s.items)
  const loading = useBoardStore((s) => s.loading)
  const loadBoard = useBoardStore((s) => s.loadBoard)
  const addThought = useBoardStore((s) => s.addThought)
  const addAudioThought = useBoardStore((s) => s.addAudioThought)
  const thoughtsFolder = useVaultStore((s) => s.config?.thoughtsFolder)

  const phone = useMediaQuery(MOBILE_NAV_MEDIA_QUERY)
  const [isRecording, setIsRecording] = useState(false)

  useEffect(() => {
    void loadBoard(vaultFs)
  }, [vaultFs, loadBoard, thoughtsFolder])

  // A voice thought asked for from elsewhere (New, the capture bar): the view may have
  // only just loaded, so the request waits for it in the store.
  const recordRequested = useUiStore((s) => s.recordRequested)
  useEffect(() => {
    if (!recordRequested || !useUiStore.getState().takeRecordRequest()) return
    if (phone) usePhoneHomeStore.getState().openSheet({ kind: 'voice', folder: null })
    else setIsRecording(true)
  }, [recordRequested, phone])

  const handleRecordingComplete = useCallback(
    async (audioBytes: Uint8Array, durationMs: number, mimeType: string) => {
      await addAudioThought(vaultFs, audioBytes, durationMs, undefined, mimeType)
      setIsRecording(false)
    },
    [vaultFs, addAudioThought],
  )

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col">
      {/* A phone's header already says where this is. */}
      {!phone && <h1 className="text-fg shrink-0 px-4 pt-4 text-sm font-semibold">Thoughts</h1>}

      <div className={cn('min-h-0 flex-1 overflow-y-auto', phone && BAR_CLEARANCE)}>
        {/* Inline recording bar */}
        {isRecording && (
          <div className="px-4 pt-4">
            <AudioRecorderBar
              onComplete={(bytes, ms, mime) => void handleRecordingComplete(bytes, ms, mime)}
              onCancel={() => setIsRecording(false)}
            />
          </div>
        )}

        {loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="text-fg-muted size-6 animate-spin" />
          </div>
        ) : items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6">
            <p className="text-fg-tertiary text-sm">Your board is empty.</p>
          </div>
        ) : (
          <div className="p-4" style={{ columns: '280px', columnGap: '12px' }}>
            {items.map((item) => (
              <ThoughtCard key={item.path} item={item} />
            ))}
          </div>
        )}
      </div>

      {/* Where captures are reviewed: the same bar as everywhere, docked. On a phone, its bottom bar. */}
      {phone ? (
        <ThoughtsBar onNewThought={() => void addThought(vaultFs)} />
      ) : (
        <div className="border-border flex items-start border-t">
          <div className="min-w-0 flex-1">
            <CaptureBar placement="bottom" recordable framed={false} />
          </div>
          <div className="py-2.5 pr-3">
            <button
              type="button"
              onClick={() => void addPhoto(vaultFs, null, 'library')}
              className="text-fg-muted hover:text-fg shrink-0 rounded p-1 transition-colors"
              aria-label="Photo"
              title="Photo"
            >
              <Camera className="size-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
