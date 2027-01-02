/**
 * What the model can call in vault chat. Reads run as it asks for them. A call
 * that would change something changes nothing: it becomes a proposal, shown as a
 * card, and only `vault-proposals.ts`, from that card's Apply, writes to the vault.
 *
 * Everything in a call is the model's word, so all of it is checked here, and
 * again when it is applied. What is wrong goes back to the model as the call's
 * result, for it to try again.
 */

import { fileTypes } from '@/core/registries'
import type { FileSystemAdapter } from '@/lib/fs'
import { parseNote } from '@/lib/markdown'
import { addTags, attributeKind, frontmatterReadable } from '@/lib/markdown/attributes'
import { titleFromVaultPath } from '@/lib/notes/editor-tab-from-path'
import {
  baseName,
  deletableAttachments,
  folderName,
  isNote,
  join,
  parentFolder,
  renamedFilePath,
  settleSaves,
} from '@/lib/notes/file-actions'
import { collectFilePaths, isTaken } from '@/lib/notes/folder-ops'
import { allocateUniqueFilePath } from '@/lib/notes/new-note'
import { isNotesTreeEntry } from '@/lib/notes/tree-filter'
import { getTreeChildren, searchPassages } from '@/lib/search'
import type {
  ChatMessage,
  ChatSettings,
  DeleteItem,
  NoteEdit,
  ProposedChange,
  ToolProposal,
} from '@/types/chat'
import type { NoteDocument } from '@/types/editor'
import { isFolderConfig, type FileEntry } from '@/types/files'
import type { ToolCall, ToolDefinition, WireMessage } from './providers/types'
import { extractBestExcerpt, groupPassages } from './vault-rag'

/** Replies with calls in one turn, and reads in all of them. */
export const MAX_TOOL_ROUNDS = 6
export const MAX_READS = 12

const MAX_SEARCH_RESULTS = 12
const SEARCH_EXCERPT_CHARS = 800
const MAX_LISTED = 200
/** Of a frontmatter value, or a path list in the history. */
const MAX_VALUE_CHARS = 500
const MAX_HISTORY = 20

/* ---- What the model is told ---- */

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
})
const text = (description: string) => ({ type: 'string', description })
const list = (description: string) => ({ type: 'array', items: { type: 'string' }, description })
const NEEDS_OK = 'Shown to the user as a card; nothing changes unless they apply it.'

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'search_vault',
    description: 'Search the text of every file in the vault by keywords.',
    parameters: object(
      {
        query: text('Keywords'),
        limit: { type: 'integer', minimum: 1, maximum: MAX_SEARCH_RESULTS },
      },
      ['query'],
    ),
  },
  {
    name: 'read_note',
    description: 'Read the whole text of one .md note.',
    parameters: object({ path: text('Path in the vault, such as Recipes/Soup.md') }, ['path']),
  },
  {
    name: 'list_folder',
    description: 'List the files and folders directly in a folder.',
    parameters: object({ path: text('Folder path; empty for the top of the vault') }),
  },
  {
    name: 'note_metadata',
    description: "Read a note's frontmatter: title, tags, dates and the user's own fields.",
    parameters: object({ path: text('Path of a .md note') }, ['path']),
  },
  {
    name: 'create_note',
    description: `Propose a new note. A missing folder is made with it. ${NEEDS_OK}`,
    parameters: object(
      {
        folder: text('Folder path; empty for the top of the vault'),
        title: text('Title, which is also the file name'),
        content: text('The note in markdown, without frontmatter'),
        tags: list('Tags, without #'),
      },
      ['folder', 'title', 'content'],
    ),
  },
  {
    name: 'edit_note',
    description: `Propose one edit to a note's text. Prefer append or replace; rewrite only when the user asked for a rewrite. ${NEEDS_OK}`,
    parameters: object(
      {
        path: text('Path of the note'),
        mode: { type: 'string', enum: ['append', 'replace', 'rewrite'] },
        text: text('append: what to add at the end'),
        find: text('replace: text copied exactly from the note, found in it only once'),
        replacement: text('replace: what to put there; empty to remove it'),
        content: text('rewrite: the whole new text, without frontmatter'),
      },
      ['path', 'mode'],
    ),
  },
  {
    name: 'move_notes',
    description: `Propose moving notes into one folder, made if missing. Links and attachments follow. ${NEEDS_OK}`,
    parameters: object(
      {
        paths: list('Paths of the notes'),
        toFolder: text('Folder path; empty for the top of the vault'),
      },
      ['paths', 'toFolder'],
    ),
  },
  {
    name: 'create_folder',
    description: `Propose a new, empty folder. ${NEEDS_OK}`,
    parameters: object(
      { parent: text('Folder it goes in; empty for the top of the vault'), name: text('Name') },
      ['name'],
    ),
  },
  {
    name: 'rename_file',
    description: `Propose a new name for a file, which stays in its folder. Links follow. ${NEEDS_OK}`,
    parameters: object({ path: text('Path of the file'), newName: text('New name') }, [
      'path',
      'newName',
    ]),
  },
  {
    name: 'rename_folder',
    description: `Propose a new name for a folder, which stays where it is. Links follow. ${NEEDS_OK}`,
    parameters: object({ path: text('Path of the folder'), newName: text('New name') }, [
      'path',
      'newName',
    ]),
  },
  {
    name: 'delete_paths',
    description: `Propose deleting files and folders, for good. ${NEEDS_OK}`,
    parameters: object({ paths: list('Every path to delete') }, ['paths']),
  },
]

