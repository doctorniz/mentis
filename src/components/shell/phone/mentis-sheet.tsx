import { useEffect, useRef, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { useAskAvailable } from '@/lib/chat/use-ask-available'
import { CaptureBar, type DestinationChip } from '@/modules/capture/capture-bar'
import { toast } from '@/stores/toast'
import { useUiStore } from '@/stores/ui'
import { useVaultChatStore } from '@/stores/vault-chat'
import { cn } from '@/utils/cn'
import { Sheet } from './sheet'

const DESTINATIONS: readonly DestinationChip[] = [
  { id: 'thought' },
  { id: 'task' },
  { id: 'calendar', label: 'Event' },
  { id: 'note' },
  { id: 'journal' },
  { id: 'bookmark' },
]

function AskField({ onAsk }: { onAsk: (question: string) => void }) {
  const [text, setText] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => inputRef.current?.focus(), [])
  const question = text.trim()
  return (
    <form
      className="bg-bg-tertiary flex items-center gap-2 rounded-[26px] py-1 pr-1.5 pl-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (question) onAsk(question)
      }}
    >
      <input
        ref={inputRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Ask"
        placeholder="Ask about your notes"
        className="placeholder:text-fg-tertiary h-11 min-w-0 flex-1 bg-transparent text-base outline-none"
      />
      <button
        type="submit"
        aria-label="Send"
        disabled={!question}
        className="bg-accent text-accent-fg flex size-[42px] shrink-0 items-center justify-center rounded-full disabled:opacity-40"
      >
        <ArrowUp className="size-[22px]" aria-hidden />
      </button>
    </form>
  )
}

/**
 * Talking to Mentis: Save files what is typed, Ask sends it to chat. Ask is
 * greyed out on a device that cannot reach an AI model. `folder` is the
 * notebook on screen, where a note goes.
 */
export default function MentisSheet({
  folder,
  initialDestination,
  onClose,
}: {
  folder: string | null
  /** Start with this destination picked, e.g. a task when opened from Tasks. */
  initialDestination?: string
  onClose: () => void
}) {
  const canAsk = useAskAvailable()
  const [mode, setMode] = useState<'save' | 'ask'>('save')
  const [explain, setExplain] = useState(false)
  const shown = mode === 'ask' && canAsk ? 'ask' : 'save'

  const segment = (value: 'save' | 'ask', label: string, enabled: boolean) => (
    <button
      type="button"
      role="radio"
      aria-checked={shown === value}
      aria-disabled={!enabled}
      onClick={() => {
        setExplain(!enabled)
        if (enabled) setMode(value)
      }}
      className={cn(
        'h-10 rounded-full px-[18px] text-sm',
        shown === value
          ? 'bg-accent text-accent-fg'
          : enabled
            ? 'text-fg-secondary'
            : 'text-fg-muted cursor-default',
      )}
    >
      {label}
    </button>
  )

  return (
    <Sheet title="Mentis" onClose={onClose}>
      <div className="flex items-center gap-3 pb-3.5">
        <div
          role="radiogroup"
          aria-label="What to do"
          className="bg-bg-tertiary flex shrink-0 rounded-full p-0.5"
        >
          {segment('save', 'Save', true)}
          {segment('ask', 'Ask', canAsk)}
        </div>
        {explain && !canAsk && (
          <button
            type="button"
            onClick={() => {
              onClose()
              window.dispatchEvent(new CustomEvent('ink:open-settings-ai'))
            }}
            className="text-accent min-h-11 text-left text-[13px]"
          >
            Set up AI in Settings to ask
          </button>
        )}
      </div>
      {shown === 'ask' ? (
        <AskField
          onAsk={(question) => {
            onClose()
            useVaultChatStore.getState().setPendingPrompt(question)
            useUiStore.getState().setActiveView('vault-chat')
          }}
        />
      ) : (
        <CaptureBar
          placement="bottom"
          framed={false}
          focusSignal={1}
          destinations={DESTINATIONS}
          initialDestination={initialDestination}
          scope={folder === null ? undefined : { notebook: folder }}
          placeholder="What's on your mind?"
          onSaved={(result, { destination, stay }) => {
            if (stay) return
            onClose()
            // A new note opens; anything else says where it went, with Undo where there is one.
            if (destination === 'note') return result.open?.()
            if (!result.message) return
            if (result.undo) {
              const { undo } = result
              toast.withAction(result.message, {
                label: 'Undo',
                run: () => void undo().catch(() => toast.error('Could not undo')),
              })
            } else toast.success(result.message)
          }}
          onEscapeEmpty={onClose}
        />
      )}
    </Sheet>
  )
}
