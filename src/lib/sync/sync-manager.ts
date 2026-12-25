import type { FileSystemAdapter } from '@/lib/fs/types'
import type { VaultChange } from '@/lib/fs/track'
import type { RemoteSyncProvider, RemoteFileEntry, SyncManifestEntry, SyncStatus } from './types'
import { SyncState } from './sync-state'
import { detectLocalChanges, hashBytes, walkDir, type HashCache } from './change-detector'
import { buildSyncExcludeMatcher, isSyncExcluded } from './excludes'
import { foldersOf, localNames, sameName } from './local-names'
import {
  conflictCopyPath,
  resolveSyncConflict,
  decideRemoteUpdate,
  decideRemoteDelete,
  decideLocalDelete,
  needsDeleteConfirmation,
  type RemoteDeleteAction,
} from './conflicts'
import { TRASH_DIR, expiredTrashDays, moveToLocalTrash, trashPath } from './trash'
import {
  canvasConflictCopy,
  canvasRefs,
  drawingAssetOf,
  isCanvasPath,
  isDamagedCanvas,
  isDrawingPath,
  isLayerPath,
  layerPaths,
  type CanvasRefs,
} from './canvas-conflict'
import { uniqueVaultPath } from '@/lib/fs/unique-path'
import { fileTypes } from '@/core/registries'
import { putFileHashes, validFileHashes } from '@/lib/search/index'
import { TUTORIALS_DIR } from '@/lib/vault'

/** File hashes remembered in the vault index, so unchanged files are not re-read. */
const indexHashCache: HashCache = { valid: validFileHashes, put: putFileHashes }

export type SyncStatusListener = (status: SyncStatus, message?: string) => void

/** A true conflict: both sides changed; the losing side was saved as `copyPath`. */
export interface SyncConflict {
  path: string
  winner: 'local' | 'remote'
  copyPath: string
}

export type SyncConflictListener = (conflict: SyncConflict) => void

/** A true conflict on a drawing's file, and which side's version stays. */
interface DrawingConflict {
  path: string
  winner: 'local' | 'remote'
}

/**
 * Asked before a run deletes many files (see `needsDeleteConfirmation`).
 * Resolves true to delete them (into the trash), false to keep them: each
 * file is restored on the side it is missing from.
 */
export type DeleteConfirmer = (counts: { deletes: number; tracked: number }) => Promise<boolean>

/** Told of each file sync wrote here, so an open editor can show it. */
export type PulledListener = (path: string, data: Uint8Array) => void

/**
 * A file changed here is sent once its changes have paused for this long: an open drawing
 * is saved every few seconds, each time with whole layers.
 */
export const SEND_PAUSE_MS = 5_000
/** How often one send looks again for files saved, or changed on Dropbox, meanwhile. */
const DRAWING_SEND_ROUNDS = 5

/** Whether `path` is one of `paths`, or in a folder that is. */
function isUnder(path: string, paths: Set<string>): boolean {
  for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) {
    if (paths.has(path.slice(0, end))) return true
  }
  return false
}

export class SyncManager {
  private state: SyncState
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private listeners = new Set<SyncStatusListener>()
  private conflictListeners = new Set<SyncConflictListener>()
  private confirmDeletes: DeleteConfirmer | null = null
  private pulledListener: PulledListener | null = null
  private hasUnsavedEdits: (path: string) => boolean = () => false
  /** Drawing files pulled in this run: told together at its end, when the drawing is whole. */
  private pulledDrawings = new Map<string, Uint8Array>()
  /** Drawings whose remote version was copied in this run, by path and by asset id. */
  private remoteDrawingsKept = new Set<string>()
  /** Which side stays for the files of each drawing copied in this run: the same for all. */
  private drawingWinners = new Map<string, 'local' | 'remote'>()
  /**
   * Files Dropbox would not take, because another device had changed them since this one
   * last saw them. The next run settles them.
   */
  private refused = new Set<string>()
  /** The last send of each file still under way: one at a time, each onto the one before. */
  private sending = new Map<string, Promise<boolean>>()
  /** Paths changed here a moment ago: the timer of the last change, and whether it left. */
  private changing = new Map<string, { timer: ReturnType<typeof setTimeout>; gone: boolean }>()
  /**
   * Paths whose changes have paused and are not sent yet, and whether each was deleted or
   * moved away. Asking the disk will not do: where case does not count, a file renamed only
   * in case is still found under its old name.
   */
  private toSend = new Map<string, boolean>()
  /**
   * What was deleted or moved away in the app since the last full sync. That is no reason
   * to ask before deleting it on Dropbox, as files that vanished some other way are.
   */
  private removedHere = new Set<string>()
  /** The full sync, pull or send of changes in progress; a poll tick during it is skipped. */
  private inFlight: Promise<void> | null = null
  /** The send of changes, while that is what `inFlight` is. */
  private sendingChanges: Promise<void> | null = null
  /** Set for good by `stop`: another manager may be using the manifest by now. */
  private stopped = false
  /** The remote trash is emptied of old days once per manager (per launch). */
  private remoteTrashPruned = false
  /** Paths already announced this fullSync — the push and pull loops can
   *  both evaluate the same conflicting path; the user hears about it once. */
  private announcedConflicts = new Set<string>()
  private _status: SyncStatus = 'idle'
  /**
   * Excluded paths are invisible to sync in BOTH directions: skipped by
   * the local scan and the push path, ignored in remote listings/deltas,
   * and their stale manifest rows are purged without a remote delete.
   */
  private isExcluded: (path: string) => boolean

  constructor(
    private provider: RemoteSyncProvider,
    private fs: FileSystemAdapter,
    private vaultId: string,
    private pollIntervalMs: number = 30_000,
    excludePaths?: string[],
  ) {
    this.state = new SyncState(vaultId)
    this.isExcluded = buildSyncExcludeMatcher(excludePaths)
  }

  get status(): SyncStatus {
    return this._status
  }

