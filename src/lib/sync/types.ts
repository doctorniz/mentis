export interface RemoteFileEntry {
  path: string
  /** Content hash or revision ID from the remote provider */
  hash: string
  /** Which version of the file this is, named when replacing it; '' for a folder. */
  rev: string
  modifiedAt: string
  isDirectory: boolean
  size: number
}

export interface RemoteListResult {
  entries: RemoteFileEntry[]
  cursor: string | null
  hasMore: boolean
}

export interface RemoteChangeResult {
  entries: RemoteFileEntry[]
  deleted: string[]
  cursor: string
  hasMore: boolean
}

export interface RemoteSyncProvider {
  readonly type: 'dropbox'

  getAuthUrl(redirectUri: string): string
  handleAuthCallback(code: string, redirectUri: string): Promise<void>
  isAuthenticated(): Promise<boolean>
  logout(): Promise<void>

  /** Create remote folder chain if missing (optional). */
  prepareRemoteRoot?(): Promise<void>

  listFiles(cursor?: string): Promise<RemoteListResult>
  listChanges(cursor: string): Promise<RemoteChangeResult>

  download(remotePath: string): Promise<Uint8Array>
  /**
   * Write the file in place of the version `rev`, or as a new file when `rev` is null.
   * Null, and nothing written, when the remote holds another version with other contents.
   */
  upload(remotePath: string, data: Uint8Array, rev: string | null): Promise<RemoteFileEntry | null>
  /** The file as the remote has it now; null when it has none. */
  stat(remotePath: string): Promise<RemoteFileEntry | null>
  mkdir(remotePath: string): Promise<void>
  remove(remotePath: string): Promise<void>
  /** Move a file within the remote root. */
  move(fromPath: string, toPath: string): Promise<void>
  /** Names of the folders directly inside `remotePath`; empty when it is missing. */
  listFolders(remotePath: string): Promise<string[]>
  /** The provider's content hash of `data`, comparable to `RemoteFileEntry.hash`. */
  contentHash?(data: Uint8Array): Promise<string>
}

export type SyncStatus = 'idle' | 'syncing' | 'error'

export interface SyncManifestEntry {
  path: string
  localHash: string
  remoteHash: string
  /** The remote version `remoteHash` was read from; missing in entries from before it was kept. */
  remoteRev?: string
  lastSyncedAt: string
}

export interface SyncManifest {
  entries: SyncManifestEntry[]
  lastCursor: string | null
  lastSyncTimestamp: string | null
}

export interface SyncTokenData {
  accessToken: string
  refreshToken: string | null
  expiresAt: number
}

export interface LocalChangeSet {
  created: string[]
  modified: string[]
  deleted: string[]
}
