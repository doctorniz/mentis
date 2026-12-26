import { useEffect, useMemo } from 'react'
import { CalendarView } from '@/components/views/calendar-view'
import { isIosApp } from '@/lib/fs/platform'
import { RemindersPanel, useReminderRows } from '@/components/reminders/reminders-panel'
import { groupReminders } from '@/lib/reminders/group'
import { ViewTabs, useRememberedTab } from '@/components/views/view-tabs'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/browser/breakpoints'
import { useMediaQuery } from '@/lib/browser/use-media-query'
import { OPEN_REMINDER_EVENT, pendingOpenKind } from '@/lib/reminders/open'

type Tab = 'calendar' | 'reminders'

export function CalendarPage() {
  const phone = useMediaQuery(MOBILE_NAV_MEDIA_QUERY)
  const [tab, setTab] = useRememberedTab<Tab>(
    'ink-calendar-tab',
    ['calendar', 'reminders'],
    'calendar',
  )

  const reminders = useReminderRows()
  const missedCount = useMemo(
    () => groupReminders(reminders.rows, reminders.now).missed.length,
    [reminders.rows, reminders.now],
  )

  // An event reminder's Open: show the calendar, which then opens the event.
  useEffect(() => {
    function openRequested() {
      if (pendingOpenKind() === 'event') setTab('calendar')
    }
    openRequested()
    window.addEventListener(OPEN_REMINDER_EVENT, openRequested)
    return () => window.removeEventListener(OPEN_REMINDER_EVENT, openRequested)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const tabs = [
    // A phone's header already says Calendar.
    { id: 'calendar', label: phone ? 'Events' : 'Calendar' },
    {
      id: 'reminders',
      label: 'Reminders',
      badge: { count: missedCount, label: `${missedCount} missed` },
    },
  ] as const

  // Reminders are not scheduled on iOS yet: the calendar alone.
  if (isIosApp()) return <CalendarView />

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewTabs tabs={tabs} active={tab} onChange={setTab} />
      <div className="min-h-0 flex-1">
        {tab === 'calendar' && <CalendarView />}
        {tab === 'reminders' && <RemindersPanel {...reminders} />}
      </div>
    </div>
  )
}
