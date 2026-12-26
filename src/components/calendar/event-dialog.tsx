import { useCallback, useEffect, useState } from 'react'
import { Link, MapPin } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { EditorDialog } from '@/components/ui/editor-dialog'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { useCalendarStore } from '@/stores/calendar'
import { EVENT_COLORS, EVENT_COLOR_DOT } from '@/types/calendar'
import type { CalendarEvent, CalendarEventColor } from '@/types/calendar'
import { toDateStr } from '@/lib/calendar'
import { cn } from '@/utils/cn'

interface EventDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Existing event to edit; null = create mode */
  event: CalendarEvent | null
  /** Pre-filled date when creating from a day cell click (YYYY-MM-DD) */
  defaultDate?: string
}

/** Where a new event starts when no time was chosen. */
const DEFAULT_START = '08:00'
const DEFAULT_END = '09:00'

function timeFromDateTimeStr(s: string): string {
  if (!s || !s.includes('T')) return DEFAULT_START
  return s.slice(11, 16) || DEFAULT_START
}

function combineDateAndTime(date: string, time: string): string {
  return `${date}T${time}`
}

/** `HH:mm` one hour on, and whether that crosses midnight. */
function anHourAfter(time: string): { time: string; nextDay: boolean } {
  const [h, m] = time.split(':').map(Number)
  const total = h * 60 + m + 60
  const hh = Math.floor(total / 60) % 24
  return {
    time: `${String(hh).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`,
    nextDay: total >= 24 * 60,
  }
}

/** The day after `date` (YYYY-MM-DD). */
function nextDate(date: string): string {
  const d = new Date(`${date}T12:00:00`)
  d.setDate(d.getDate() + 1)
  return toDateStr(d)
}

