import type { NoteDocument, NoteFrontmatter } from '@/types/editor'

/**
 * What the attributes table above a note may show and change. It protects keys
 * the app relies on from a slip in the table; it does not enforce the file
 * format. The markdown source still edits anything.
 */

/** Shown, never editable. */
const LOCKED_KEYS = [
  'created', // when the note was made: set once, by whatever made it
  'modified', // serializeNote stamps it on every save
]

/** Not shown: something else in the app owns each one. */
const HIDDEN_KEYS = [
  'chatAssetId', // names the note's chat folder; changing it loses the chat
  'audioPath', // the voice recording, shown by its own player
  'audioDuration', // same
  'transcript', // same
  'title', // the title box above the table; it also names the file
  'starred', // the file tree's star
  'template', // which template the note came from
  'type', // reserved for telling file types apart
]

/** Names with a meaning of their own, which a new field cannot take. */
const RESERVED = new Set([...LOCKED_KEYS, ...HIDDEN_KEYS, 'tags'].map((k) => k.toLowerCase()))

export type AttributeKind = 'locked' | 'hidden' | 'tags' | 'editable' | 'display'

export function attributeKind(key: string, value: unknown): AttributeKind {
  if (LOCKED_KEYS.includes(key)) return 'locked'
  if (HIDDEN_KEYS.includes(key)) return 'hidden'
  if (key === 'tags') return 'tags'
  return typeof value === 'string' || typeof value === 'number' ? 'editable' : 'display'
}

/**
 * False when the frontmatter could not be read, so writing it back would lose
 * what the file says. gray-matter throws on bad YAML only the first time: it
 * caches the file before parsing, and the next read gets no data and the whole
 * file as its content. YAML that is not a set of keys is no use here either.
 */
export function frontmatterReadable(doc: NoteDocument): boolean {
  const fm: unknown = doc.frontmatter
  if (typeof fm !== 'object' || fm === null || Array.isArray(fm)) return false
  const raw = doc.rawContent.replace(/^\uFEFF/, '')
  return !(/^---(?!-)/.test(raw) && doc.content === raw)
}

/** A copy with the patch applied; `undefined` removes a key. */
export function patchFrontmatter(
  fm: NoteFrontmatter,
  patch: Record<string, unknown>,
): NoteFrontmatter {
  const next = { ...fm, ...patch }
  for (const key of Object.keys(patch)) if (patch[key] === undefined) delete next[key]
  return next
}

/** What to store for a field's text; `undefined` when it is empty, to remove the field. */
export function fieldValue(text: string, current?: string | number): string | number | undefined {
  const trimmed = text.trim()
  if (!trimmed) return undefined
  const n = Number(trimmed)
  if (typeof current === 'number') return Number.isFinite(n) ? n : trimmed
  // A new field is a number only if it reads back as typed: 007 and 1.50 are text.
  if (current === undefined && /^-?\d+(\.\d+)?$/.test(trimmed) && String(n) === trimmed) return n
  return text.includes('\n') ? text : trimmed
}

/** Why a new field cannot have this name, or null. */
export function fieldNameError(name: string, fm: NoteFrontmatter): string | null {
  if (!name) return 'Enter a name'
  if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)) {
    return 'Use letters, digits, - and _, starting with a letter'
  }
  if (RESERVED.has(name.toLowerCase())) return 'That name is reserved'
  if (Object.hasOwn(fm, name)) return 'That field already exists'
  return null
}

function uniqueTags(tags: string[]): string[] {
  const seen = new Set<string>()
  return tags.filter((t) => {
    const key = t.toLowerCase()
    if (!t || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const cleanTag = (tag: string) => tag.trim().replace(/^#+/, '').trim()

/**
 * The frontmatter's tags, from a list or a comma or space separated string, as
 * search reads them. Null for a value that is neither, which is only shown.
 */
export function readTags(value: unknown): string[] | null {
  if (value === undefined || value === null) return []
  if (typeof value === 'string') return uniqueTags(value.split(/[,\s]+/).map(cleanTag))
  if (typeof value === 'number') return [String(value)]
  if (!Array.isArray(value) || value.some((v) => typeof v === 'object' && v !== null)) return null
  return uniqueTags(
    value.filter((v) => v !== null && v !== undefined).map((v) => cleanTag(String(v))),
  )
}

/** The tags with those typed added, without the ones already there. */
export function addTags(tags: string[], text: string): string[] {
  return uniqueTags([...tags, ...text.split(',').map(cleanTag)])
}

/** Tags are always stored as a list, and not at all when there are none. */
export function tagsPatch(tags: string[]): Record<string, unknown> {
  return { tags: tags.length > 0 ? tags : undefined }
}

const dayText = (y: number, m: number, d: number) =>
  new Date(y, m, d).toLocaleDateString(undefined, { dateStyle: 'medium' })

/** A date for reading, the text as it is when it is not a date, or a dash. */
export function dateText(value: unknown): string {
  if (value === undefined || value === null || value === '') return '—'
  if (!(value instanceof Date) && typeof value !== 'string') return displayText(value)
  // A day without a time is that day everywhere, not midnight UTC.
  const text = displayText(value)
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (day) return dayText(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
  const date = /^\d{4}-\d{2}-\d{2}/.test(text) ? new Date(text) : null
  if (!date || Number.isNaN(date.getTime())) return text
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/** Any value as text, for those the table only shows. */
export function displayText(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    // YAML reads an unquoted day as midnight UTC.
    if (value instanceof Date) return value.toISOString().replace(/T00:00:00\.000Z$/, '')
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value) // YAML can hold a list that contains itself
  }
}