/* ---- Checks, also used when a proposal is applied ---- */

type Args = Record<string, unknown>

function str(args: Args, key: string): string {
  const value = args[key]
  if (typeof value !== 'string') throw new Error(`"${key}" must be a string`)
  return value
}

function filled(args: Args, key: string): string {
  const value = str(args, key)
  if (!value.trim()) throw new Error(`"${key}" is empty`)
  return value
}

function strings(args: Args, key: string): string[] {
  const value = args[key]
  if (!Array.isArray(value) || value.length === 0 || value.some((v) => typeof v !== 'string')) {
    throw new Error(`"${key}" must be a list of paths`)
  }
  return value as string[]
}

/** A path as the vault writes it. Throws on one that leaves the vault, or is the app's own. */
export function vaultPath(given: string): string {
  const path = given.trim().replace(/^(?:\.\/)+|^\/+|\/+$/g, '')
  if (!path) return ''
  const parts = path.split('/')
  // No `..`, no empty name, nothing hidden, no Windows separators or drive letters.
  if (parts.some((p) => !p.trim() || p.trim().startsWith('.')) || /[\\:\p{Cc}]/u.test(path)) {
    throw new Error(`Not a path in the vault: ${path}`)
  }
  if (
    parts[0]!.startsWith('_') ||
    parts.some((p) => /^_(?:mentis|assets)$/i.test(p)) ||
    isFolderConfig(path)
  ) {
    throw new Error(`That belongs to the app, not to the notes: ${path}`)
  }
  return path
}

const same = (a: string, b: string) => a.normalize('NFC') === b.normalize('NFC')

/**
 * What is at `given`, walked from the top so that it is named as the disk has
 * it: a model often gets the case wrong. `missing` holds each folder on the way
 * (and the last name) that is not there, outermost first.
 */
export async function locate(
  fs: FileSystemAdapter,
  given: string,
): Promise<{ path: string; is: 'file' | 'folder' | null; missing: string[] }> {
  let path = ''
  let is: 'file' | 'folder' | null = 'folder'
  const missing: string[] = []
  for (const name of vaultPath(given).split('/').filter(Boolean)) {
    if (is === 'file') throw new Error(`${path} is a file, not a folder`)
    const entries: FileEntry[] = is === 'folder' ? await fs.readdir(path) : []
    const entry: FileEntry | undefined =
      entries.find((e) => same(e.name, name)) ??
      entries.find((e) => same(e.name.toLowerCase(), name.toLowerCase()))
    path = join(path, entry?.name ?? name)
    is = entry ? (entry.isDirectory ? 'folder' : 'file') : null
    if (!entry) missing.push(path)
  }
  return { path, is, missing }
}

