import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Mic, SendHorizontal, X } from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { captureDestinations } from '@/core/registries'
import {
  DEFAULT_CAPTURE_DESTINATION,
  type CaptureContext,
  type CaptureDestination,
  type ParseResult,
  type PreviewChip,
  type WriteResult,
} from '@/core/registries/capture'
import { toast } from '@/stores/toast'
import { cn } from '@/utils/cn'
import { useUiStore } from '@/stores/ui'
import { useBoardStore } from '@/stores/board'

// The confirmation step loads the first time a destination needs it.
const CaptureConfirmDialog = lazy(() => import('./confirm-dialog'))
// The recorder, the first time the mic is used.
const AudioRecorderBar = lazy(() =>
  import('@/components/audio/audio-recorder-bar').then((m) => ({ default: m.AudioRecorderBar })),
)

/** Input that is nothing but a link: pasting one means bookmarking it. */
const URL_ONLY = /^\s*(https?:\/\/|www\.)\S+\s*$/i

/** A destination offered as a chip; `label` where its own name is not the clearest. */
export interface DestinationChip {
  id: string
  label?: string
}

export interface CaptureBarProps {
  /** Skip the picker and hide the sigil: everything goes here unless `/` picks another. */
  boundDestination?: string
  /** Values the bound destination is pre-filled with, e.g. `{ list: 'Shopping' }`. */
  scope?: Record<string, unknown>
  /** Commit to the bound destination on Enter with no confirmation. */
  immediate?: boolean
  placeholder?: string
  /** Docked at the top of a view (picker opens below) or the bottom (opens above). */
  placement?: 'top' | 'bottom'
  /** Draw the bar's own edge. Off when a sheet or overlay already frames it. */
  framed?: boolean
  /**
   * Show the mic: it records in place of the bar, then saves a voice thought
   * and opens Thoughts with it highlighted.
   */
  recordable?: boolean
  /** Focus the field now, and again whenever this number changes (the overlay being shown). */
  focusSignal?: number
  /** After a save: where it went, and whether Ctrl/⌘+Enter asked to stay open. */
  onSaved?: (result: WriteResult, info: { destination: string; stay: boolean }) => void
  /** Esc in an empty bar (the overlay hides). */
  onEscapeEmpty?: () => void
  /** A destination's confirmation dialog opened or closed. */
  onConfirmingChange?: (open: boolean) => void
  /** Start with this destination picked (removable), e.g. Tasks when opened from Tasks. */
  initialDestination?: string
  /** The phone's look: a large rounded field, with these destinations as chips under it. */
  destinations?: readonly DestinationChip[]
}

const UNDO_MS = 10_000

const CHIP_CLASS: Record<PreviewChip['tone'], string> = {
  urgent: 'rounded-md bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400 font-medium',
  high: 'rounded-md bg-orange-100 text-orange-600 dark:bg-orange-900/30 dark:text-orange-400 font-medium',
  medium: 'rounded-md bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400 font-medium',
  low: 'rounded-md bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400 font-medium',
  tag: 'rounded-full bg-accent/10 text-accent',
  date: 'rounded-md bg-bg-tertiary text-fg-muted',
  repeat: 'rounded-md bg-accent/15 text-accent font-medium',
}

/**
 * The capture bar. Its first character picks the mode: `/` opens the
 * destination picker, `>` opens the command palette, anything else goes to
 * the bound destination or Thoughts. A write finishes before the bar clears,
 * so nothing acknowledged can be lost.
 */