export function EventDialog({ open, onOpenChange, event, defaultDate }: EventDialogProps) {
  const { vaultFs } = useVaultSession()
  const addEvent = useCalendarStore((s) => s.addEvent)
  const updateEvent = useCalendarStore((s) => s.updateEvent)
  const removeEvent = useCalendarStore((s) => s.removeEvent)

  const today = toDateStr(new Date())

  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [location, setLocation] = useState('')
  const [url, setUrl] = useState('')
  const [startDate, setStartDate] = useState(defaultDate ?? today)
  const [endDate, setEndDate] = useState(defaultDate ?? today)
  const [startTime, setStartTime] = useState(DEFAULT_START)
  const [endTime, setEndTime] = useState(DEFAULT_END)
  const [allDay, setAllDay] = useState(false)
  const [color, setColor] = useState<CalendarEventColor>('violet')
  const [saving, setSaving] = useState(false)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    if (!open) return
    if (event) {
      setTitle(event.title)
      setBody(event.body)
      setLocation(event.location ?? '')
      setUrl(event.url ?? '')
      setAllDay(event.allDay)
      setColor(event.color)
      const sd = event.start.slice(0, 10)
      const ed = (event.end || event.start).slice(0, 10)
      setStartDate(sd)
      setEndDate(ed)
      setStartTime(timeFromDateTimeStr(event.start))
      setEndTime(timeFromDateTimeStr(event.end))
    } else {
      setTitle('')
      setBody('')
      setLocation('')
      setUrl('')
      setColor('violet')
      const d = defaultDate ?? today
      const isDatetime = d.includes('T')
      setStartDate(d.slice(0, 10))
      setEndDate(d.slice(0, 10))
      if (isDatetime) {
        // Time-slot click — pre-fill as 1-hour timed event
        const startT = d.slice(11, 16)
        const [h, m] = startT.split(':').map(Number) as [number, number]
        const endMin = h * 60 + m + 60
        const endT = `${String(Math.min(23, Math.floor(endMin / 60))).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}`
        setAllDay(false)
        setStartTime(startT)
        setEndTime(endT)
      } else {
        // A new event with no time chosen: an hour from 8am.
        setAllDay(false)
        setStartTime(DEFAULT_START)
        setEndTime(DEFAULT_END)
      }
    }
  }, [open, event, defaultDate, today])

  const handleSave = useCallback(async () => {
    if (!title.trim()) return
    setSaving(true)
    try {
      const start = allDay ? startDate : combineDateAndTime(startDate, startTime)
      const end = allDay ? endDate : combineDateAndTime(endDate, endTime)
      const finalEnd = end < start ? start : end

      const opts = {
        title: title.trim(),
        start,
        end: finalEnd,
        allDay,
        color,
        body,
        location: location.trim() || undefined,
        url: url.trim() || undefined,
      }

      if (event) {
        await updateEvent(vaultFs, event.path, opts)
      } else {
        await addEvent(vaultFs, opts)
      }
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }, [
    title,
    body,
    location,
    url,
    startDate,
    endDate,
    startTime,
    endTime,
    allDay,
    color,
    event,
    vaultFs,
    addEvent,
    updateEvent,
    onOpenChange,
  ])

  const handleDelete = useCallback(async () => {
    if (!event) return
    await removeEvent(vaultFs, event.path)
    onOpenChange(false)
  }, [event, vaultFs, removeEvent, onOpenChange])

  const isEdit = Boolean(event)

  /** After the start moves: an end that is not after it becomes an hour after it. */
  function keepEndAfterStart(date: string, time: string) {
    if (allDay || !time) return
    const end = endDate < date ? date : endDate
    if (end > date || endTime > time) return
    const next = anHourAfter(time)
    setEndTime(next.time)
    setEndDate(next.nextDay ? nextDate(date) : date)
  }

  return (
    <EditorDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? 'Edit Event' : 'New Event'}
      // Opening an event to read it must not raise the keyboard over it.
      focusFirst={!isEdit}
      saveLabel={isEdit ? 'Save' : 'Create'}
      saving={saving}
      canSave={title.trim() !== ''}
      onSave={() => void handleSave()}
      onDelete={isEdit ? () => setConfirming(true) : undefined}
    >
      {/* Title */}
      <input
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Event title"
        autoFocus={!isEdit}
        className="text-fg placeholder:text-fg-tertiary w-full bg-transparent text-lg font-semibold outline-none"
      />

      {/* Color swatches */}
      <div>
        <label className="text-fg-secondary mb-1.5 block text-xs font-medium">Color</label>
        <div className="flex gap-2">
          {EVENT_COLORS.map(({ value }) => (
            <button
              key={value}
              type="button"
              onClick={() => setColor(value)}
              className={cn(
                'size-6 rounded-full transition-all',
                EVENT_COLOR_DOT[value],
                color === value
                  ? 'ring-offset-bg scale-110 ring-2 ring-current ring-offset-2'
                  : 'opacity-60 hover:opacity-100',
              )}
              aria-label={value}
            />
          ))}
        </div>
      </div>

      {/* All-day toggle */}
      <div className="flex items-center justify-between">
        <label className="text-fg-secondary text-xs font-medium">All-day</label>
        <button
          type="button"
          role="switch"
          aria-label="All-day"
          aria-checked={allDay}
          onClick={() => setAllDay((v) => !v)}
          className={cn(
            'inline-flex h-6 w-11 items-center rounded-full border border-transparent p-0.5 transition-colors',
            allDay ? 'bg-accent' : 'bg-bg-tertiary border-border',
          )}
        >
          <span
            className={cn(
              'bg-accent-fg size-4 rounded-full shadow transition-transform duration-200',
              allDay ? 'translate-x-6' : 'translate-x-0',
            )}
          />
        </button>
      </div>

      {/* Date / time rows */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <div className="min-w-0">
          <label className="text-fg-secondary mb-1 block text-xs font-medium">Start date</label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value)
              if (endDate < e.target.value) setEndDate(e.target.value)
              keepEndAfterStart(e.target.value, startTime)
            }}
            className="border-border bg-bg-secondary text-fg focus:ring-accent/40 w-full min-w-0 rounded-lg border px-3 py-1.5 text-sm outline-none focus:ring-1"
          />
        </div>
        <div className="min-w-0">
          <label className="text-fg-secondary mb-1 block text-xs font-medium">End date</label>
          <input
            type="date"
            value={endDate}
            min={startDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="border-border bg-bg-secondary text-fg focus:ring-accent/40 w-full min-w-0 rounded-lg border px-3 py-1.5 text-sm outline-none focus:ring-1"
          />
        </div>
        {!allDay && (
          <>
            <div className="min-w-0">
              <label className="text-fg-secondary mb-1 block text-xs font-medium">Start time</label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => {
                  setStartTime(e.target.value)
                  keepEndAfterStart(startDate, e.target.value)
                }}
                className="border-border bg-bg-secondary text-fg focus:ring-accent/40 w-full min-w-0 rounded-lg border px-3 py-1.5 text-sm outline-none focus:ring-1"
              />
            </div>
            <div className="min-w-0">
              <label className="text-fg-secondary mb-1 block text-xs font-medium">End time</label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="border-border bg-bg-secondary text-fg focus:ring-accent/40 w-full min-w-0 rounded-lg border px-3 py-1.5 text-sm outline-none focus:ring-1"
              />
            </div>
          </>
        )}
      </div>

      {/* Location */}
      <div className="relative">
        <MapPin className="text-fg-muted pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2" />
        <input
          type="text"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          placeholder="Location"
          className="border-border bg-bg-secondary text-fg placeholder:text-fg-tertiary focus:ring-accent/40 w-full rounded-lg border py-2 pr-3 pl-8 text-sm outline-none focus:ring-1"
        />
      </div>

      {/* URL */}
      <div className="relative">
        <Link className="text-fg-muted pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2" />
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="URL (video call, ticket…)"
          className="border-border bg-bg-secondary text-fg placeholder:text-fg-tertiary focus:ring-accent/40 w-full rounded-lg border py-2 pr-3 pl-8 text-sm outline-none focus:ring-1"
        />
      </div>

      {/* Notes */}
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Notes…"
        rows={3}
        className="border-border bg-bg-secondary text-fg placeholder:text-fg-tertiary focus:ring-accent/40 w-full resize-none rounded-lg border px-3 py-2 text-sm outline-none focus:ring-1"
      />
      {/* Inside it: beside it, a tap here would count as one outside the editor, and close both. */}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Delete “${event?.title || 'Untitled'}”?`}
        description="This cannot be undone."
        onConfirm={() => void handleDelete()}
      />
    </EditorDialog>
  )
}