/** A folder to put something in, and the folders to make first. */
async function folderFor(fs: FileSystemAdapter, given: string) {
  const { path, is, missing } = await locate(fs, given)
  if (is === 'file') throw new Error(`${path} is a file, not a folder`)
  for (const m of missing) newFolderName(baseName(m))
  return { folder: path, createFolders: missing.length > 0 ? missing : undefined }
}

function newFolderName(name: string): string {
  const clean = folderName(name)
  if (/[:*?"<>|\p{Cc}]|[. ]$/u.test(clean)) {
    throw new Error(`A folder cannot have that name: ${clean}`)
  }
  return clean
}

async function existingFile(fs: FileSystemAdapter, given: string): Promise<string> {
  const { path, is } = await locate(fs, given)
  if (is !== 'file') throw new Error(`There is no file at ${path || 'the top of the vault'}`)
  return path
}

async function existingNote(fs: FileSystemAdapter, given: string): Promise<string> {
  const path = await existingFile(fs, given)
  if (!isNote(path)) {
    throw new Error('Only .md notes can be read in full; use search_vault for other files')
  }
  return path
}

/** A note as read, or null where its frontmatter cannot be: writing it back would lose some. */
export function readableNote(path: string, raw: string): NoteDocument | null {
  try {
    const doc = parseNote(path, raw)
    return frontmatterReadable(doc) ? doc : null
  } catch {
    return null
  }
}

/** Enough to tell that a text changed (FNV-1a and the length); not for anything that needs a real hash. */
export function textHash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return `${s.length}-${(h >>> 0).toString(36)}`
}

/** Text that starts like frontmatter would be read as some when the note is saved. */
function plainBody(body: string): string {
  if (/^\uFEFF?---(?!-)/.test(body)) {
    throw new Error('The text cannot start with ---: leave the frontmatter out')
  }
  return body
}

/** `body` after `edit`. Throws where the edit does not fit it. */
export function editedBody(body: string, edit: NoteEdit): string {
  // The model writes \n; the note keeps the line ends it has.
  const own = (s: string) => (body.includes('\r\n') ? s.replace(/\r?\n/g, '\r\n') : s)
  if (edit.mode === 'rewrite') return plainBody(own(edit.content))
  if (edit.mode === 'append') {
    const before = body.trimEnd()
    return plainBody(before ? before + own(`\n\n${edit.text}`) : own(edit.text))
  }
  const find = own(edit.find)
  const at = body.indexOf(find)
  if (at === -1) throw new Error('The text to replace is not in the note: copy it exactly')
  if (body.indexOf(find, at + 1) !== -1) {
    throw new Error('The text to replace is in the note more than once: include more of it')
  }
  return plainBody(body.slice(0, at) + own(edit.replacement) + body.slice(at + find.length))
}

/** A folder's files, for telling whether they are still the ones that were shown. */
export async function folderContents(fs: FileSystemAdapter, path: string) {
  const files = (await collectFilePaths(fs, path)).sort()
  return { fileCount: files.length, filesHash: textHash(files.join('\n')) }
}

/* ---- Reads ---- */

type ReadTool = (fs: FileSystemAdapter, args: Args, maxChars: number) => Promise<unknown>