  onStatusChange(listener: SyncStatusListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Notified once per file per sync run when a TRUE conflict resolves. */
  onConflict(listener: SyncConflictListener): () => void {
    this.conflictListeners.add(listener)
    return () => this.conflictListeners.delete(listener)
  }

  /** Without a confirmer, a run that needs confirmation keeps the files. */
  onConfirmDeletes(confirmer: DeleteConfirmer): void {
    this.confirmDeletes = confirmer
  }

  onPulled(listener: PulledListener): void {
    this.pulledListener = listener
  }

  /** How to tell whether an open editor holds edits it has not written yet. */
  onCheckUnsaved(check: (path: string) => boolean): void {
    this.hasUnsavedEdits = check
  }

  /**
   * Which of these drawings an open editor holds unsaved strokes for, by path and by
   * asset id. It writes every layer back, so all of the drawing's files count.
   */
  private async unsavedDrawings(paths: Iterable<string>): Promise<(path: string) => boolean> {
    const unsaved = new Set<string>()
    for (const path of paths) {
      if (!isCanvasPath(path) || !this.hasUnsavedEdits(path)) continue
      unsaved.add(path)
      const refs = canvasRefs(await this.fs.readFile(path).catch(() => new Uint8Array()))
      if (refs) unsaved.add(refs.assetId)
    }
    return (path) => unsaved.has(drawingAssetOf(path) ?? path)
  }

  /**
   * The end of a run, also one that failed: announce the drawings it pulled. One drawn on
   * meanwhile is about to be written back over them, so what was pulled is copied first.
   */
  private async finishDrawings(): Promise<void> {
    const pulled = new Map(this.pulledDrawings)
    this.pulledDrawings.clear()
    if (pulled.size === 0) return
    try {
      const tracked = (await this.state.getAllEntries()).map((e) => e.path)
      const all = new Set([...tracked, ...pulled.keys()])
      const isUnsaved = await this.unsavedDrawings(all)
      const drawnOn: DrawingConflict[] = []
      for (const [path, data] of pulled) {
        if (this.remoteDrawingsKept.has(drawingAssetOf(path) ?? path)) continue
        if (isUnsaved(path) || (await this.currentLocalHash(path)) !== (await hashBytes(data))) {
          drawnOn.push({ path, winner: 'local' })
        }
      }
      await this.keepLosingDrawings(drawnOn, all, pulled)
      for (const { path } of drawnOn) {
        // An older format, all in its one file.
        if (!isCanvasPath(path) || this.announcedConflicts.has(path)) continue
        await this.keepCopy(path, pulled.get(path)!, 'local')
      }
    } finally {
      for (const [path, data] of pulled) this.pulledListener?.(path, data)
    }
  }

  private setStatus(status: SyncStatus, message?: string) {
    this._status = status
    for (const fn of this.listeners) fn(status, message)
  }

  /** One full sync or pull at a time; a second full sync joins the first. */
  private exclusive(run: () => Promise<void>): Promise<void> {
    const p: Promise<void> = run().finally(() => {
      if (this.inFlight === p) this.inFlight = null
    })
    this.inFlight = p
    return p
  }

  /** Resolves true when the run may delete; asks only when the guard trips. */
  private async mayDelete(deletes: number, tracked: number): Promise<boolean> {
    if (!needsDeleteConfirmation(deletes, tracked)) return true
    this.setStatus('syncing', `Waiting to confirm ${deletes} deletions…`)
    return (await this.confirmDeletes?.({ deletes, tracked })) ?? false
  }

  // --------------- Full sync (vault open) ---------------

  fullSync(): Promise<void> {
    const sending = this.sendingChanges
    if (this.inFlight && this.inFlight !== sending) return this.inFlight
    return this.exclusive(async () => {
      await sending?.catch(() => {})
      await this.runFullSync()
    })
  }

  private async runFullSync(): Promise<void> {
    this.setStatus('syncing', 'Starting full sync…')
    this.announcedConflicts.clear()
    this.remoteDrawingsKept.clear()
    this.drawingWinners.clear()
    const refused = this.takeRefused()
    const removedBefore = [...this.removedHere]
    try {
      await this.provider.prepareRemoteRoot?.()

      const localChanges = await detectLocalChanges(
        this.fs,
        this.state,
        this.isExcluded,
        indexHashCache,
      )
      const manifestMap = new Map<string, SyncManifestEntry>()
      for (const e of await this.state.getAllEntries()) {
        // Purge stale rows for excluded paths (e.g. snapshots synced
        // before excludes existed) WITHOUT touching the remote copy.
        if (this.isExcluded(e.path)) {
          await this.state.removeEntry(e.path)
          continue
        }
        manifestMap.set(e.path, e)
      }

      // Collect all remote files (excluded paths stay invisible)
      const locallyDeleted = new Set(localChanges.deleted)
      const nameHere = this.namesHere(
        manifestMap.values(),
        foldersOf([
          ...[...manifestMap.keys()].filter((path) => !locallyDeleted.has(path)),
          ...localChanges.created,
        ]),
      )
      const remoteMap = new Map<string, RemoteFileEntry>()
      const addRemote = async (entries: RemoteFileEntry[]) => {
        for (const e of entries) {
          if (e.isDirectory || this.isExcluded(e.path)) continue
          const path = await nameHere(e.path)
          if (!this.isExcluded(path)) remoteMap.set(path, { ...e, path })
        }
      }
      let result = await this.provider.listFiles()
      await addRemote(result.entries)
      while (result.hasMore && result.cursor) {
        result = await this.provider.listFiles(result.cursor)
        await addRemote(result.entries)
      }

      // Work out every delete before changing anything, so a run that
      // would delete many files can ask first.
      const locallyChanged = new Set([...localChanges.created, ...localChanges.modified])
      const trashRemote: string[] = []
      const pullBack: string[] = []
      const forget: string[] = []
      for (const path of localChanges.deleted) {
        const entry = manifestMap.get(path)
        if (!entry) continue
        const action = decideLocalDelete({
          manifestEntry: entry,
          remoteHash: remoteMap.get(path)?.hash ?? null,
        })
        if (action === 'trash-remote') trashRemote.push(path)
        else if (action === 'pull') pullBack.push(path)
        else forget.push(path)
      }
      // In the manifest, gone from the remote, unchanged here: deleted remotely.
      // A local edit is pushed back by the push loop below instead.
      const trashLocal: string[] = []
      const remoteNames = new Set([...remoteMap.keys()].map((path) => path.toLowerCase()))
      for (const entry of manifestMap.values()) {
        if (remoteMap.has(entry.path) || locallyDeleted.has(entry.path)) continue
        if (locallyChanged.has(entry.path)) continue
        // Beside a file here with its name in another case: Dropbox has one for both.
        if (remoteNames.has(entry.path.toLowerCase())) continue
        if (await this.fs.exists(entry.path)) trashLocal.push(entry.path)
        else forget.push(entry.path)
      }

      const unexplained = trashRemote.filter((path) => !isUnder(path, this.removedHere))
      const deletes = unexplained.length + trashLocal.length
      const keep = !(await this.mayDelete(deletes, manifestMap.size))
      this.setStatus('syncing', 'Syncing…')

      // Conflicting drawings are copied whole before any of their files moves.
      const isUnsaved = await this.unsavedDrawings(remoteMap.keys())
      const drawingConflicts: DrawingConflict[] = []
      for (const path of locallyChanged) {
        const remote = remoteMap.get(path)
        if (!remote || !isDrawingPath(path)) continue
        const manifestEntry = manifestMap.get(path)
        if (!manifestEntry) {
          if (await this.differsFromRemote(path, remote)) {
            drawingConflicts.push({ path, winner: 'local' })
          }
          continue
        }
        const decision = resolveSyncConflict({
          isLocallyChanged: true,
          remoteHash: remote.hash,
          remoteModifiedAt: remote.modifiedAt,
          manifestEntry,
        })
        if (decision.isTrueConflict) {
          drawingConflicts.push({ path, winner: isUnsaved(path) ? 'local' : decision.winner })
        }
      }
      for (const [path, remote] of remoteMap) {
        const entry = manifestMap.get(path)
        if (!entry || entry.remoteHash === remote.hash || locallyChanged.has(path)) continue
        if (isUnsaved(path)) drawingConflicts.push({ path, winner: 'local' })
      }
      await this.keepLosingDrawings(drawingConflicts, [...remoteMap.keys(), ...locallyChanged])

      // Push local creates and modifications
      const settled = new Set<string>()
      for (const path of [...localChanges.created, ...localChanges.modified]) {
        const remote = remoteMap.get(path)
        if (remote && !manifestMap.has(path)) {
          await this.settleUntracked(path, remote)
          settled.add(path)
          continue
        }
        if (remote) {
          const winner = await this.resolveConflict(
            path,
            localChanges,
            remote,
            manifestMap.get(path),
            refused,
          )
          if (winner === 'remote') {
            await this.pullFile(path, remote)
            continue
          }
        } else if (!manifestMap.has(path) && (await this.isUntouchedTutorial(path))) {
          continue
        }
        await this.pushFileInternal(path, remote ?? null)
      }

      // Pull remote files that are new or newer
      for (const [path, remote] of remoteMap) {
        if (remote.isDirectory || settled.has(path) || locallyDeleted.has(path)) continue
        const manifestEntry = manifestMap.get(path)

        if (!manifestEntry) {
          // New remote file — pull
          await this.pullFile(path, remote)
        } else if (manifestEntry.remoteHash !== remote.hash) {
          // Remote changed since last sync
          if (locallyChanged.has(path)) {
            const winner = await this.resolveConflict(
              path,
              localChanges,
              remote,
              manifestEntry,
              refused,
            )
            if (winner === 'remote') {
              await this.pullFile(path, remote)
            }
            // if local wins, it was already pushed above
          } else {
            await this.pullFile(path, remote)
          }
        }
      }

      // Deleted here, edited remotely since: the edit comes back.
      for (const path of pullBack) await this.pullFile(path, remoteMap.get(path)!)

      // Deleted here: trash the remote copy, or (kept) download it again.
      const changedThere = new Set<string>()
      for (const [path, remote] of remoteMap) {
        const asset = drawingAssetOf(path)
        if (asset && manifestMap.get(path)?.remoteHash !== remote.hash) changedThere.add(asset)
      }
      const kept = new Set(keep ? unexplained : [])
      const back = await this.bringBackDrawings(
        trashRemote.filter((path) => !kept.has(path)),
        changedThere,
        async (path) => remoteMap.get(path) ?? null,
      )
      for (const path of trashRemote) {
        if (back.has(path)) continue
        if (kept.has(path)) {
          await this.pullFile(path, remoteMap.get(path)!)
        } else {
          await this.trashRemoteFile(path)
          await this.state.removeEntry(path)
        }
      }

      // Deleted remotely: trash the local file, or (kept) upload it again.
      const drawnHere = new Set([...locallyChanged].map(drawingAssetOf))
      const stays = keep
        ? () => true
        : await this.drawingsStaying(trashLocal, async ({ assetId }) => drawnHere.has(assetId))
      for (const path of trashLocal) {
        if (stays(path)) {
          await this.pushFileInternal(path, null)
        } else {
          await moveToLocalTrash(this.fs, path)
          await this.state.removeEntry(path)
        }
      }

      for (const path of forget) await this.state.removeEntry(path)
      for (const path of removedBefore) this.removedHere.delete(path)
      await this.finishDrawings()

      if (result.cursor) {
        await this.state.setCursor(result.cursor)
      }
      await this.state.setLastSyncTimestamp(new Date().toISOString())

      if (!this.remoteTrashPruned) {
        this.remoteTrashPruned = true
        await this.pruneRemoteTrash().catch(() => {})
      }
      this.setStatus('idle')
    } catch (err) {
      for (const path of refused) this.refused.add(path)
      await this.finishDrawings().catch(() => {})
      this.setStatus('error', err instanceof Error ? err.message : String(err))
      throw err
    }
  }

  // --------------- Push single file (after save) ---------------

  /** Send a file at once. Any other change here is sent soon after: see `changedHere`. */
  async pushFile(path: string): Promise<void> {
    if (this.isExcluded(path)) return
    if ((await this.isUntouchedTutorial(path)) && !(await this.state.getEntry(path))) return
    this.setStatus('syncing', `Pushing ${path}…`)
    try {
      if (await this.pushFileInternal(path)) {
        this.setStatus('idle')
        return
      }
    } catch (err) {
      this.setStatus('error', err instanceof Error ? err.message : String(err))
      throw err
    }
    // Changed by another device: bring that in now. A run already under way may have
    // looked at Dropbox before the change.
    await this.inFlight?.catch(() => {})
    if (this.refused.has(path)) await this.pull()
  }

  // --------------- Send what changed here ---------------

  /** A file or folder was written, moved or deleted in the app: it is sent after a pause. */
  changedHere({ here, gone }: VaultChange): void {
    if (this.stopped) return
    const paths = new Map<string, boolean>()
    const note = (given: string | undefined, isGone: boolean) => {
      const path = given?.replace(/^\/+/, '')
      // A drawing's layers go with its `.canvas`, which is written after them.
      if (path && !this.isExcluded(path) && !isLayerPath(path)) paths.set(path, isGone)
    }
    note(gone, true)
    note(here, false)
    if (paths.size === 0) return
    const timer = setTimeout(() => {
      for (const [path, isGone] of paths) {
        // Changed again since: that change has its own timer.
        if (this.changing.get(path)?.timer !== timer) continue
        this.changing.delete(path)
        this.toSend.set(path, isGone)
      }
      // A failure is reported via setStatus.
      this.sendPaused().catch(() => {})
    }, SEND_PAUSE_MS)
    for (const [path, isGone] of paths) {
      this.changing.set(path, { timer, gone: isGone })
      if (isGone) this.removedHere.add(path)
      else this.removedHere.delete(path)
    }
  }

  /** Send everything changed here now, without waiting for a pause. */
  async sendChanges(): Promise<void> {
    for (const [path, { gone }] of this.changing) this.toSend.set(path, gone)
    this.changing.clear()
    await this.sendPaused()
  }

  /**
   * It takes its turn with full syncs and pulls, which would otherwise see half a drawing
   * arrive on Dropbox and take it for another device's.
   */
  private async sendPaused(): Promise<void> {
    while (this.inFlight) await this.inFlight.catch(() => {})
    if (this.toSend.size === 0) return
    const changes = [...this.toSend]
    this.toSend.clear()
    const run = this.exclusive(async () => {
      let failure: unknown
      const removed: string[] = []
      const attempt = async (tried: [string, boolean][], send: () => Promise<void>) => {
        try {
          await send()
        } catch (err) {
          // Offline, say: the next check of Dropbox tries again.
          for (const [path, gone] of tried) {
            if (!this.toSend.has(path)) this.toSend.set(path, gone)
          }
          failure ??= err
        }
      }
      for (const [path, gone] of changes) {
        if (gone) removed.push(path)
        else await attempt([[path, false]], () => this.sendPath(path))
      }
      await attempt(
        removed.map((path) => [path, true]),
        () => this.sendRemovals(removed),
      )
      if (!failure) return
      this.setStatus('error', failure instanceof Error ? failure.message : String(failure))
      throw failure
    })
    this.sendingChanges = run
    try {
      await run
    } finally {
      if (this.sendingChanges === run) this.sendingChanges = null
    }
  }

  /** Send a file, or the files of a folder that was moved or copied here. */
  private async sendPath(path: string): Promise<void> {
    if (this.stopped || !(await this.fs.exists(path))) return
    const bytes = await this.fs.readFile(path).catch(() => null)
    if (!bytes) {
      for (const file of await walkDir(this.fs, path, this.isExcluded)) {
        await this.sendPath(file.path)
      }
      return
    }
    if (isCanvasPath(path)) return this.sendDrawing(path)
    const entry = await this.entryOf(path)
    if (entry ? entry.localHash === (await hashBytes(bytes)) : await this.isUntouchedTutorial(path))
      return
    this.setStatus('syncing', `Pushing ${path}…`)
    if (await this.pushFileInternal(path)) this.setStatus('idle')
    // Changed by another device: bring that in now.
    else await this.runPull()
  }

  /** What was deleted or moved away here: a full sync works out what that means there. */
  private async sendRemovals(paths: string[]): Promise<void> {
    if (paths.length === 0 || this.stopped) return
    const gone = new Set(paths)
    for (const { path } of await this.state.getAllEntries()) {
      if (this.isExcluded(path) || !isUnder(path, gone)) continue
      if (await this.fs.exists(path)) continue
      return this.runFullSync()
    }
    // Nothing there was ever sent.
    for (const path of paths) this.removedHere.delete(path)
  }

  private async sendDrawing(path: string): Promise<void> {
    if ((await this.unsentFiles(path)).length === 0 || this.stopped) return
    // Another device's strokes first: a drawing changed on both sides is copied whole
    // before any of its files moves.
    await this.runPull()
    for (let round = 0; round < DRAWING_SEND_ROUNDS; round++) {
      const files = await this.unsentFiles(path)
      if (files.length === 0) {
        this.setStatus('idle')
        return
      }
      this.setStatus('syncing', `Pushing ${path}…`)
      // The `.canvas` goes alone, once every layer it shows is there.
      const layers = files.filter((file) => file !== path)
      let taken = true
      for (const file of layers.length > 0 ? layers : files) {
        if (this.stopped) return
        taken = await this.pushFileInternal(file)
        if (!taken) break
      }
      if (this.stopped) return
      if (!taken) await this.runPull()
    }
    // Still being drawn on: the next send goes on from here.
    this.toSend.set(path, false)
    this.setStatus('idle')
  }

  /** The files of a drawing that changed here since they were last synced, the `.canvas` last. */
  private async unsentFiles(path: string): Promise<string[]> {
    const bytes = await this.fs.readFile(path).catch(() => null)
    if (!bytes) return []
    const refs = canvasRefs(bytes)
    const files = refs ? await this.layersDrawnHere(refs) : []
    if ((await hashBytes(bytes)) !== (await this.entryOf(path))?.localHash) files.push(path)
    return files.filter((file) => !this.isExcluded(file))
  }

  /**
   * Send a file in place of the remote version `onto` (null: there is none), or of the
   * one last synced when not given. False when the remote has moved on from that: it is
   * left as it is, and the file waits in `refused`.
   */
  private async pushFileInternal(path: string, onto?: RemoteFileEntry | null): Promise<boolean> {
    const before = this.sending.get(path)
    const sent = (async () => {
      await before?.catch(() => {})
      return this.send(path, onto)
    })()
    this.sending.set(path, sent)
    try {
      return await sent
    } finally {
      if (this.sending.get(path) === sent) this.sending.delete(path)
    }
  }

  private async send(path: string, onto?: RemoteFileEntry | null): Promise<boolean> {
    // The version before the contents: read after them, it could be one brought in meanwhile,
    // which these contents know nothing of and would replace.
    const rev = onto === undefined ? await this.lastSyncedRev(path) : (onto?.rev ?? null)
    const data = await this.fs.readFile(path)
    const localHash = await hashBytes(data)

    await this.ensureRemoteDirs(path)

    const remote = rev === undefined ? null : await this.provider.upload(path, data, rev)
    if (!remote) {
      this.refused.add(path)
      return false
    }
    await this.state.setEntry({
      path,
      localHash,
      remoteHash: remote.hash,
      remoteRev: remote.rev,
      lastSyncedAt: new Date().toISOString(),
    })
    return true
  }

  /**
   * Turns a path from the remote into the file's name here: the one in the manifest, or
   * the one it has been given since, which the manifest then takes.
   */
  private namesHere(
    entries: Iterable<SyncManifestEntry>,
    list = async (folder: string) => (await this.fs.readdir(folder)).map((e) => e.name),
  ): (path: string) => Promise<string> {
    const rows = new Map<string, SyncManifestEntry>()
    const byName = new Map<string, SyncManifestEntry>()
    for (const entry of entries) {
      rows.set(entry.path, entry)
      byName.set(entry.path.toLowerCase(), entry)
    }
    const spelledHere = localNames(list)
    return async (path) => {
      const row = rows.get(path) ?? byName.get(path.toLowerCase())
      const name = await spelledHere(row?.path ?? path)
      if (row && name !== row.path && !rows.has(name)) {
        const renamed = { ...row, path: name }
        await this.state.setEntry(renamed)
        await this.state.removeEntry(row.path)
        rows.delete(row.path)
        rows.set(name, renamed)
        byName.set(name.toLowerCase(), renamed)
      }
      return name
    }
  }

  /** The manifest row of a file here, also when it was last synced with its name in another case. */
  private async entryOf(path: string): Promise<SyncManifestEntry | null> {
    const entry = await this.state.getEntry(path)
    if (entry) return entry
    const others = (await this.state.getAllEntries()).filter((e) => sameName(e.path, path))
    if (others.length === 0) return null
    // Another file, still here with its own name, keeps its row.
    await this.namesHere(others)(others[0].path)
    return this.state.getEntry(path)
  }

  /** The remote version last synced: null when there is none, undefined when it is gone. */
  private async lastSyncedRev(path: string): Promise<string | null | undefined> {
    const entry = await this.entryOf(path)
    if (!entry) return null
    if (entry.remoteRev) return entry.remoteRev
    const remote = await this.provider.stat(path)
    if (!remote) return null
    return remote.hash === entry.remoteHash ? remote.rev : undefined
  }

  /** The refused files, for a run about to look at the remote; it puts them back if it fails. */
  private takeRefused(): Set<string> {
    const refused = this.refused
    this.refused = new Set()
    return refused
  }

  /** Create the remote parent folders of `path`. */
  private async ensureRemoteDirs(path: string): Promise<void> {
    const parts = path.split('/')
    let dir = ''
    for (let i = 0; i < parts.length - 1; i++) {
      dir = dir ? `${dir}/${parts[i]}` : parts[i]
      try {
        await this.provider.mkdir(dir)
      } catch {
        // directory may already exist
      }
    }
  }

  // --------------- Trash ---------------

  /** Move a remote file into the remote's trash folder for today. */
  private async trashRemoteFile(path: string): Promise<void> {
    const dest = trashPath(path, new Date())
    await this.ensureRemoteDirs(dest)
    await this.provider.move(path, dest)
  }

  /** Empty the remote trash's day folders older than a month. */
  private async pruneRemoteTrash(): Promise<void> {
    const days = await this.provider.listFolders(TRASH_DIR)
    for (const day of expiredTrashDays(days, new Date())) {
      await this.provider.remove(`${TRASH_DIR}/${day}`)
    }
  }

  // --------------- Pull remote changes (periodic) ---------------

  pull(): Promise<void> {
    if (this.inFlight) return Promise.resolve()
    return this.exclusive(() => this.runPull())
  }

  private async runPull(): Promise<void> {
    this.setStatus('syncing', 'Pulling remote changes…')
    this.announcedConflicts.clear()
    this.remoteDrawingsKept.clear()
    this.drawingWinners.clear()
    let refused = new Set<string>()
    try {
      const cursor = await this.state.getCursor()

      if (cursor && this.provider.type === 'dropbox') {
        refused = this.takeRefused()
        // Collect every page first, so deletes can be counted before any
        // is applied. A later page's event for a path replaces an earlier one.
        const changes = new Map<string, RemoteFileEntry | null>()
        // Most pulls bring nothing: the manifest is read for the first path only.
        let names: ReturnType<typeof this.namesHere> | null = null
        const nameHere = async (path: string) => {
          names ??= this.namesHere(await this.state.getAllEntries())
          return names(path)
        }
        const lookUp = async (path: string) => {
          const remote = await this.provider.stat(path)
          changes.set(path, remote && { ...remote, path })
        }
        let page = await this.provider.listChanges(cursor)
        for (;;) {
          const there = new Set<string>()
          for (const e of page.entries) {
            const path = await nameHere(e.path)
            changes.set(path, { ...e, path })
            there.add(path)
          }
          for (const p of page.deleted) {
            const path = await nameHere(p)
            // Under one spelling deleted, under another not: ask which it is.
            if (there.has(path)) await lookUp(path)
            else changes.set(path, null)
          }
          if (!page.hasMore) break
          page = await this.provider.listChanges(page.cursor)
        }
        for (const path of refused) {
          if (!changes.has(path)) await lookUp(path)
        }
        await this.applyRemoteChanges(changes, refused)
        await this.finishDrawings()
        await this.state.setCursor(page.cursor)
      } else {
        // Fallback: full listing comparison (no delta cursor yet)
        await this.runFullSync()
        return
      }

      await this.state.setLastSyncTimestamp(new Date().toISOString())
      this.setStatus('idle')
    } catch (err) {
      for (const path of refused) this.refused.add(path)
      await this.finishDrawings().catch(() => {})
      this.setStatus('error', err instanceof Error ? err.message : String(err))
      throw err
    }
  }

  /** `changes` maps each path to its new remote entry, or null when deleted. */
  private async applyRemoteChanges(
    changes: Map<string, RemoteFileEntry | null>,
    refused: Set<string>,
  ): Promise<void> {
    const updates: RemoteFileEntry[] = []
    const deletes = new Map<string, RemoteDeleteAction>()
    for (const [path, remote] of changes) {
      if (this.isExcluded(path)) continue
      if (remote) {
        if (!remote.isDirectory) updates.push(remote)
        continue
      }
      const manifestEntry = await this.state.getEntry(path)
      const localExists = await this.fs.exists(path)
      deletes.set(
        path,
        decideRemoteDelete({
          manifestEntry,
          localExists,
          localHash: localExists ? await this.currentLocalHash(path) : null,
        }),
      )
    }

    const toTrash = [...deletes].filter(([, a]) => a === 'delete-local').map(([p]) => p)
    const tracked = (await this.state.getAllEntries()).filter((e) => !this.isExcluded(e.path))
    const keep = !(await this.mayDelete(toTrash.length, tracked.length))
    this.setStatus('syncing', 'Pulling remote changes…')

    // Conflicting drawings are copied whole before any of their files moves.
    const isUnsaved = await this.unsavedDrawings(tracked.map((e) => e.path))
    const drawingConflicts: DrawingConflict[] = []
    for (const remote of updates) {
      if (!isDrawingPath(remote.path)) continue
      const manifestEntry = await this.state.getEntry(remote.path)
      const localHash = await this.currentLocalHash(remote.path)
      if (!manifestEntry) {
        if (localHash !== null && (await this.differsFromRemote(remote.path, remote))) {
          drawingConflicts.push({ path: remote.path, winner: 'local' })
        }
        continue
      }
      const decision = decideRemoteUpdate({
        manifestEntry,
        localHash,
        remoteHash: remote.hash,
        remoteModifiedAt: remote.modifiedAt,
      })
      if (decision.isTrueConflict) {
        drawingConflicts.push({
          path: remote.path,
          winner: decision.action === 'pull' && !isUnsaved(remote.path) ? 'remote' : 'local',
        })
      } else if (decision.action === 'pull' && isUnsaved(remote.path)) {
        drawingConflicts.push({ path: remote.path, winner: 'local' })
      }
    }
    await this.keepLosingDrawings(drawingConflicts, [
      ...tracked.map((e) => e.path),
      ...updates.map((u) => u.path),
    ])

    for (const remote of updates) {
      const manifestEntry = await this.state.getEntry(remote.path)
      const localHash = await this.currentLocalHash(remote.path)

      if (!manifestEntry && localHash !== null) {
        await this.settleUntracked(remote.path, remote)
        continue
      }

      const decision = decideRemoteUpdate({
        manifestEntry,
        localHash,
        remoteHash: remote.hash,
        remoteModifiedAt: remote.modifiedAt,
      })

      let action = decision.action
      if (decision.isTrueConflict) {
        const winner = this.drawingWinners.get(remote.path)
        if (winner) action = winner === 'remote' ? 'pull' : 'push-local'
        else if (this.savedHereLast(remote.path, refused)) action = 'push-local'
        await this.keepLosingSide(remote.path, action === 'pull' ? 'remote' : 'local')
      } else if (action === 'none' && refused.has(remote.path)) {
        // Saved again there with the same contents: only the version it replaces was out of date.
        if (localHash !== null && localHash !== manifestEntry?.localHash) action = 'push-local'
      }

      if (action === 'pull') {
        await this.pullFile(remote.path, remote)
      } else if (action === 'push-local') {
        // Unpushed local edit wins — re-assert it instead of clobbering.
        // The upload also realigns the manifest.
        await this.pushFileInternal(remote.path, remote)
      }
    }

    if (this.pulledDrawings.size > 0) await this.bringBackPulled()

    const stays = keep
      ? () => true
      : await this.drawingsStaying(toTrash, async (refs) => {
          const layers = await this.layersDrawnHere(refs)
          // The rest of a drawing that stays is sent below.
          for (const path of layers) if (!deletes.has(path)) await this.pushFileInternal(path)
          return layers.length > 0
        })
    for (const [path, action] of deletes) {
      if (action === 'push-local' || (action === 'delete-local' && stays(path))) {
        // Local edit wins over remote delete (full sync's re-upload rule),
        // or the user chose to keep the files.
        await this.pushFileInternal(path, null)
        continue
      }
      if (action === 'keep-local') continue
      if (action === 'delete-local') await moveToLocalTrash(this.fs, path)
      await this.state.removeEntry(path)
    }
  }

  /**
   * A file on both sides that sync has no record of: a reconnect, a wiped
   * manifest, or a second device using the same remote folder. Same bytes:
   * just record it. Different: local stays, and the remote version is kept
   * as a conflict copy instead of being overwritten.
   */
  private async settleUntracked(path: string, remote: RemoteFileEntry): Promise<void> {
    if (!(await this.differsFromRemote(path, remote))) {
      await this.state.setEntry({
        path,
        localHash: await hashBytes(await this.fs.readFile(path)),
        remoteHash: remote.hash,
        remoteRev: remote.rev,
        lastSyncedAt: new Date().toISOString(),
      })
      return
    }
    // A tutorial as the app wrote it is never worth a conflict copy.
    if (await this.isUntouchedTutorial(path)) {
      await this.pullFile(path, remote)
      return
    }
    await this.keepLosingSide(path, 'local')
    await this.pushFileInternal(path, remote)
  }

  /**
   * Whether the local file is one of a new vault's Tutorials, never edited. Every new
   * vault has its own, so one stays on its device until it is edited: sent, it would
   * come back to a cloud vault whose owner deleted it.
   */
  private async isUntouchedTutorial(path: string): Promise<boolean> {
    if (!path.startsWith(`${TUTORIALS_DIR}/`)) return false
    const { isUntouchedTutorial } = await import('@/lib/vault/tutorials')
    return isUntouchedTutorial(path, new TextDecoder().decode(await this.fs.readFile(path)))
  }

  /** Whether the local file's bytes differ from `remote` (assumed so when the
   *  provider cannot hash content the way it does). */
  private async differsFromRemote(path: string, remote: RemoteFileEntry): Promise<boolean> {
    if (!this.provider.contentHash) return true
    return (await this.provider.contentHash(await this.fs.readFile(path))) !== remote.hash
  }

  /** SHA-256 of the local file's current bytes; null when missing/unreadable. */
  private async currentLocalHash(path: string): Promise<string | null> {
    try {
      return await hashBytes(await this.fs.readFile(path))
    } catch {
      return null
    }
  }

  /**
   * Before a true conflict overwrites one side, save that side beside the
   * file as a conflict copy (which then syncs like any file), and tell the
   * listeners. If the copy cannot be saved this throws, so nothing is
   * overwritten. Runs once per path per sync run.
   */
  private async keepLosingSide(path: string, winner: 'local' | 'remote'): Promise<void> {
    if (this.announcedConflicts.has(path)) return
    const loser =
      winner === 'remote' ? await this.fs.readFile(path) : await this.provider.download(path)
    await this.keepCopy(path, loser, winner)
  }

  private async keepCopy(
    path: string,
    loser: Uint8Array,
    winner: 'local' | 'remote',
  ): Promise<void> {
    const copyPath = await uniqueVaultPath(
      this.fs,
      conflictCopyPath(path, new Date(), fileTypes.matchedSuffix(path)),
      fileTypes.matchedSuffix(path),
    )
    await this.fs.writeFile(copyPath, loser)
    await this.pushFileInternal(copyPath, null)
    this.announcedConflicts.add(path)
    for (const fn of this.conflictListeners) fn({ path, winner, copyPath })
  }

  /**
   * Save the losing side of each conflicting drawing whole, before any of its
   * files is transferred: a drawing is its `.canvas` file and a PNG per layer,
   * and per-file copies of those do not make a drawing (canvas-conflict.ts).
   * A layer file's drawing is found among `canvases` by its asset id. Paths
   * handled here are marked announced, so no per-file copy is made of them;
   * a drawing that cannot be copied this way (an older format) is left to the
   * per-file copies. `pulled` holds remote files already downloaded, at the end of a run:
   * the rest are as they were here, should the connection be gone by then.
   */
  private async keepLosingDrawings(
    conflicts: DrawingConflict[],
    canvases: Iterable<string>,
    pulled?: Map<string, Uint8Array>,
  ): Promise<void> {
    if (conflicts.length === 0) return
    const readLocal = async (path: string) => {
      try {
        return await this.fs.readFile(path)
      } catch {
        return null
      }
    }
    const readRemote = async (path: string) => {
      try {
        return pulled?.get(path) ?? (await this.provider.download(path))
      } catch {
        return pulled ? readLocal(path) : null
      }
    }

    let canvasOfAsset: Map<string, string> | null = null
    const groups = new Map<string, { winner: 'local' | 'remote'; paths: string[] }>()
    for (const conflict of conflicts) {
      let canvasPath = isCanvasPath(conflict.path) ? conflict.path : null
      if (!canvasPath) {
        if (!canvasOfAsset) {
          canvasOfAsset = new Map()
          for (const path of new Set(canvases)) {
            if (!isCanvasPath(path)) continue
            const bytes = (await readLocal(path)) ?? (await readRemote(path))
            const refs = bytes && canvasRefs(bytes)
            if (refs) canvasOfAsset.set(refs.assetId, path)
          }
        }
        canvasPath = canvasOfAsset.get(drawingAssetOf(conflict.path)!) ?? null
      }
      if (!canvasPath) continue
      const group = groups.get(canvasPath) ?? { winner: conflict.winner, paths: [] }
      group.paths.push(conflict.path)
      groups.set(canvasPath, group)
    }

    for (const [canvasPath, { winner, paths }] of groups) {
      const suffix = fileTypes.matchedSuffix(canvasPath)
      const copyPath = await uniqueVaultPath(
        this.fs,
        conflictCopyPath(canvasPath, new Date(), suffix),
        suffix,
      )
      const files = await canvasConflictCopy({
        canvasPath,
        copyPath,
        newAssetId: crypto.randomUUID(),
        read: winner === 'remote' ? readLocal : readRemote,
      })
      if (!files) continue
      for (const [path, data] of files) {
        await this.ensureLocalDirs(path)
        await this.fs.writeFile(path, data)
      }
      // Sent once it is whole here, so losing the connection cannot leave part of it.
      for (const path of files.keys()) await this.pushFileInternal(path, null)
      for (const path of [canvasPath, ...paths]) {
        this.announcedConflicts.add(path)
        this.drawingWinners.set(path, winner)
      }
      if (winner === 'local') {
        this.remoteDrawingsKept.add(canvasPath)
        const refs = canvasRefs((await readLocal(canvasPath)) ?? new Uint8Array())
        if (refs) this.remoteDrawingsKept.add(refs.assetId)
      }
      for (const fn of this.conflictListeners) fn({ path: canvasPath, winner, copyPath })
    }
  }

  // --------------- Deleted drawings ---------------
  //
  // A drawing is several files (canvas-conflict.ts), so whether to delete them is one
  // decision: an edit to any of them keeps them all, and a layer goes only with the last
  // drawing that shows it. A renamed drawing keeps its layers, so its old name can go.

  /**
   * Every drawing here, by path, with the layers it is shown from, and the damaged ones.
   * Folders kept out of sync count too: the layers of a drawing there still sync.
   */
  private async drawingsHere(): Promise<{ drawings: Map<string, CanvasRefs>; damaged: string[] }> {
    const drawings = new Map<string, CanvasRefs>()
    const damaged: string[] = []
    for (const { path } of await walkDir(this.fs, '', isSyncExcluded)) {
      if (!isCanvasPath(path)) continue
      const bytes = await this.fs.readFile(path)
      const refs = canvasRefs(bytes)
      if (refs) drawings.set(path, refs)
      else if (isDamagedCanvas(bytes)) damaged.push(path)
    }
    return { drawings, damaged }
  }

  /** The layers of a drawing that changed here since they were last synced. */
  private async layersDrawnHere(refs: CanvasRefs): Promise<string[]> {
    const layers: string[] = []
    for (const path of layerPaths(refs)) {
      const hash = await this.currentLocalHash(path)
      if (hash !== null && hash !== (await this.state.getEntry(path))?.localHash) layers.push(path)
    }
    return layers
  }

  /**
   * Which of the files deleted on Dropbox stay here: a drawing `edited` here or with unsaved
   * strokes, and the layers of any drawing that stays. Asked before each file goes, since
   * strokes can be drawn meanwhile and saving them writes the whole drawing again.
   */
  private async drawingsStaying(
    deletedThere: string[],
    edited: (refs: CanvasRefs) => Promise<boolean>,
  ): Promise<(path: string) => boolean> {
    if (!deletedThere.some(isDrawingPath)) return () => false
    const going = new Map<string, CanvasRefs>()
    const staying = new Map<string, CanvasRefs>()
    const deleted = new Set(deletedThere)
    const { drawings, damaged } = await this.drawingsHere()
    // Any layer could be one that a damaged drawing shows.
    const keepLayers = damaged.some((path) => !deleted.has(path))
    for (const [path, refs] of drawings) {
      ;(deleted.has(path) ? going : staying).set(path, refs)
    }
    const assets = new Set([...staying.values()].map((refs) => refs.assetId))
    for (const [path, refs] of going) {
      if (assets.has(refs.assetId) || !(await edited(refs))) continue
      staying.set(path, refs)
      going.delete(path)
    }
    const kept = new Set([...staying].flatMap(([path, refs]) => [path, ...layerPaths(refs)]))
    return (path) =>
      kept.has(path) ||
      (keepLayers && drawingAssetOf(path) !== null) ||
      [...going].some(
        ([canvas, refs]) =>
          (path === canvas || layerPaths(refs).includes(path)) && this.hasUnsavedEdits(canvas),
      )
  }

  /**
   * Bring back the drawings deleted here that were edited on Dropbox (`changedThere`, by asset
   * id), and any layer missing from a drawing here. `there` finds a file on Dropbox. Resolves
   * to the files brought back.
   */
  private async bringBackDrawings(
    deletedHere: string[],
    changedThere: Set<string>,
    there: (path: string) => Promise<RemoteFileEntry | null>,
  ): Promise<Set<string>> {
    const back = new Set<string>()
    if (!deletedHere.some(isDrawingPath)) return back
    const bringBack = async (path: string) => {
      const remote = await there(path)
      if (!remote) return
      await this.pullFile(path, remote)
      back.add(path)
    }
    const { drawings: here } = await this.drawingsHere()
    const assets = new Set([...here.values()].map((refs) => refs.assetId))
    const gone = [...changedThere].some((asset) => !assets.has(asset))
    for (const path of gone ? deletedHere.filter(isCanvasPath) : []) {
      if (!(await there(path))) continue
      const refs = canvasRefs(await this.provider.download(path))
      if (!refs || !changedThere.has(refs.assetId) || assets.has(refs.assetId)) continue
      await bringBack(path)
      here.set(path, refs)
    }
    const deleted = new Set(deletedHere)
    for (const layer of new Set([...here.values()].flatMap(layerPaths))) {
      if (deleted.has(layer)) await bringBack(layer)
    }
    return back
  }

  /** After a pull brought in drawing files: the rest of their drawings, where deleted here. */
  private async bringBackPulled(): Promise<void> {
    const changedThere = new Set<string>()
    const pulled = new Set<string>()
    for (const path of this.pulledDrawings.keys()) {
      const asset = drawingAssetOf(path)
      if (asset) changedThere.add(asset)
      else if (await this.fs.exists(path)) {
        const refs = canvasRefs(await this.fs.readFile(path))
        if (refs) pulled.add(refs.assetId)
      }
    }
    const deletedHere: string[] = []
    for (const { path } of await this.state.getAllEntries()) {
      if (this.isExcluded(path)) continue
      const asset = drawingAssetOf(path)
      // Only the drawings pulled: looking for every layer file is slow on a phone.
      if (asset ? !changedThere.has(asset) && !pulled.has(asset) : !isCanvasPath(path)) continue
      if (!(await this.fs.exists(path))) deletedHere.push(path)
    }
    await this.bringBackDrawings(deletedHere, changedThere, async (path) => {
      const remote = await this.provider.stat(path)
      return remote && { ...remote, path }
    })
  }

  /** Create the local parent folders of `path`. */
  private async ensureLocalDirs(path: string): Promise<void> {
    const parts = path.split('/')
    let dir = ''
    for (let i = 0; i < parts.length - 1; i++) {
      dir = dir ? `${dir}/${parts[i]}` : parts[i]
      if (!(await this.fs.exists(dir))) await this.fs.mkdir(dir)
    }
  }

  private async pullFile(path: string, remote: RemoteFileEntry): Promise<void> {
    const before = await this.currentLocalHash(path)
    const data = await this.provider.download(path)
    const localHash = await hashBytes(data)
    const drawing = isDrawingPath(path)

    if (!drawing && this.hasUnsavedEdits(path)) {
      // Its editor is about to write: that version stays, this one goes beside it. No
      // hash matches '', so the file counts as changed here until it has been sent.
      await this.keepCopy(path, data, 'local')
      await this.state.setEntry({
        path,
        localHash: '',
        remoteHash: remote.hash,
        remoteRev: remote.rev,
        lastSyncedAt: new Date().toISOString(),
      })
      return
    }
    // Saved here during the download, after the caller decided to pull.
    const now = await this.currentLocalHash(path)
    if (!drawing && now !== null && now !== before && now !== localHash) {
      await this.keepCopy(path, await this.fs.readFile(path), 'remote')
    }

    await this.ensureLocalDirs(path)
    await this.fs.writeFile(path, data)
    // Typed while it was being written: the editor has written over it, or will.
    const written = drawing ? localHash : await this.currentLocalHash(path)
    const typed = !drawing && (written !== localHash || this.hasUnsavedEdits(path))
    if (drawing) this.pulledDrawings.set(path, data)
    else if (!typed) this.pulledListener?.(path, data)
    await this.state.setEntry({
      path,
      localHash,
      remoteHash: remote.hash,
      remoteRev: remote.rev,
      lastSyncedAt: new Date().toISOString(),
    })
    if (typed) await this.keepCopy(path, data, 'local')
  }

  // --------------- Conflict resolution ---------------

  private async resolveConflict(
    path: string,
    localChanges: { created: string[]; modified: string[] },
    remote: RemoteFileEntry,
    manifestEntry: SyncManifestEntry | undefined,
    refused: Set<string>,
  ): Promise<'local' | 'remote'> {
    const decision = resolveSyncConflict({
      isLocallyChanged: localChanges.modified.includes(path) || localChanges.created.includes(path),
      remoteHash: remote.hash,
      remoteModifiedAt: remote.modifiedAt,
      manifestEntry,
    })

    // TRUE conflicts (both sides changed): keep the side about to be replaced.
    if (!decision.isTrueConflict) return decision.winner
    const winner =
      this.drawingWinners.get(path) ??
      (this.savedHereLast(path, refused) ? 'local' : decision.winner)
    await this.keepLosingSide(path, winner)
    return winner
  }

  /**
   * Whether the file here is the later of two edits: it was being sent when the other was
   * found. A drawing's files are left to `drawingWinners`, which is one side for all of them.
   */
  private savedHereLast(path: string, refused: Set<string>): boolean {
    return refused.has(path) && !isDrawingPath(path)
  }

  // --------------- Polling ---------------

  startPolling(): void {
    this.stopPolling()
    // Stopped while its first full sync was running.
    if (this.stopped) return
    this.pollTimer = setInterval(() => {
      this.pull()
        // What could not be sent before; a change just made waits for its pause.
        .then(() => this.sendPaused())
        .catch(() => {
          // error already set via setStatus
        })
    }, this.pollIntervalMs)
  }

  stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  }

  /** No more checks, and no more changes are sent: the next full sync finds the rest. */
  stop(): void {
    this.stopped = true
    this.stopPolling()
    this.changing.clear()
    this.toSend.clear()
  }

  async disconnect(): Promise<void> {
    this.stop()
    await this.state.clear()
  }
}
