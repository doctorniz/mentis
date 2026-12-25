import matter from 'gray-matter'
import type { NoteDocument, NoteFrontmatter, WikiLink } from '@/types/editor'

/**
 * Note parsing with no dependency on the file-type registry, so a worker can
 * use it without loading every module's registration.
 */

// How a note's text is read before marked sees it, for the editor's markdown
// bridge and `lib/notes/media-refs`: what counts as an image or an embed is the
// same for both.

/** Line breaks and tables as the editor shows them. */
export const MARKED_OPTIONS = { gfm: true, breaks: true }
// An image whose path has a bare space, which markdown does not read as an
// image. Notes hold these from before such paths were saved encoded.
export const SPACED_IMAGE_RE =
  /(!\[[^\]\n]*\]\()([^()<>"\n]* [^()<>"\n]*\.(?:png|jpe?g|gif|webp|svg|bmp|ico))(?=\))/gi
export const WIKI_LINK_RE = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g
export const CODE_FENCE_RE = /^([ \t]{0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\1\2[ \t]*$/gm
export const CODE_SPAN_RE = /(`+)([\s\S]*?)\1(?!`)/g
// HTML written in a note: comments, and tags other than <u> (the editor's
// underline). The editor has no node for it, so it is shown and saved as the
// text it is rather than dropped or reinterpreted.
export const RAW_HTML_RE = /<!--[\s\S]*?-->|<\/?(?!u>)[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/g

export function parseNote(path: string, raw: string): NoteDocument {
  const { data, content } = matter(raw)

  return {
    path,
    frontmatter: data as NoteFrontmatter,
    content,
    rawContent: raw,
  }
}

export function extractTags(content: string): string[] {
  const tagRe = /(?:^|\s)#([a-zA-Z][\w-/]*)/g
  const tags = new Set<string>()
  let match: RegExpExecArray | null

  while ((match = tagRe.exec(content)) !== null) {
    tags.add(match[1])
  }

  return Array.from(tags)
}

export function extractWikiLinks(content: string): WikiLink[] {
  const links: WikiLink[] = []
  let match: RegExpExecArray | null

  while ((match = WIKI_LINK_RE.exec(content)) !== null) {
    const target = match[1].trim()
    const alias = match[2]?.trim()

    const pageMatch = target.match(/^(.+)#page=(\d+(?:-\d+)?)$/)
    if (pageMatch) {
      links.push({
        target: pageMatch[1],
        alias,
        pageRef: pageMatch[2],
      })
    } else {
      links.push({ target, alias })
    }
  }

  return links
}

/** Distinct wiki-link targets in a file's raw text, in order of first appearance. */
export function extractLinkTargets(content: string): string[] {
  return [...new Set(extractWikiLinks(content).map((l) => l.target))]
}