const READS: Record<string, ReadTool> = {
  async search_vault(_fs, args, maxChars) {
    const wanted = Math.trunc(Number(args.limit ?? 6)) || 6
    const limit = Math.min(MAX_SEARCH_RESULTS, Math.max(1, wanted))
    const passages = await searchPassages(filled(args, 'query').trim(), limit * 4)
    const excerpt = Math.min(SEARCH_EXCERPT_CHARS, Math.floor(maxChars / limit))
    return {
      results: groupPassages(passages, limit).map((r) => ({
        path: r.path,
        title: r.title,
        type: r.type,
        excerpt: extractBestExcerpt(r.content, r.queryTerms, excerpt),
      })),
    }
  },

  async read_note(fs, args, maxChars) {
    const path = await existingNote(fs, filled(args, 'path'))
    const raw = await fs.readTextFile(path)
    const doc = readableNote(path, raw)
    const content = doc?.content ?? raw
    const title = doc?.frontmatter.title
    return {
      path,
      title: typeof title === 'string' ? title : titleFromVaultPath(path),
      content: content.slice(0, maxChars),
      ...(content.length > maxChars
        ? { truncated: true, note: `Only the first ${maxChars} of ${content.length} characters` }
        : {}),
    }
  },

  async list_folder(fs, args) {
    const { path, is } = await locate(fs, args.path ? str(args, 'path') : '')
    if (is !== 'folder') throw new Error(`There is no folder at ${path}`)
    const entries =
      (await getTreeChildren(path).catch(() => null)) ??
      (await fs.readdir(path)).filter(isNotesTreeEntry)
    const shown = entries
      .filter((e) => !isAppOwn(e.path))
      .map(({ name, path, isDirectory }) => ({ name, path, isDirectory }))
    return {
      entries: shown.slice(0, MAX_LISTED),
      ...(shown.length > MAX_LISTED ? { truncated: true, total: shown.length } : {}),
    }
  },

  async note_metadata(fs, args) {
    const path = await existingNote(fs, filled(args, 'path'))
    const doc = readableNote(path, await fs.readTextFile(path))
    if (!doc) throw new Error("The note's frontmatter cannot be read")
    const shown = Object.entries(doc.frontmatter).filter(
      // What the app keeps for itself (`attributes.ts`) says nothing to a model.
      ([k, v]) => k === 'title' || k === 'starred' || attributeKind(k, v) !== 'hidden',
    )
    return {
      path,
      ...Object.fromEntries(
        shown.map(([k, v]) => {
          const json = JSON.stringify(v) ?? ''
          return [k, json.length > MAX_VALUE_CHARS ? `${json.slice(0, MAX_VALUE_CHARS)}…` : v]
        }),
      ),
    }
  },
}

function isAppOwn(path: string): boolean {
  try {
    vaultPath(path)
    return false
  } catch {
    return true
  }
}

/* ---- Proposals ---- */

type ProposeTool = (
  fs: FileSystemAdapter,
  args: Args,
  made: readonly ToolProposal[],
) => Promise<ProposedChange>

