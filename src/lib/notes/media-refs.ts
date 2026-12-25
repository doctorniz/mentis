import { Lexer, type Token, type Tokens } from 'marked'
import { encodeMediaSrc } from '@/core/render/resolve-images'
import {
  CODE_FENCE_RE,
  CODE_SPAN_RE,
  MARKED_OPTIONS,
  RAW_HTML_RE,
  SPACED_IMAGE_RE,
  WIKI_LINK_RE,
  parseNote,
} from '@/lib/markdown/parse'

/** A file a note names, and where in the note's text it names it. */
export interface MediaReference {
  /** `![](…)`, `[](…)`, `![[…]]`, `[[…]]`, or the `audioPath` of a voice note. */
  kind: 'image' | 'link' | 'embed' | 'wiki' | 'audio'
  /** The path as written, without a `#heading` or `|alias`. */
  target: string
  start: number
  end: number
}

/** The same length and lines, with nothing left in it to read. */
const blank = (s: string) => s.replace(/[^\n]/g, 'x')

/** The destination in `![alt](dest "title")`, from just after its `](`. */
const DEST_RE = /^(\s*)(?:<((?:\\.|[^\\<>\n])*)>|(\S+?))(?=\s+["'(]|\s*\)$)/
/** The destination in `[name]: dest "title"`. */
const DEF_RE = /^(\s*\[(?:\\.|[^\]\\])+\]:\s*)(?:<((?:\\.|[^\\<>\n])*)>|(\S+))/
const AUDIO_RE = /^audioPath:[ \t]*(.*(?:\r?\n[ \t]+\S.*)*)/m

const unescape = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, '$1')

/** Where `raw`, an inline link or image, has the destination marked read as `href`. */
function destIn(raw: string, href: string): { at: number; length: number } | null {
  for (let i = raw.indexOf(']('); i !== -1; i = raw.indexOf('](', i + 1)) {
    const m = DEST_RE.exec(raw.slice(i + 2))
    if (m && unescape(m[2] ?? m[3]!) === href) {
      return { at: i + 2 + m[1]!.length, length: m[0].length - m[1]!.length }
    }
  }
  return null
}

function childrenOf(token: Tokens.Generic): Token[] {
  if (token.type === 'list') return (token as Tokens.List).items
  if (token.type === 'table') {
    const { header, rows } = token as Tokens.Table
    return [...header, ...rows.flat()].flatMap((cell) => cell.tokens)
  }
  return token.tokens ?? []
}

/**
 * Every file `text`, a whole note, names, in the order they stand. Read as the
 * editor reads it: what is inside code names nothing.
 */
export function mediaReferences(text: string): MediaReference[] {
  const refs: MediaReference[] = []
  let bodyAt = 0
  try {
    const { frontmatter, content } = parseNote('', text)
    bodyAt = text.length - content.length
    const audio = frontmatter.audioPath
    const line = bodyAt > 0 ? AUDIO_RE.exec(text.slice(0, bodyAt)) : null
    if (typeof audio === 'string' && audio.trim() && line) {
      const end = line.index + line[0].length
      refs.push({ kind: 'audio', target: audio.trim(), start: end - line[1]!.length, end })
    }
  } catch {
    // Frontmatter that cannot be read: the rest of the note still can.
  }

  // Every step keeps the length, so a place found below is its place in `text`.
  let body = text
    .slice(bodyAt)
    .replace(/\r(?!\n)/g, '\n')
    .replace(/\r/g, ' ')
    .replace(CODE_FENCE_RE, blank)
    .replace(CODE_SPAN_RE, blank)
  body = body.replace(RAW_HTML_RE, (html: string, at: number) =>
    // `](<my file.png>)` looks like a tag too.
    body.slice(at - 2, at) === '](' ? html : html.replace(/</g, 'x'),
  )

  const add = (kind: MediaReference['kind'], at: number, length: number, target: string) =>
    refs.push({ kind, target, start: bodyAt + at, end: bodyAt + at + length })
  const addTrimmed = (kind: MediaReference['kind'], at: number, written: string) => {
    const target = written.trim()
    if (target) add(kind, at + written.indexOf(target), target.length, target)
  }

  body = body.replace(SPACED_IMAGE_RE, (whole: string, open: string, src: string, at: number) => {
    addTrimmed('image', at + open.length, src)
    return blank(whole)
  })
  body = body.replace(WIKI_LINK_RE, (whole: string, inner: string, _alias, at: number) => {
    addTrimmed(body[at - 1] === '!' ? 'embed' : 'wiki', at + 2, inner.split('#')[0]!)
    return blank(whole)
  })

  /** Destinations of `![alt][name]` images, written elsewhere as `[name]: dest`. */
  const namedImages = new Set<string>()
  const defs: { at: number; length: number; href: string }[] = []
  let cursor = 0
  const walk = (tokens: Token[]) => {
    for (const token of tokens) {
      if (token.type === 'image' || token.type === 'link' || token.type === 'def') {
        const { raw, href } = token as Tokens.Image | Tokens.Link | Tokens.Def
        const at = body.indexOf(raw, cursor)
        if (at !== -1) {
          // Just past its start: a link may hold an image.
          cursor = at + 1
          if (token.type === 'def') {
            const m = DEF_RE.exec(raw)
            if (m) defs.push({ at: at + m[1]!.length, length: m[0].length - m[1]!.length, href })
          } else {
            const dest = destIn(raw, href)
            if (dest) {
              if (token.type === 'image') add('image', at + dest.at, dest.length, href)
              // A link may go to a place in the file: `scan.pdf#page=2`.
              else {
                const written = body.substr(at + dest.at, dest.length)
                const hash = written.startsWith('<') ? -1 : written.indexOf('#')
                add('link', at + dest.at, hash < 0 ? dest.length : hash, href.split('#')[0]!)
              }
            } else if (token.type === 'image') namedImages.add(href)
          }
        }
      }
      walk(childrenOf(token as Tokens.Generic))
    }
  }
  let at = 0
  for (const block of new Lexer({ ...MARKED_OPTIONS }).lex(body)) {
    cursor = at
    walk([block])
    at += block.raw.length
  }
  for (const def of defs) {
    add(namedImages.has(def.href) ? 'image' : 'link', def.at, def.length, def.href)
  }
  return refs.filter((r) => r.target).sort((a, b) => a.start - b.start)
}

/** `text` with each reference in `edits` naming the vault path beside it instead. */
export function rewriteReferences(
  text: string,
  edits: readonly (readonly [ref: MediaReference, path: string])[],
): string {
  let out = text
  for (const [ref, path] of [...edits].sort(([a], [b]) => b.start - a.start)) {
    // Links are read decoded: a name that itself reads as encoded has to be encoded.
    const src = path.replace(/%(?=[0-9a-f]{2})/gi, '%25')
    const written =
      ref.kind === 'audio'
        ? JSON.stringify(src)
        : ref.kind === 'embed' || ref.kind === 'wiki'
          ? src
          : encodeMediaSrc(src)
    out = out.slice(0, ref.start) + written + out.slice(ref.end)
  }
  return out
}
