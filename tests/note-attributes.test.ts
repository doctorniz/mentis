import { describe, expect, it } from 'vitest'
import { parseNote } from '@/lib/markdown'
import {
  addTags,
  attributeKind,
  dateText,
  displayText,
  fieldNameError,
  fieldValue,
  frontmatterReadable,
  patchFrontmatter,
  readTags,
  tagsPatch,
} from '@/lib/markdown/attributes'

describe('attributeKind', () => {
  it('locks the dates and hides what the app manages', () => {
    expect(attributeKind('created', 'x')).toBe('locked')
    expect(attributeKind('modified', 'x')).toBe('locked')
    for (const key of [
      'chatAssetId',
      'audioPath',
      'audioDuration',
      'transcript',
      'title',
      'starred',
      'template',
      'type',
    ]) {
      expect(attributeKind(key, 'x')).toBe('hidden')
    }
  })

  it('edits text and numbers, and only shows other values', () => {
    expect(attributeKind('tags', [])).toBe('tags')
    expect(attributeKind('status', 'draft')).toBe('editable')
    expect(attributeKind('status', '')).toBe('editable')
    expect(attributeKind('rating', 0)).toBe('editable')
    for (const value of [true, null, ['a'], { a: 1 }, new Date()]) {
      expect(attributeKind('other', value)).toBe('display')
    }
  })
})

describe('fieldValue', () => {
  it('makes a new field a number only when it reads back as typed', () => {
    expect(fieldValue(' 42 ')).toBe(42)
    expect(fieldValue('-1.5')).toBe(-1.5)
    for (const text of ['007', '1.50', '1e3', '12345678901234567890', '1,5', 'ten']) {
      expect(fieldValue(text)).toBe(text)
    }
  })

  it('keeps the type a field has', () => {
    expect(fieldValue('4.5', 3)).toBe(4.5)
    expect(fieldValue('four', 3)).toBe('four')
    expect(fieldValue('42', 'draft')).toBe('42')
    expect(fieldValue('a\nb\n', 'a\n')).toBe('a\nb\n')
  })

  it('is nothing when empty', () => {
    expect(fieldValue('  ')).toBeUndefined()
    expect(fieldValue('', 3)).toBeUndefined()
    expect(fieldValue('', 'draft')).toBeUndefined()
  })
})

describe('fieldNameError', () => {
  it('takes plain names that are free', () => {
    expect(fieldNameError('status', {})).toBeNull()
    expect(fieldNameError('_due-date2', {})).toBeNull()
    expect(fieldNameError('Status', { status: 'x' })).toBeNull()
  })

  it('refuses the rest', () => {
    for (const name of ['', '2nd', 'a b', 'a:b', 'é']) {
      expect(fieldNameError(name, {})).not.toBeNull()
    }
    for (const name of ['created', 'Modified', 'TAGS', 'chatassetid', 'title']) {
      expect(fieldNameError(name, {})).toBe('That name is reserved')
    }
    expect(fieldNameError('status', { status: 'x' })).toBe('That field already exists')
  })
})

describe('tags', () => {
  it('reads a list, a string or nothing', () => {
    expect(readTags(undefined)).toEqual([])
    expect(readTags(null)).toEqual([])
    expect(readTags('#Idea, draft  later')).toEqual(['Idea', 'draft', 'later'])
    expect(readTags(['Idea', '#draft', 'idea', '', null, 2026])).toEqual(['Idea', 'draft', '2026'])
    expect(readTags(2026)).toEqual(['2026'])
  })

  it('does not read what it could not write back', () => {
    expect(readTags({ a: 1 })).toBeNull()
    expect(readTags(['a', { b: 1 }])).toBeNull()
    expect(readTags(true)).toBeNull()
  })

  it('adds without repeating, and leaves the rest as they were', () => {
    expect(addTags(['Idea'], ' #New ')).toEqual(['Idea', 'New'])
    expect(addTags(['Idea'], 'idea, two words, #')).toEqual(['Idea', 'two words'])
  })

  it('stores a list, or no key', () => {
    expect(patchFrontmatter({ a: 1 }, tagsPatch(['x']))).toEqual({ a: 1, tags: ['x'] })
    const none = patchFrontmatter({ a: 1, tags: ['x'] }, tagsPatch([]))
    expect('tags' in none).toBe(false)
  })
})

describe('patchFrontmatter', () => {
  it('changes a copy and keeps the order of the keys', () => {
    const fm = { a: 1, b: 2, c: 3 }
    const next = patchFrontmatter(fm, { b: 'x', c: undefined })
    expect(Object.entries(next)).toEqual([
      ['a', 1],
      ['b', 'x'],
    ])
    expect(fm).toEqual({ a: 1, b: 2, c: 3 })
  })
})

describe('frontmatterReadable', () => {
  const readable = (raw: string) => frontmatterReadable(parseNote('n.md', raw))

  it('is true with frontmatter, with none, and with an empty block', () => {
    expect(readable('---\nstatus: draft\n---\nBody')).toBe(true)
    expect(readable('Body')).toBe(true)
    expect(readable('')).toBe(true)
    expect(readable('---\n---\nBody')).toBe(true)
    expect(readable('-----\nBody')).toBe(true)
  })

  it('is false for bad YAML on the reads after the one that throws', () => {
    const raw = '---\nstatus: [draft\n---\nBody of the unreadable note'
    expect(() => readable(raw)).toThrow()
    expect(readable(raw)).toBe(false)
  })

  it('is false when the YAML is not a set of keys', () => {
    expect(readable('---\nJust a rule above this line')).toBe(false)
    expect(readable('---\n- a\n- b\n---\nBody')).toBe(false)
  })
})

describe('shown text', () => {
  it('shows dates for reading, other text as it is, and a dash for none', () => {
    expect(dateText(undefined)).toBe('—')
    expect(dateText('')).toBe('—')
    expect(dateText('last spring 5')).toBe('last spring 5')
    expect(dateText('2026-03-04T10:00:00.000Z')).toBe(
      new Date('2026-03-04T10:00:00.000Z').toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
    )
    const day = new Date(2026, 2, 4).toLocaleDateString(undefined, { dateStyle: 'medium' })
    expect(dateText('2026-03-04')).toBe(day)
    expect(dateText(new Date('2026-03-04'))).toBe(day)
  })

  it('shows any value, even one that holds itself', () => {
    expect(displayText(true)).toBe('true')
    expect(displayText(null)).toBe('null')
    expect(displayText({ a: [1] })).toBe('{"a":[1]}')
    expect(displayText(new Date('2026-03-04'))).toBe('2026-03-04')
    const loop: unknown[] = []
    loop.push(loop)
    expect(() => displayText(loop)).not.toThrow()
  })
})
