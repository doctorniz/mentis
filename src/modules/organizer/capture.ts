import { CheckSquare } from 'lucide-react'
import type { CaptureDestination, ParseResult, PreviewChip } from '@/core/registries/capture'
import { extractNaturalDate, preloadDates } from '@/core/capture/dates'
import { toDateTimeStr } from '@/lib/calendar'
import { PRIORITY_LABELS, WEEKDAY_LABEL, type TaskPriority } from '@/types/tasks'
import { parseQuickAddText, type QuickAddResult } from './parse-quick-add'
import { calendarDestination } from './calendar-capture'

const PRIORITY_TONE: Record<TaskPriority, PreviewChip['tone']> = {
  1: 'urgent',
  2: 'high',
  3: 'medium',
  4: 'low',
}

function toParseResult(
  result: QuickAddResult,
  spans: ParseResult['matchedSpans'],
  list: unknown,
): ParseResult {
  return {
    values: { ...result, list: typeof list === 'string' ? list : null },
    matchedSpans: spans,
    residual: result.title,
  }
}

/**
 * A task: a checkbox line added to the inbox note (Settings › Behaviour). Explicit modifiers first (`!2 #home
 * >friday`, `every monday`); then, if no date was given, a natural-language
 * one — a day only, since a task has no time or range to keep the rest in.
 */
const task: CaptureDestination = {
  id: 'task',
  sigil: '/task',
  aliases: ['/todo'],
  label: 'Task',
  icon: CheckSquare,
  hint: 'Call the plumber tomorrow !2 #home',
  immediate: true,
  preload: preloadDates,
  parseNow(input, { now, scope }) {
    const { result, text } = parseQuickAddText(input, now)
    return toParseResult(result, text.spans, scope.list)
  },
  async parse(input, { now, scope }) {
    const { result, text } = parseQuickAddText(input, now)
    let remind: string | undefined
    if (!result.due) {
      // A natural date, and with a time ("tomorrow 9am") the reminder too.
      const natural = await extractNaturalDate(text, { time: true, range: false }, 'due', now)
      if (natural) {
        result.due = natural.date
        if (natural.result.start.isCertain('hour'))
          remind = toDateTimeStr(natural.result.start.date())
      }
    } else {
      // A date was given another way (>friday, every monday): a bare time is that day's reminder.
      const time = await extractNaturalDate(
        text,
        {
          time: true,
          range: false,
          accept: (r) => r.start.isCertain('hour') && !r.start.isCertain('day'),
        },
        'remind',
        now,
      )
      if (time) remind = `${result.due}T${toDateTimeStr(time.result.start.date()).slice(11)}`
    }
    result.title = text.residual()
    const parsed = toParseResult(result, text.spans, scope.list)
    if (remind) parsed.values.remind = remind
    return parsed
  },
  preview(values) {
    const v = values as unknown as QuickAddResult
    const chips: PreviewChip[] = []
    if (v.priority)
      chips.push({ text: PRIORITY_LABELS[v.priority], tone: PRIORITY_TONE[v.priority] })
    for (const tag of v.tags ?? []) chips.push({ text: `#${tag}`, tone: 'tag' })
    if (v.due) chips.push({ text: v.due, tone: 'date' })
    const remind = (values as { remind?: string }).remind
    if (remind) chips.push({ text: `Remind ${remind.slice(11)}`, tone: 'date' })
    if (v.repeat === 'weekly' && v.repeatWeekday != null)
      chips.push({ text: `Weekly · ${WEEKDAY_LABEL[v.repeatWeekday]}`, tone: 'repeat' })
    return chips
  },
  async write(values, { vaultFs }) {
    const v = values as unknown as QuickAddResult
    if (!v.title) return null
    // The store loads with the first task saved, not with the app.
    const { useTasksStore } = await import('@/stores/tasks')
    // Tags stay in the line's text, where the note shows them.
    const tags = (v.tags ?? []).map((t) => `#${t}`).join(' ')
    const remind = (values as { remind?: string }).remind
    await useTasksStore.getState().addTask(vaultFs, tags ? `${v.title} ${tags}` : v.title, {
      priority: v.priority,
      due: v.due,
      time: remind?.slice(11),
      repeatWeekday: v.repeat === 'weekly' ? v.repeatWeekday : undefined,
    })
    return {}
  },
}

export default [task, calendarDestination]
