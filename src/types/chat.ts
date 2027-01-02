/**
 * In-document chat types.
 *
 * A *thread* is a single conversation; a document can have many threads
 * (multi-thread UI is deferred — v1 pins one thread per document). Each
 * thread is stored as a sidecar JSON file under
 * `_mentis/_chats/<chatAssetId>/<threadId>.json`, mirroring the canvas v5
 * drawings-folder convention. `chatAssetId` is a stable UUID stored in
 * the document itself (frontmatter for markdown) so a rename moves the
 * reference, not the folder.
 */

export const CHAT_SCHEMA_VERSION = 1

/** One exchange in a conversation. */
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  /** Rendered as markdown for assistant, plain text for user. */
  content: string
  /** ISO-8601; used for sort stability and for display. */
  createdAt: string
  /**
   * The provider + model this specific message was produced with. Lets a
   * thread record mixed-model histories (user switches mid-conversation).
   * Absent for user/system messages.
   */
  model?: string
  /**
   * True while the assistant message is still being streamed in. The
   * content field grows by append during streaming; `done` flips to
   * true (the field goes away / false) once the stream terminates
   * successfully or errors out.
   */
  streaming?: boolean
  /** Populated when the provider returns an error mid-stream. */
  error?: string
  /**
   * Whole-vault RAG only (tier-1 vault chat): excerpt source paths for this turn,
   * in excerpt order (Source 1 … N). Rendering uses this to map `` `path` `` → `<sup>n</sup>`
   * consistent with RAG; the persisted `## Sources` list is built from **cited** `<sup>n</sup>`
   * only (see `mergeVaultSourcesSection`).
   */
  vaultRagHitPaths?: string[]
  /** Tokens the provider counted for this answer's request and reply. */
  usage?: ChatUsage
  /** Vault chat only: the changes this answer proposes, each applied or discarded on its card. */
  proposals?: ToolProposal[]
}

/** How a proposed edit changes a note's text (never its frontmatter). */
export type NoteEdit =
  | { mode: 'append'; text: string }
  | { mode: 'replace'; find: string; replacement: string }
  | { mode: 'rewrite'; content: string }

/** What a proposal would do. Paths are the vault's, as they were when it was made. */
export type ProposedChange =
  | {
      kind: 'create_note'
      /** Where it would go now; a name taken since gets a number. */
      path: string
      folder: string
      content: string
      tags?: string[]
      /** Folders to make first, outermost first. */
      createFolders?: string[]
    }
  /** `baseHash` is of the note's text when proposed: a note changed since is not edited. */
  | { kind: 'edit_note'; path: string; edit: NoteEdit; baseHash: string }
  | {
      kind: 'move_notes'
      paths: string[]
      toFolder: string
      createFolders?: string[]
      /** Those of `paths` whose name is taken in `toFolder`: they stay. */
      collisions?: string[]
    }
  | { kind: 'create_folder'; path: string; createFolders: string[] }
  | { kind: 'rename_file' | 'rename_folder'; path: string; newPath: string }
  | { kind: 'delete_paths'; items: DeleteItem[]; attachments: string[] }

export interface DeleteItem {
  path: string
  isFolder: boolean
  /** For a folder: how many files are in it, and a hash of which. */
  fileCount?: number
  filesHash?: string
}

/** A change the model proposed. Nothing of it happens until the person applies it. */
export type ToolProposal = ProposedChange & {
  id: string
  status: 'pending' | 'applied' | 'discarded' | 'error'
  /** What was done, in full or (with `error`) in part. */
  result?: { message: string; finalPath?: string }
  /** Why it was not done, or not all of it. */
  error?: string
}

/** Token counts a provider reports for one reply. */
export interface ChatUsage {
  /** Everything sent: instructions, context, the conversation so far. */
  input: number
  output: number
}

/** The built-in providers. */
export type ChatProviderId =
  | 'openrouter'
  | 'anthropic'
  | 'openai'
  | 'gemini'
  | 'ollama'
  | 'llamacpp'

