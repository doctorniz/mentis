import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2, Plus } from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { useCalendarStore } from '@/stores/calendar'
import { useTasksStore } from '@/stores/tasks'
import { useVaultStore } from '@/stores/vault'
import { useUiStore } from '@/stores/ui'
import { useJournalStore } from '@/stores/journal'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/browser/breakpoints'
import { useMediaQuery } from '@/lib/browser/use-media-query'
import { PageBar } from '@/components/shell/phone/phone-bar'
import { pill } from '@/components/views/view-tabs'
import { CalendarGrid } from '@/components/calendar/calendar-grid'
import { WeekGrid } from '@/components/calendar/week-grid'
import { DayGrid } from '@/components/calendar/day-grid'
import { EventDialog } from '@/components/calendar/event-dialog'
import type { CalendarEvent } from '@/types/calendar'
import { calendarDir, parseEventDate, toDateStr } from '@/lib/calendar'
import { expandEvents } from '@/lib/calendar/recurrence'
import { OPEN_REMINDER_EVENT, takeOpen } from '@/lib/reminders/open'
import { useSwipe } from '@/lib/browser/use-swipe'
import { listDailyNoteDates } from '@/lib/notes/daily-note'
import { DAILY_NOTES_DIR } from '@/types/vault'
import { cn } from '@/utils/cn'

// ─── Types ───────────────────────────────────────────────────────────────────

type CalendarViewMode = 'day' | 'week' | 'month'
const LS_KEY = 'ink-calendar-view'

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

// ─── Helpers ─────────────────────────────────────────────────────────────────

function addDays(date: Date, n: number): Date {
  const d = new Date(date)
  d.setDate(d.getDate() + n)
  return d
}

/** The same day `n` months on, or that month's last day (31 Oct + 1 → 30 Nov, not 1 Dec). */
function addMonths(date: Date, n: number): Date {
  const d = new Date(date)
  const day = d.getDate()
  d.setDate(1)
  d.setMonth(d.getMonth() + n)
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()))
  return d
}

function isSameMonth(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()
}

function isSameWeek(a: Date, b: Date): boolean {
  const startA = new Date(a)
  startA.setDate(a.getDate() - a.getDay())
  const startB = new Date(b)
  startB.setDate(b.getDate() - b.getDay())
  return toDateStr(startA) === toDateStr(startB)
}

function formatHeading(viewMode: CalendarViewMode, refDate: Date, phone: boolean): string {
  if (viewMode === 'month') {
    return `${MONTH_NAMES[refDate.getMonth()]} ${refDate.getFullYear()}`
  }
  if (viewMode === 'day' && phone) {
    const thisYear = refDate.getFullYear() === new Date().getFullYear()
    return refDate.toLocaleDateString('en-US', {
      weekday: 'short',
      month: thisYear ? 'long' : 'short',
      day: 'numeric',
      year: thisYear ? undefined : 'numeric',
    })
  }
  if (viewMode === 'day') {
    return refDate.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    })
  }
  // week: match month headline — spans are obvious from column headers below
  return `${MONTH_NAMES[refDate.getMonth()]} ${refDate.getFullYear()}`
}

// ─── Component ───────────────────────────────────────────────────────────────

