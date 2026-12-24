import { describe, expect, it } from 'vitest'
import {
  dayLabel,
  folderSubtitle,
  isOutsideNotebooks,
  notebookLabel,
  pageFolders,
  tallyFolders,
} from '@/lib/notes/notebooks'
import { DEFAULT_VAULT_CONFIG } from '@/types/vault'

const file = (path: string, mtime = 0) => ({ path, mtime }) as never

describe('notebooks', () => {
  it('leaves out folders with a page of their own, and the app’s own', () => {
    const folders = pageFolders(DEFAULT_VAULT_CONFIG)
    expect(isOutsideNotebooks('Thoughts', folders)).toBe(true)
    expect(isOutsideNotebooks('Thoughts/one.md', folders)).toBe(true)
    expect(isOutsideNotebooks('Journal/2026-12-24.md', folders)).toBe(true)
    expect(isOutsideNotebooks('_mentis/config.json', folders)).toBe(true)
    expect(isOutsideNotebooks('.obsidian', folders)).toBe(true)
    expect(isOutsideNotebooks('Recipes', folders)).toBe(false)
    // Only the whole name counts.
    expect(isOutsideNotebooks('Thoughts on trees/a.md', folders)).toBe(false)
  })

  it('shows the journal folder as a notebook once its page is off', () => {
    const folders = pageFolders({ ...DEFAULT_VAULT_CONFIG, dailyNotesEnabled: false })
    expect(isOutsideNotebooks('Journal/2026-12-24.md', folders)).toBe(false)
  })

  it('counts a file in every folder above it, and root files apart', () => {
    const tally = tallyFolders([file('a.md', 5), file('R/b.md', 10), file('R/S/c.md', 20)])
    expect(tally.get('')).toEqual({ count: 1, edited: 5 })
    expect(tally.get('R')).toEqual({ count: 2, edited: 20 })
    expect(tally.get('R/S')).toEqual({ count: 1, edited: 20 })
  })

  it('names days', () => {
    const now = new Date(2026, 11, 24, 0, 30)
    const at = (y: number, m: number, d: number, h = 23) => new Date(y, m, d, h).getTime()
    expect(dayLabel(at(2026, 11, 24, 0), now)).toBe('Today')
    expect(dayLabel(at(2026, 11, 23), now)).toBe('Yesterday')
    expect(dayLabel(at(2026, 11, 18), now)).toBe('Dec 18')
    expect(dayLabel(at(2025, 11, 18), now)).toBe('Dec 18, 2025')
    expect(dayLabel(0, now)).toBe('')
    expect(folderSubtitle({ count: 1, edited: at(2026, 11, 23) }, now)).toBe('1 note • Yesterday')
    expect(folderSubtitle(undefined, now)).toBe('0 notes')
  })

  it('names the notebook a file is in', () => {
    expect(notebookLabel('Recipes/Baking/Focaccia.md')).toBe('Baking')
    expect(notebookLabel('Welcome.md')).toBe('Unfiled')
  })
})
