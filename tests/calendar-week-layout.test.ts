import { describe, it, expect } from 'vitest'
import { layoutTimedEvents, type PlacedEvent } from '@/lib/calendar/week-layout'
import type { CalendarEvent } from '@/types/calendar'

const DAY = '2026-11-03'

function ev(title: string, start: string, end: string, path = `Calendar/${title}.md`) {
  const at = (t: string) => (t.includes('T') || !t ? t : `${DAY}T${t}`)
  return { path, title, start: at(start), end: at(end), allDay: false } as CalendarEvent
}

const place = (...events: CalendarEvent[]) =>
  Object.fromEntries(layoutTimedEvents(events).map((p) => [p.event.title, p]))

const overlap = (a: PlacedEvent, b: PlacedEvent) =>
  a.startMin < b.startMin + b.duration && b.startMin < a.startMin + a.duration

describe('layoutTimedEvents', () => {
  it('places nothing on an empty day', () => {
    expect(layoutTimedEvents([])).toEqual([])
  })

  it('gives a lone event the whole column', () => {
    expect(place(ev('A', '09:00', '10:00')).A).toMatchObject({ left: 0, width: 100 })
  })

  it('halves the column for two that overlap', () => {
    const { A, B } = place(ev('A', '09:00', '10:00'), ev('B', '09:30', '10:30'))
    expect(A).toMatchObject({ left: 0, width: 50 })
    expect(B).toMatchObject({ left: 50, width: 50 })
  })

  it('lets the ends of a chain share a column', () => {
    const { A, B, C } = place(
      ev('A', '09:00', '10:00'),
      ev('B', '09:30', '11:00'),
      ev('C', '10:30', '12:00'),
    )
    expect([A, B, C].map((p) => p!.left)).toEqual([0, 50, 0])
    expect([A, B, C].map((p) => p!.width)).toEqual([50, 50, 50])
  })

  it('keeps back-to-back events at full width', () => {
    const { A, B } = place(ev('A', '09:00', '10:00'), ev('B', '10:00', '11:00'))
    expect(A).toMatchObject({ left: 0, width: 100 })
    expect(B).toMatchObject({ left: 0, width: 100 })
  })

  it('splits three at once into thirds', () => {
    const placed = layoutTimedEvents(['A', 'B', 'C'].map((t) => ev(t, '09:00', '10:00')))
    placed.forEach((p, i) => {
      expect(p.width).toBeCloseTo(100 / 3)
      expect(p.left).toBeCloseTo((i * 100) / 3)
    })
  })

  it('does not narrow events outside the cluster', () => {
    const { C } = place(
      ev('A', '09:00', '10:00'),
      ev('B', '09:00', '10:00'),
      ev('C', '14:00', '15:00'),
    )
    expect(C).toMatchObject({ left: 0, width: 100 })
  })

  it('breaks ties by length, title, then path, whatever order they come in', () => {
    const events = [
      ev('B', '09:00', '10:00'),
      ev('A', '09:00', '10:00', 'Calendar/2.md'),
      ev('A', '09:00', '10:00', 'Calendar/1.md'),
      ev('Long', '09:00', '11:00'),
    ]
    const columns = (list: CalendarEvent[]) =>
      layoutTimedEvents(list)
        .sort((a, b) => a.left - b.left)
        .map((p) => p.event.path)
    const expected = ['Calendar/Long.md', 'Calendar/1.md', 'Calendar/2.md', 'Calendar/B.md']
    expect(columns(events)).toEqual(expected)
    expect(columns([...events].reverse())).toEqual(expected)
  })

  it('returns events in the order given', () => {
    const placed = layoutTimedEvents([ev('Late', '15:00', '16:00'), ev('Early', '08:00', '09:00')])
    expect(placed.map((p) => p.event.title)).toEqual(['Late', 'Early'])
  })

  it('draws an event that ends after midnight for 15 minutes from its start', () => {
    const { A } = place(ev('A', '23:00', '2026-11-04T01:00'))
    expect(A).toMatchObject({ startMin: 1380, endMin: 60, duration: 15, width: 100 })
  })

  it('gives an event with no end time an hour', () => {
    expect(place(ev('A', '09:00', '')).A).toMatchObject({ endMin: 600, duration: 60 })
  })

  it('separates very short events, which are drawn over each other', () => {
    const { A, B } = place(ev('A', '09:00', '09:05'), ev('B', '09:05', '09:10'))
    expect(A!.width).toBe(50)
    expect(B!.left).toBe(50)
  })

  it('never puts two overlapping events in one column, and keeps a cluster’s widths equal', () => {
    // A fixed pseudo-random spread of days.
    let seed = 7
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const time = (m: number) =>
      `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
    for (let day = 0; day < 200; day++) {
      const placed = layoutTimedEvents(
        Array.from({ length: 1 + next(12) }, (_, i) => {
          const start = next(1200)
          return ev(`E${i}`, time(start), time(start + next(230)))
        }),
      )
      for (const a of placed) {
        expect(a.left + a.width).toBeLessThanOrEqual(100.001)
        for (const b of placed) {
          if (a === b || !overlap(a, b)) continue
          expect(a.width).toBe(b.width)
          expect(Math.abs(a.left - b.left)).toBeGreaterThanOrEqual(a.width - 0.001)
        }
      }
    }
  })
})