export function CaptureBar({
  boundDestination,
  scope,
  immediate = false,
  placeholder,
  placement = 'top',
  framed = true,
  recordable = false,
  focusSignal,
  onSaved,
  onEscapeEmpty,
  onConfirmingChange,
  initialDestination,
  destinations,
}: CaptureBarProps) {
  const { vaultFs } = useVaultSession()
  const inputRef = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  /** A destination picked with `/`, shown as a chip. */
  const [picked, setPicked] = useState<CaptureDestination | null>(() => {
    const d = initialDestination ? captureDestinations.get(initialDestination) : undefined
    return d && !d.pick && d.id !== boundDestination ? d : null
  })
  const [pickerIndex, setPickerIndex] = useState(0)
  const [busy, setBusy] = useState(false)
  /** The mic was tapped: the recorder stands in for the bar. */
  const [recording, setRecording] = useState(false)
  const [saved, setSaved] = useState<WriteResult | null>(null)
  /** A destination's confirmation step, open with what was typed. */
  const [confirming, setConfirming] = useState<{
    destination: CaptureDestination
    input: string
    parsed: ParseResult
    ctx: CaptureContext
  } | null>(null)
  const [fullParse, setFullParse] = useState<{ text: string; result: ParseResult } | null>(null)

  // Capture asked for from outside the view (a phone shortcut): the bar on screen takes it.
  const focusRequested = useUiStore((s) => s.captureFocusRequested)
  useEffect(() => {
    if (!focusRequested || !inputRef.current?.offsetParent) return
    if (useUiStore.getState().takeCaptureFocusRequest()) inputRef.current.focus()
  }, [focusRequested])

  const bound = boundDestination ? captureDestinations.get(boundDestination) : undefined
  const fallback = bound ?? captureDestinations.get(DEFAULT_CAPTURE_DESTINATION)!
  const pickerOpen = !picked && text.startsWith('/') && !/\s/.test(text)
  const pickerItems = pickerOpen ? captureDestinations.search(text.slice(1)) : []
  // A lone URL typed where nothing is bound goes to bookmarks, skipping the picker.
  const urlTarget =
    !picked && !bound && URL_ONLY.test(text) ? captureDestinations.get('bookmark') : undefined
  const destination = picked ?? urlTarget ?? fallback

  // Context identity changes only with what it carries.
  const scopeKey = JSON.stringify(scope ?? {})
  const ctx = useMemo<Omit<CaptureContext, 'now'>>(
    () => ({ vaultFs, scope: JSON.parse(scopeKey) as Record<string, unknown> }),
    [vaultFs, scopeKey],
  )

  useEffect(() => destination.preload?.(), [destination])
  useEffect(() => {
    if (focusSignal !== undefined) inputRef.current?.focus()
  }, [focusSignal])
  useEffect(() => onConfirmingChange?.(confirming !== null), [confirming, onConfirmingChange])
  /** Set by Ctrl/⌘+Enter: save and stay open for the next capture. */
  const stayRef = useRef(false)
  useEffect(() => setPickerIndex(0), [text])

  useEffect(() => {
    if (!saved) return
    const t = setTimeout(() => setSaved(null), UNDO_MS)
    return () => clearTimeout(t)
  }, [saved])

  // The quick parse shows at once; the full one (natural dates) replaces it when ready.
  const payload = pickerOpen ? '' : text
  const quick = useMemo(
    () => (payload.trim() ? destination.parseNow(payload, { ...ctx, now: new Date() }) : null),
    [payload, destination, ctx],
  )
  useEffect(() => {
    if (!payload.trim()) return
    let cancelled = false
    const t = setTimeout(() => {
      void destination
        .parse(payload, { ...ctx, now: new Date() })
        .then((result) => {
          if (!cancelled) setFullParse({ text: payload, result })
        })
        .catch(() => {})
    }, 120)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [payload, destination, ctx])
  const shown = fullParse?.text === payload ? fullParse.result : quick
  const chips = shown && destination.preview ? destination.preview(shown.values) : []

  function choose(d: CaptureDestination | undefined) {
    if (!d) return
    if (d.pick) {
      setText('')
      setPicked(null)
      d.pick({ ...ctx, now: new Date() })
        .then((result) => {
          if (result) finishSaved(result, d)
        })
        .catch((err: unknown) => {
          console.error(`${d.label} failed:`, err)
          toast.error(`Could not add ${d.label.toLowerCase()}`)
        })
      return
    }
    setPicked(d === bound ? null : d)
    setText('')
    inputRef.current?.focus()
  }

  function onChange(next: string) {
    if (!picked && next.startsWith('>')) {
      // `>` is the command palette; the bar is for capture.
      window.dispatchEvent(
        new CustomEvent('ink:open-command-palette', { detail: { query: next.slice(1) } }),
      )
      setText('')
      return
    }
    // `/word ` with a known sigil picks it, and the rest becomes the payload.
    const sigil = !picked && /^(\/\S+)\s(.*)$/s.exec(next)
    const named = sigil ? captureDestinations.bySigil(sigil[1]!) : undefined
    if (sigil && named?.pick) {
      choose(named)
      return
    }
    if (sigil && named) {
      setPicked(named === bound ? null : named)
      setText(sigil[2]!)
      return
    }
    setText(next)
  }

  async function commit() {
    if (busy || !text.trim()) return
    const target = destination
    setBusy(true)
    try {
      const full = { ...ctx, now: new Date() }
      const parsed = await target.parse(text, full)
      // A destination that asks for confirmation skips it only from a bar bound to it as immediate.
      if (!target.immediate && !(immediate && target === bound)) {
        setConfirming({ destination: target, input: text, parsed, ctx: full })
        return
      }
      const result = await target.write(parsed.values, full)
      if (!result) return
      finishSaved(result, target)
    } catch (err) {
      console.error(`Capture to ${target.label} failed:`, err)
      toast.error(`Could not save to ${target.label}`)
    } finally {
      setBusy(false)
    }
  }

  function finishSaved(result: WriteResult, target: CaptureDestination) {
    setText('')
    setPicked(null)
    setSaved(result.message ? result : null)
    onSaved?.(result, { destination: target.id, stay: stayRef.current })
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (pickerOpen && pickerItems.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const step = e.key === 'ArrowDown' ? 1 : -1
        setPickerIndex((i) => (i + step + pickerItems.length) % pickerItems.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        choose(pickerItems[pickerIndex])
        return
      }
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      stayRef.current = e.ctrlKey || e.metaKey
      void commit()
    } else if (e.key === 'Escape') {
      if (text) setText('')
      else if (picked) setPicked(null)
      else onEscapeEmpty?.()
    } else if (e.key === 'Backspace' && !text && picked) {
      setPicked(null)
    }
  }

  async function undo() {
    const s = saved
    setSaved(null)
    try {
      await s?.undo?.()
    } catch (err) {
      console.error('Undo failed:', err)
      toast.error('Could not undo')
    }
  }

  async function saveRecording(bytes: Uint8Array, durationMs: number, mimeType: string) {
    try {
      const board = useBoardStore.getState()
      const item = await board.addAudioThought(vaultFs, bytes, durationMs, undefined, mimeType)
      setRecording(false)
      board.setHighlight(item.path)
      useUiStore.getState().setActiveView('board')
      onSaved?.({}, { destination: DEFAULT_CAPTURE_DESTINATION, stay: false })
    } catch (err) {
      console.error('Saving the voice note failed:', err)
      toast.error('Could not save the voice note')
    }
  }

  const Icon = destination.icon
  const showMic = recordable && !text && destination.id === DEFAULT_CAPTURE_DESTINATION

  const chipFor = (id: string) => destinations?.some((d) => d.id === id) ?? false

  const frame = cn(
    'relative',
    !destinations && 'px-3 py-2.5 sm:px-4',
    framed && 'border-border',
    framed && (placement === 'top' ? 'border-b' : 'border-t'),
  )

  if (recording) {
    return (
      <div className={frame}>
        <Suspense fallback={<div className="h-14" />}>
          <AudioRecorderBar
            onComplete={(bytes, ms, mime) => void saveRecording(bytes, ms, mime)}
            onCancel={() => {
              setRecording(false)
              inputRef.current?.focus()
            }}
          />
        </Suspense>
      </div>
    )
  }

  return (
    <div className={frame}>
      <div
        className={cn(
          'flex items-center gap-2.5',
          destinations && 'bg-bg-tertiary rounded-[26px] py-1 pr-1.5 pl-4',
        )}
      >
        {picked && !chipFor(picked.id) ? (
          <button
            type="button"
            onClick={() => setPicked(null)}
            className="bg-accent/10 text-accent flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium"
            aria-label={`Capturing to ${picked.label}; remove`}
          >
            <Icon className="size-3.5" aria-hidden />
            {picked.label}
            <X className="size-3" aria-hidden />
          </button>
        ) : (
          !destinations && <Icon className="text-fg-tertiary size-4 shrink-0" aria-hidden />
        )}
        <input
          ref={inputRef}
          type="text"
          value={text}
          readOnly={busy}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={
            (destinations && picked?.hint) ||
            placeholder ||
            (picked ? `${picked.hint}` : 'Capture a thought…   / for destinations, > for commands')
          }
          aria-label="Capture"
          className={cn(
            'text-fg min-w-0 flex-1 bg-transparent outline-none',
            destinations
              ? 'placeholder:text-fg-tertiary h-11 text-base'
              : 'placeholder:text-fg-tertiary text-sm',
          )}
        />
        {destinations ? (
          <button
            type="button"
            onClick={() => void commit()}
            disabled={busy || pickerOpen || !text.trim()}
            className="bg-accent text-accent-fg flex size-[42px] shrink-0 items-center justify-center rounded-full disabled:opacity-40"
            aria-label={`Save to ${destination.label}`}
          >
            <ArrowUp className="size-[22px]" aria-hidden />
          </button>
        ) : showMic ? (
          <button
            type="button"
            onClick={() => setRecording(true)}
            className="text-fg-muted hover:text-fg shrink-0 rounded p-1 transition-colors"
            aria-label="Record a voice thought"
          >
            <Mic className="size-4" />
          </button>
        ) : (
          text.trim() &&
          !pickerOpen && (
            <button
              type="button"
              onClick={() => void commit()}
              disabled={busy}
              className="text-accent hover:text-accent/80 shrink-0 rounded p-1 transition-colors disabled:opacity-50"
              aria-label={`Save to ${destination.label}`}
            >
              <SendHorizontal className="size-4" />
            </button>
          )
        )}
      </div>

      {chips.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5 pl-3.5 sm:pl-6">
          {chips.map((chip, i) => (
            <span key={i} className={cn('px-1.5 py-0.5 text-[10px]', CHIP_CLASS[chip.tone])}>
              {chip.text}
            </span>
          ))}
        </div>
      )}

      {destinations && (
        <div role="radiogroup" aria-label="Save as" className="flex flex-wrap gap-2 pt-3.5">
          {destinations.map(({ id, label }) => {
            const d = captureDestinations.get(id)
            if (!d) return null
            const on = destination.id === id
            const ChipIcon = d.icon
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => {
                  setPicked(d)
                  inputRef.current?.focus()
                }}
                className={cn(
                  'flex h-11 items-center gap-2 rounded-full border px-3.5 text-[13.5px]',
                  on
                    ? 'bg-accent-light text-accent border-transparent'
                    : 'border-border text-fg-secondary',
                )}
              >
                <ChipIcon className="size-4" aria-hidden />
                {label ?? d.label}
              </button>
            )
          })}
        </div>
      )}

      {saved && (
        <p className="text-fg-muted mt-1.5 pl-6 text-xs" role="status">
          {saved.message}
          {saved.open && (
            <>
              {' · '}
              <button
                type="button"
                onClick={() => {
                  saved.open?.()
                  setSaved(null)
                }}
                className="text-accent hover:underline"
              >
                Open
              </button>
            </>
          )}
          {saved.undo && (
            <>
              {' · '}
              <button
                type="button"
                onClick={() => void undo()}
                className="text-accent hover:underline"
              >
                Undo
              </button>
            </>
          )}
        </p>
      )}

      {pickerOpen && (
        <div
          role="listbox"
          aria-label="Destinations"
          className={cn(
            'border-border bg-bg absolute left-3 z-50 w-72 rounded-lg border py-1 shadow-lg sm:left-4',
            placement === 'top' ? 'top-full mt-1' : 'bottom-full mb-1',
          )}
        >
          {pickerItems.length === 0 && (
            <p className="text-fg-muted px-3 py-2 text-xs">No destination matches</p>
          )}
          {pickerItems.map((d, i) => {
            const DIcon = d.icon
            return (
              <button
                key={d.id}
                type="button"
                role="option"
                aria-selected={i === pickerIndex}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(d)}
                onMouseMove={() => setPickerIndex(i)}
                className={cn(
                  'flex w-full items-center gap-2.5 px-3 py-1.5 text-left',
                  i === pickerIndex && 'bg-accent-light',
                )}
              >
                <DIcon className="text-fg-muted size-4 shrink-0" aria-hidden />
                <span className="text-fg text-sm">{d.label}</span>
                <span className="text-fg-muted font-mono text-xs">{d.sigil}</span>
                <span className="text-fg-muted ml-auto truncate text-xs">{d.hint}</span>
              </button>
            )
          })}
        </div>
      )}
      {confirming && (
        <Suspense fallback={null}>
          <CaptureConfirmDialog
            {...confirming}
            onSaved={(result) => {
              const target = confirming.destination
              setConfirming(null)
              finishSaved(result, target)
              inputRef.current?.focus()
            }}
            onCancel={() => {
              // Cancelling keeps what was typed.
              setConfirming(null)
              inputRef.current?.focus()
            }}
          />
        </Suspense>
      )}
    </div>
  )
}