/** A provider the person added. Generated once and never derived from its name or address, so either can change. */
export type CustomProviderId = `custom:${string}`

/** Any provider: built in, or one of `ChatSettings.providers`. */
export type ChatProviderRef = ChatProviderId | CustomProviderId

/** An OpenAI-compatible server the person added. Syncs with the vault; its key does not. */
export interface ChatProviderInstance {
  id: CustomProviderId
  name: string
  /** Requests go to exactly this address plus `/models` or `/chat/completions`. */
  baseUrl: string
  keyRequired: boolean
}

/** A model chosen in Settings, to switch to from the composer. */
export interface ChatPick {
  provider: ChatProviderRef
  model: string
}

/** Provider + model of a thread's first message. Informational: the model can change per message. */
export interface ChatThreadBinding {
  provider: ChatProviderRef
  model: string
}

/**
 * Earlier messages condensed to fit the model's window. The messages themselves
 * stay in the thread; requests carry this in place of those up to `upToMessageId`.
 */
export interface ChatThreadSummary {
  content: string
  /** The last message the summary covers. */
  upToMessageId: string
  /** Tokens every request carries besides the conversation (instructions, context). */
  overhead: number
  createdAt: string
  /** What writing the summary took. */
  usage?: ChatUsage
}

/** A single conversation thread, persisted as one JSON file. */
export interface ChatThread {
  schemaVersion: typeof CHAT_SCHEMA_VERSION
  /** UUID. File name is `${id}.json`. */
  id: string
  /** The document's `chatAssetId` this thread lives under. */
  documentAssetId: string
  /**
   * Vault-relative path the thread was created from. Informational only —
   * the link that survives rename is `documentAssetId`, not this path.
   */
  documentPath: string
  /** Derived from the first user message or hand-edited later. */
  title: string
  createdAt: string
  modifiedAt: string
  messages: ChatMessage[]
  /**
   * Set when the first user message is sent. Later turns must use the same
   * provider and model, or the composer stays disabled.
   */
  chatBinding?: ChatThreadBinding
  /** Set once the conversation grew too long for the model's window. */
  summary?: ChatThreadSummary
  /** When set, the thread appears under Favourites (sorted by this desc). */
  favouritedAt?: string
}

/**
 * Per-vault AI settings. API keys do NOT live here — they go in this
 * device's key store, one per provider (`key-store.ts`). Config that IS safe
 * to ship in the vault's `config.json` (and therefore sync to Dropbox)
 * lives here.
 */
export interface ChatSettings {
  /** Chat is off until the person turns it on in Settings. Off, none of it runs, and only the phone's greyed-out Ask shows. */
  enabled: boolean
  /** The provider chat uses now: the last model picked. Null until one is chosen. */
  provider: ChatProviderRef | null
  /** Model id as the provider names it, e.g. `anthropic/claude-sonnet-4`. Empty until chosen. */
  model: string
  /** The models to switch between in the composer, from any provider. */
  picks: ChatPick[]
  /** Providers the person added, besides the built-in ones. */
  providers?: ChatProviderInstance[]
  /**
   * Context window in tokens, typed per model (key `provider|model`). Wins over
   * what the provider reports, and fills in where it reports none.
   */
  contextWindows?: Record<string, number>
  /**
   * Base URL per built-in provider; blank or absent = the provider's default.
   * Kept per provider so an address typed for one never receives another's key.
   */
  baseUrls?: Partial<Record<ChatProviderId, string>>
  /**
   * System prompt prepended to every chat. If blank, the context builder's
   * default (below) is used instead.
   */
  systemPrompt?: string
  /**
   * Max characters of document content to include as context. Above this
   * the context is truncated with an explanatory note. Naive by design —
   * v1 doesn't count tokens.
   */
  maxContextChars: number
}

export const DEFAULT_CHAT_SETTINGS: ChatSettings = {
  enabled: false,
  provider: null,
  model: '',
  picks: [],
  maxContextChars: 40_000,
}

/** Shape of the API-key record stored in IndexedDB. */
export interface ChatKeyRecord {
  apiKey: string
}