export function CalendarView() {
  const { vaultFs } = useVaultSession()
  const loadEvents = useCalendarStore((s) => s.loadEvents)
  const events = useCalendarStore((s) => s.events)
  const loading = useCalendarStore((s) => s.loading)
  const config = useVaultStore((s) => s.config)

  const loadTasks = useTasksStore((s) => s.loadTasks)
  const tasks = useTasksStore((s) => s.items)

  const dailyFolder = config?.dailyNotesFolder ?? DAILY_NOTES_DIR
  const [dailyNoteDates, setDailyNoteDates] = useState<Set<string>>(new Set())

  // Persisted view mode. Default: week on desktop, day below the mobile
  // breakpoint — seven crushed columns are unreadable on a phone.
  const [viewMode, setViewModeState] = useState<CalendarViewMode>(() => {
    if (typeof window === 'undefined') return 'week'
    const saved = localStorage.getItem(LS_KEY)
    if (saved === 'day' || saved === 'week' || saved === 'month') return saved
    return window.matchMedia(MOBILE_NAV_MEDIA_QUERY).matches ? 'day' : 'week'
  })

  const setViewMode = (m: CalendarViewMode) => {
    setViewModeState(m)
    try {
      localStorage.setItem(LS_KEY, m)
    } catch {
      /* noop */
    }
  }

  // Reference date — the "current" date in view
  const [refDate, setRefDate] = useState(new Date())
  // Repeating events, expanded for the weeks around the date shown (enough for any view).
  const shownEvents = useMemo(() => {
    const from = new Date(refDate.getFullYear(), refDate.getMonth(), -7)
    const to = new Date(refDate.getFullYear(), refDate.getMonth() + 1, 7)
    return expandEvents(events, toDateStr(from), toDateStr(to))
  }, [events, refDate])

  const phone = useMediaQuery(MOBILE_NAV_MEDIA_QUERY)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editEvent, setEditEvent] = useState<CalendarEvent | null>(null)
  const [clickedDate, setClickedDate] = useState<string | undefined>()

  const calendarFolder = calendarDir(config)
  useEffect(() => {
    void loadEvents(vaultFs)
    void loadTasks(vaultFs)
  }, [vaultFs, loadEvents, loadTasks, calendarFolder])

  useEffect(() => {
    void listDailyNoteDates(vaultFs, dailyFolder).then(setDailyNoteDates)
  }, [vaultFs, dailyFolder])

  // ── Navigation ──────────────────────────────────────────────────────────────

  const goPrev = useCallback(() => {
    setRefDate((d) =>
      viewMode === 'day' ? addDays(d, -1) : viewMode === 'week' ? addDays(d, -7) : addMonths(d, -1),
    )
  }, [viewMode])

  const goNext = useCallback(() => {
    setRefDate((d) =>
      viewMode === 'day' ? addDays(d, 1) : viewMode === 'week' ? addDays(d, 7) : addMonths(d, 1),
    )
  }, [viewMode])

  const goToday = useCallback(() => setRefDate(new Date()), [])

  // ── Event handlers ──────────────────────────────────────────────────────────

  const handleDayClick = useCallback((dateStr: string) => {
    setEditEvent(null)
    setClickedDate(dateStr)
    setDialogOpen(true)
  }, [])

  // Time-slot click from week view — passes a full YYYY-MM-DDTHH:mm string
  const handleTimeSlotClick = useCallback((dateTimeStr: string) => {
    setEditEvent(null)
    setClickedDate(dateTimeStr)
    setDialogOpen(true)
  }, [])

  // The day's journal opens in the journal view; it is created when first written in.
  const handleDailyNoteClick = useCallback((dateStr: string) => {
    useJournalStore.getState().openDay(dateStr)
  }, [])

  // An occurrence of a repeating event opens the series it belongs to.
  const handleEventClick = useCallback((ev: CalendarEvent) => {
    setEditEvent(useCalendarStore.getState().events.find((e) => e.path === ev.path) ?? ev)
    setClickedDate(undefined)
    setDialogOpen(true)
  }, [])

  // Touch: swipe left for the next day, week or month; right for the one before.
  const swipe = useSwipe({ onLeft: goNext, onRight: goPrev })

  // The sidebar's New › Event: this view opens, then starts an event today.
  const newEventRequested = useUiStore((s) => s.newEventRequested)
  useEffect(() => {
    if (!newEventRequested || !useUiStore.getState().takeNewEventRequest()) return
    setRefDate(new Date())
    setEditEvent(null)
    setClickedDate(toDateStr(new Date()))
    setDialogOpen(true)
  }, [newEventRequested])

  // A reminder's Open: show the event once it is loaded.
  useEffect(() => {
    function openRequested() {
      const path = takeOpen('event', (p) => events.some((e) => e.path === p))
      const ev = path && events.find((e) => e.path === path)
      if (!ev) return
      setRefDate(parseEventDate(ev.start) ?? new Date())
      setEditEvent(ev)
      setClickedDate(undefined)
      setDialogOpen(true)
    }
    openRequested()
    window.addEventListener(OPEN_REMINDER_EVENT, openRequested)
    return () => window.removeEventListener(OPEN_REMINDER_EVENT, openRequested)
  }, [events])

  // ── "Today" button visibility ───────────────────────────────────────────────

  const now = new Date()
  const isAtToday =
    viewMode === 'day'
      ? toDateStr(refDate) === toDateStr(now)
      : viewMode === 'week'
        ? isSameWeek(refDate, now)
        : isSameMonth(refDate, now)

  // ── Render ──────────────────────────────────────────────────────────────────

  const step = cn(
    'text-fg-secondary hover:bg-bg-hover hover:text-fg shrink-0 rounded-md transition-colors',
    phone ? 'flex size-11 items-center justify-center' : 'p-1 pointer-coarse:p-2.5',
  )

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {/* Toolbar — wraps on narrow screens instead of overflowing */}
      <div
        className={cn(
          'flex shrink-0 flex-wrap items-center justify-between',
          phone
            ? 'gap-y-1 px-4 pb-2'
            : 'border-border bg-bg-secondary gap-x-3 gap-y-2 border-b px-4 py-2.5',
        )}
      >
        <div className={cn('flex items-center', phone ? 'w-full' : 'gap-2')}>
          <h1
            className={cn(
              'text-fg',
              phone
                ? 'min-w-0 flex-1 truncate px-1 text-xl font-medium'
                : 'min-w-[12rem] text-sm font-semibold tabular-nums',
            )}
          >
            {formatHeading(viewMode, refDate, phone)}
          </h1>
          <button type="button" onClick={goPrev} className={step} aria-label="Previous">
            <ChevronLeft className="size-4" />
          </button>
          <button type="button" onClick={goNext} className={step} aria-label="Next">
            <ChevronRight className="size-4" />
          </button>
          {!isAtToday && (
            <button
              type="button"
              onClick={goToday}
              className={
                phone
                  ? 'text-accent h-11 px-3 text-sm'
                  : 'border-border text-fg-secondary hover:bg-bg-hover hover:text-fg rounded-md border px-2.5 py-1 text-xs transition-colors'
              }
            >
              Today
            </button>
          )}
        </div>

        <div className={cn('flex items-center gap-2', phone && 'w-full justify-between')}>
          {/* View switcher */}
          <div className={cn('flex', !phone && 'border-border bg-bg rounded-lg border p-0.5')}>
            {(['day', 'week', 'month'] as CalendarViewMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setViewMode(m)}
                aria-pressed={viewMode === m}
                className={cn(
                  'capitalize',
                  phone
                    ? pill(viewMode === m)
                    : [
                        'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                        viewMode === m
                          ? 'bg-accent text-accent-fg'
                          : 'text-fg-secondary hover:text-fg',
                      ],
                )}
              >
                {m}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setEditEvent(null)
              setClickedDate(toDateStr(new Date()))
              setDialogOpen(true)
            }}
            className={cn(
              'bg-accent text-accent-fg hover:bg-accent-hover flex items-center gap-1.5 px-3 font-medium transition-colors',
              phone ? 'h-11 rounded-full text-sm' : 'rounded-lg py-1.5 text-xs',
            )}
          >
            <Plus className="size-3.5" />
            New event
          </button>
        </div>
      </div>

      {/* Legend row — only for month/week views */}
      {viewMode !== 'day' && (
        <div
          className={cn(
            'flex shrink-0 items-center gap-4 px-4 py-1.5',
            !phone && 'border-border border-b',
          )}
        >
          <div className="flex items-center gap-1.5">
            <span className="bg-accent size-2 rounded-full" />
            <span className="text-fg-tertiary text-[10px]">Events</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="bg-bg-tertiary border-border size-2 rounded-full border" />
            <span className="text-fg-tertiary text-[10px]">Task due</span>
          </div>
          {dailyNoteDates.size > 0 && (
            <div className="flex items-center gap-1.5">
              <span className="bg-warning size-2 rounded-full" />
              <span className="text-fg-tertiary text-[10px]">Daily note</span>
            </div>
          )}
        </div>
      )}

      {/* Calendar body */}
      <div
        className={cn(
          'flex min-h-0 flex-1 touch-pan-y flex-col',
          phone && viewMode !== 'day' && 'safe-bottom',
        )}
        {...swipe.handlers}
      >
        {loading ? (
          <div className="flex flex-1 items-center justify-center">
            <Loader2 className="text-fg-muted size-6 animate-spin" />
          </div>
        ) : viewMode === 'month' ? (
          <CalendarGrid
            year={refDate.getFullYear()}
            month={refDate.getMonth()}
            events={shownEvents}
            tasks={tasks}
            dailyNoteDates={dailyNoteDates}
            onDayClick={handleDayClick}
            onEventClick={handleEventClick}
            onDailyNoteClick={(d) => void handleDailyNoteClick(d)}
          />
        ) : viewMode === 'week' ? (
          <WeekGrid
            referenceDate={refDate}
            events={shownEvents}
            tasks={tasks}
            dailyNoteDates={dailyNoteDates}
            onDayClick={handleDayClick}
            onTimeSlotClick={handleTimeSlotClick}
            onEventClick={handleEventClick}
            onDailyNoteClick={(d) => void handleDailyNoteClick(d)}
          />
        ) : (
          <DayGrid
            phone={phone}
            date={refDate}
            events={shownEvents}
            tasks={tasks}
            dailyNoteDates={dailyNoteDates}
            onAddEvent={handleDayClick}
            onEventClick={handleEventClick}
            onDailyNoteClick={(d) => void handleDailyNoteClick(d)}
          />
        )}
      </div>

      {/* The day has room for it; the week and month fill the screen. */}
      {phone && viewMode === 'day' && <PageBar />}

      <EventDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        event={editEvent}
        defaultDate={clickedDate}
      />
    </div>
  )
}
