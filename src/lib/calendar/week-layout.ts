import type { CalendarEvent } from '@/types/calendar'

/** An event is drawn at least this tall, however short it is. */
const MIN_DRAWN_MINUTES = 15

export interface PlacedEvent {
  event: CalendarEvent
  /** Minutes from midnight, as written. */
  startMin: number
  endMin: number
  /** Minutes the block is drawn over: at least 15. */
  duration: number
  /** Percent of the day's column. */
  left: number
  width: number
}

/** Minutes from midnight for a `YYYY-MM-DDTHH:mm` string. */
function minutesFromMidnight(s: string): number {
  const time = s.split('T')[1]
  if (!time) return 0
  const [h, m] = time.split(':').map(Number) as [number, number]
  return h * 60 + m
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Where one day's timed events go, in the order given. Events that overlap,
 * directly or through others, form a cluster. Earliest first (then longest,
 * title, path), each takes the first column free at its start, and the cluster
 * shares the width equally between the columns it needed.
 *
 * Invariant: two events that overlap as drawn never share a column. Overlap is
 * of the drawn `[start, start + duration)`, so back-to-back events do not
 * overlap, but ones shorter than the 15 minutes they are drawn at can.
 */
export function layoutTimedEvents(events: CalendarEvent[]): PlacedEvent[] {
  const placed = events.map((event): PlacedEvent => {
    const startMin = minutesFromMidnight(event.start)
    // An hour when no end time is written.
    const endMin = event.end.includes('T') ? minutesFromMidnight(event.end) : startMin + 60
    const duration = Math.max(endMin - startMin, MIN_DRAWN_MINUTES)
    return { event, startMin, endMin, duration, left: 0, width: 100 }
  })

  let cluster: { item: PlacedEvent; column: number }[] = []
  /** When each of the cluster's columns is free again. */
  let columnEnds: number[] = []
  const closeCluster = () => {
    const width = 100 / columnEnds.length
    for (const { item, column } of cluster) {
      item.width = width
      item.left = column * width
    }
    cluster = []
    columnEnds = []
  }

  const sorted = [...placed].sort(
    (a, b) =>
      a.startMin - b.startMin ||
      b.duration - a.duration ||
      compare(a.event.title, b.event.title) ||
      compare(a.event.path, b.event.path),
  )
  for (const item of sorted) {
    if (columnEnds.every((end) => end <= item.startMin)) closeCluster()
    const free = columnEnds.findIndex((end) => end <= item.startMin)
    const column = free === -1 ? columnEnds.length : free
    columnEnds[column] = item.startMin + item.duration
    cluster.push({ item, column })
  }
  closeCluster()
  return placed
}