const PROPOSALS: Record<string, ProposeTool> = {
  async create_note(fs, args) {
    const { folder, createFolders } = await folderFor(fs, str(args, 'folder'))
    const name = filled(args, 'title')
      .replace(/\.md$/i, '')
      .replace(/[/\\:*?"<>|\p{Cc}]/gu, '')
      .trim()
      .slice(0, 120)
      .replace(/[. ]+$/, '')
    if (!name) throw new Error('The title has nothing a file can be named')
    const wanted = vaultPath(join(folder, `${name}.md`))
    // "Plan.kan" would make a board of it.
    if (fileTypes.resolve(wanted)?.id !== 'markdown') {
      throw new Error('That title would not make a plain note')
    }
    const tags = Array.isArray(args.tags) ? addTags([], args.tags.map(String).join(',')) : []
    return {
      kind: 'create_note',
      path: await allocateUniqueFilePath(fs, wanted),
      folder,
      content: plainBody(str(args, 'content')),
      ...(tags.length > 0 ? { tags } : {}),
      ...(createFolders ? { createFolders } : {}),
    }
  },

  async edit_note(fs, args, made) {
    const path = await existingNote(fs, filled(args, 'path'))
    if (fileTypes.resolve(path)?.id !== 'markdown') {
      throw new Error('Only plain notes can be edited, not boards, lists, maps or slides')
    }
    if (made.some((p) => p.kind === 'edit_note' && p.path === path)) {
      // Applying the first would leave the second out of date.
      throw new Error('This turn already has an edit to that note: make one edit, or wait')
    }
    await settleSaves(path)
    const doc = readableNote(path, await fs.readTextFile(path))
    if (!doc) throw new Error("The note's frontmatter cannot be read, so it cannot be edited")
    const edit = noteEdit(args)
    if (editedBody(doc.content, edit) === doc.content) throw new Error('That changes nothing')
    return { kind: 'edit_note', path, edit, baseHash: textHash(doc.content) }
  },

  async move_notes(fs, args) {
    const { folder, createFolders } = await folderFor(fs, str(args, 'toFolder'))
    const found = new Set<string>()
    for (const given of strings(args, 'paths')) {
      const path = await existingFile(fs, given)
      if (!isNote(path)) throw new Error(`Only .md notes can be moved: ${path}`)
      if (parentFolder(path) !== folder) found.add(path)
    }
    if (found.size === 0) throw new Error('Those notes are already in that folder')
    const paths = [...found]
    const collisions = await takenIn(fs, paths, folder)
    return {
      kind: 'move_notes',
      paths,
      toFolder: folder,
      ...(createFolders ? { createFolders } : {}),
      ...(collisions.length > 0 ? { collisions } : {}),
    }
  },

  async create_folder(fs, args) {
    const parent = args.parent ? str(args, 'parent') : ''
    const name = newFolderName(filled(args, 'name'))
    const { folder, createFolders } = await folderFor(fs, join(vaultPath(parent), name))
    if (!createFolders) throw new Error(`There is already a folder at ${folder}`)
    return { kind: 'create_folder', path: folder, createFolders }
  },

  async rename_file(fs, args) {
    const path = await existingFile(fs, filled(args, 'path'))
    const newName = filled(args, 'newName')
    if (/[/\\\p{Cc}]/u.test(newName)) throw new Error('A new name cannot contain slashes')
    return rename(fs, 'rename_file', path, renamedFilePath(path, newName))
  },

  async rename_folder(fs, args) {
    const { path, is } = await locate(fs, filled(args, 'path'))
    if (is !== 'folder' || !path) throw new Error(`There is no folder at ${path}`)
    const name = newFolderName(filled(args, 'newName'))
    return rename(fs, 'rename_folder', path, join(parentFolder(path), name))
  },

  async delete_paths(fs, args) {
    const found = new Map<string, boolean>()
    for (const given of strings(args, 'paths')) {
      const { path, is } = await locate(fs, given)
      if (!is || !path) throw new Error(`There is nothing to delete at "${given}"`)
      found.set(path, is === 'folder')
    }
    const folders = [...found].filter(([, isFolder]) => isFolder).map(([p]) => p)
    const inFolder = (p: string) => folders.some((f) => p.startsWith(`${f}/`))
    const items: DeleteItem[] = []
    for (const [path, isFolder] of found) {
      // What is in a folder that goes, goes with it.
      if (inFolder(path)) continue
      items.push({ path, isFolder, ...(isFolder ? await folderContents(fs, path) : {}) })
    }
    const files = items.filter((i) => !i.isFolder).map((i) => i.path)
    const attachments = (await deletableAttachments(fs, files)).filter((p) => !inFolder(p))
    return { kind: 'delete_paths', items, attachments }
  },
}

function noteEdit(args: Args): NoteEdit {
  switch (args.mode) {
    case 'append':
      return { mode: 'append', text: filled(args, 'text') }
    case 'replace': {
      const find = str(args, 'find')
      if (!find) throw new Error('"find" is empty')
      return { mode: 'replace', find, replacement: str(args, 'replacement') }
    }
    case 'rewrite':
      return { mode: 'rewrite', content: filled(args, 'content') }
    default:
      throw new Error('"mode" must be append, replace or rewrite')
  }
}

/** Those of `paths` that `folder` has no room for: the name is there, or two of them share it. */
export async function takenIn(
  fs: FileSystemAdapter,
  paths: readonly string[],
  folder: string,
): Promise<string[]> {
  const taken: string[] = []
  const names = new Set<string>()
  for (const path of paths) {
    const name = baseName(path).toLowerCase()
    if (names.has(name) || (await fs.exists(join(folder, baseName(path))))) taken.push(path)
    names.add(name)
  }
  return taken
}

async function rename(
  fs: FileSystemAdapter,
  kind: 'rename_file' | 'rename_folder',
  path: string,
  newPath: string,
): Promise<ProposedChange> {
  vaultPath(newPath)
  if (newPath === path) throw new Error('That is already its name')
  if (await isTaken(fs, path, newPath)) throw new Error(`There is already something at ${newPath}`)
  return { kind, path, newPath }
}

/* ---- A turn ---- */

const PROPOSED =
  'Proposal recorded; it will be shown to the user for approval. Do not claim it is done.'
const EXHAUSTED = 'The tool budget for this turn is used up. Answer with what you have.'

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * One turn's tools: answers the model's calls, counts them against the limits,
 * and keeps the proposals they make.
 */
export function startToolTurn(
  fs: FileSystemAdapter,
  settings: Pick<ChatSettings, 'maxContextChars'>,
) {
  const perResult = Math.max(1_000, settings.maxContextChars || 40_000)
  const proposals: ToolProposal[] = []
  let charsLeft = perResult * 2
  let reads = 0
  let rounds = 0

  async function run(call: ToolCall): Promise<unknown> {
    const args = call.arguments
    if (typeof args !== 'object' || args === null || Array.isArray(args)) {
      throw new Error('The arguments must be an object')
    }
    // Own keys only: a name such as "constructor" is no tool.
    if (Object.hasOwn(READS, call.name)) {
      return READS[call.name]!(fs, args as Args, Math.min(perResult, charsLeft))
    }
    if (Object.hasOwn(PROPOSALS, call.name)) {
      const change = await PROPOSALS[call.name]!(fs, args as Args, proposals)
      proposals.push({ ...change, id: crypto.randomUUID(), status: 'pending' })
      return { status: PROPOSED }
    }
    throw new Error(`There is no tool called "${call.name}"`)
  }

  return {
    definitions: TOOL_DEFINITIONS,
    proposals,
    /**
     * The result of every call, in order: the API wants one for each. Once
     * `exhausted`, the next request must not offer the tools.
     */
    async answer(
      calls: readonly ToolCall[],
      signal: AbortSignal,
    ): Promise<{ results: WireMessage[]; exhausted: boolean }> {
      const overRounds = ++rounds > MAX_TOOL_ROUNDS
      let exhausted = overRounds
      const results: WireMessage[] = []
      for (const call of calls) {
        if (signal.aborted) break
        const isRead = Object.hasOwn(READS, call.name)
        let result: unknown
        if (overRounds || (isRead && (reads >= MAX_READS || charsLeft < MAX_VALUE_CHARS))) {
          exhausted = true
          result = { error: EXHAUSTED }
        } else {
          if (isRead) reads++
          result = await run(call).catch((err: unknown) => ({ error: errorText(err) }))
        }
        const content = JSON.stringify(result)
        if (isRead) charsLeft -= content.length
        results.push({ role: 'tool', toolCallId: call.id, name: call.name, content })
      }
      return { results, exhausted }
    },
  }
}

/**
 * Whether an error is the model, or its server, refusing tools as such. Mostly
 * a 400, but OpenRouter answers 404 where no host of a model takes them, and
 * llama.cpp 500 when it was started without `--jinja`.
 */
export function refusesTools(error: string): boolean {
  if (/ 400\b.*(?:tool|function|parameter)/is.test(error)) return true
  return / (?:404|422|500|501)\b.*\btools?\b/is.test(error)
}

const SUBJECT: { [K in ProposedChange['kind']]: string } = {
  create_note: 'new note',
  edit_note: 'edit of',
  move_notes: 'move of',
  create_folder: 'new folder',
  rename_file: 'rename of',
  rename_folder: 'rename of',
  delete_paths: 'deletion of',
}

/** What became of the changes proposed earlier, which the model cannot know otherwise. */
export function proposalHistory(messages: readonly ChatMessage[]): string {
  const lines = messages
    .flatMap((m) => m.proposals ?? [])
    .slice(-MAX_HISTORY)
    .map((p) => {
      const on =
        p.kind === 'delete_paths'
          ? p.items.map((i) => i.path).join(', ')
          : p.kind === 'move_notes'
            ? `${p.paths.join(', ')} to ${p.toFolder || 'the top of the vault'}`
            : 'newPath' in p
              ? `${p.path} to ${p.newPath}`
              : (p.result?.finalPath ?? p.path)
      const state = {
        pending: 'waiting for the user',
        applied: 'applied',
        discarded: 'discarded by the user',
        error: `not applied: ${p.error ?? 'it failed'}`,
      }[p.status]
      return `- ${SUBJECT[p.kind]} ${on.slice(0, MAX_VALUE_CHARS)}: ${state}`
    })
  return lines.length > 0 ? `\n\nChanges you proposed earlier:\n${lines.join('\n')}` : ''
}
