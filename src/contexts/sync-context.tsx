import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { SyncStatus } from '@/lib/sync/types'
import type { SyncManager } from '@/lib/sync/sync-manager'
import type { TrackedFs } from '@/lib/fs/track'
import { CONFIG_FILE, type VaultSyncConfig } from '@/types/vault'
import { toast } from '@/stores/toast'
import { SYNC_SIGNED_IN_EVENT } from '@/lib/sync/oauth-session'
import { announceNoteWritten } from '@/lib/notes/note-written'
import { hasUnsavedEdits } from '@/lib/notes/unsaved-edits'
import { readableRemotePath } from '@/lib/sync/remote-path'

const ConfirmDialog = lazy(() =>
  import('@/components/ui/confirm-dialog').then((m) => ({ default: m.ConfirmDialog })),
)

interface DeleteQuestion {
  deletes: number
  tracked: number
  answer: (deleteThem: boolean) => void
}

interface SyncContextValue {
  status: SyncStatus
  statusMessage: string | null
  pushFile: (path: string) => void
  triggerFullSync: () => void
  /** `SyncManager` is running (authenticated); manual sync does something. */
  canManualSync: boolean
}

const SyncContext = createContext<SyncContextValue | null>(null)

export function SyncProvider({
  vaultFs,
  vaultId,
  vaultLabel,
  syncConfig,
  children,
}: {
  vaultFs: TrackedFs
  /** Stable vault key for IndexedDB tokens (e.g. OPFS scoped path or `fsapi:…`). */
  vaultId: string
  /** Display name for building the default remote path (`/Apps/Mentis/<name>` in Dropbox). */
  vaultLabel: string
  syncConfig: VaultSyncConfig | undefined
  children: ReactNode
}) {
  const managerRef = useRef<SyncManager | null>(null)
  const [status, setStatus] = useState<SyncStatus>('idle')
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [canManualSync, setCanManualSync] = useState(false)
  // A sync run that would delete many files waits here for an answer.
  const [deleteQuestion, setDeleteQuestion] = useState<DeleteQuestion | null>(null)
  const prevStatusRef = useRef<SyncStatus>('idle')
  // Bumped when sign-in finishes without a page reload (the desktop app), so the
  // effect below looks for the new token.
  const [signInTick, setSignInTick] = useState(0)
  useEffect(() => {
    const onSignedIn = () => setSignInTick((n) => n + 1)
    window.addEventListener(SYNC_SIGNED_IN_EVENT, onSignedIn)
    return () => window.removeEventListener(SYNC_SIGNED_IN_EVENT, onSignedIn)
  }, [])

  // A phone may stop the app soon after it is left, so nothing waits then.
  const sendIfLeft = useCallback(() => {
    if (document.visibilityState === 'hidden') managerRef.current?.sendChanges().catch(() => {})
  }, [])

  // Primitive dependency key: excludePaths is a fresh array identity on
  // every config save; keying on the joined string avoids re-creating
  // the manager (and re-running fullSync) for unrelated config edits.
  const excludePathsKey = syncConfig?.excludePaths?.join('\n') ?? ''

  useEffect(() => {
    setCanManualSync(false)
    if (syncConfig?.provider !== 'dropbox') {
      managerRef.current?.stop()
      managerRef.current = null
      setStatus('idle')
      setStatusMessage(null)
      return
    }

    let cancelled = false
    let stopListening = () => {}

    void (async () => {
      try {
        const { DropboxProvider } = await import('@/lib/sync/providers/dropbox')
        const clientId = process.env.NEXT_PUBLIC_DROPBOX_CLIENT_ID ?? ''
        const provider = new DropboxProvider({
          clientId,
          vaultId,
          remoteRoot:
            readableRemotePath(syncConfig.remotePath) ||
            `/Apps/Mentis/${vaultLabel.replace(/\/+$/, '')}`,
        })

        const authenticated = await provider.isAuthenticated()
        if (!authenticated || cancelled) return

        const [{ SyncManager }, { followPulledConfig }] = await Promise.all([
          import('@/lib/sync/sync-manager'),
          import('@/lib/vault/pulled-config'),
        ])
        // Cleaned up while that loaded: nothing would ever stop this manager.
        if (cancelled) return
        const mgr = new SyncManager(
          provider,
          vaultFs.quiet,
          vaultId,
          syncConfig.pollIntervalMs,
          excludePathsKey ? excludePathsKey.split('\n') : undefined,
        )

        // True conflicts (both sides edited) keep one version in place and
        // the other in a conflict copy; the toast says where.
        mgr.onConflict(({ path, copyPath }) => {
          if (cancelled) return
          const name = path.split('/').pop() ?? path
          const copy = copyPath.split('/').pop() ?? copyPath
          toast.info(`Sync conflict: ${name}. The other version is in ${copy}.`)
        })

        const config = followPulledConfig(vaultFs)
        mgr.onCheckUnsaved(hasUnsavedEdits)
        mgr.onPulled((path, data) => {
          if (cancelled) return
          if (path === CONFIG_FILE) config.pulled(data)
          announceNoteWritten(
            path,
            path.endsWith('.md') ? new TextDecoder().decode(data) : undefined,
          )
        })

        mgr.onConfirmDeletes(
          (counts) =>
            new Promise<boolean>((resolve) => {
              if (cancelled) return resolve(false)
              setDeleteQuestion({ ...counts, answer: resolve })
            }),
        )

        mgr.onStatusChange((s, msg) => {
          if (!cancelled) {
            // After any syncing → idle transition, local FS may have changed
            if (s === 'idle' && prevStatusRef.current === 'syncing') {
              window.dispatchEvent(new CustomEvent('ink:vault-changed'))
              // Index what came down, so search and Tasks show it.
              void import('@/lib/search/build-vault-index').then((m) => m.reconcileSoon(vaultFs))
            }
            prevStatusRef.current = s
            setStatus(s)
            setStatusMessage(msg ?? null)
            if (s !== 'syncing') void config.runEnded().catch(() => {})
          }
        })

        managerRef.current = mgr
        stopListening = vaultFs.onChange((change) => {
          mgr.changedHere(change)
          sendIfLeft()
        })
        setCanManualSync(true)

        await mgr.fullSync()
        mgr.startPolling()
      } catch (err) {
        if (!cancelled) {
          setStatus('error')
          setStatusMessage(err instanceof Error ? err.message : String(err))
          setCanManualSync(managerRef.current !== null)
        }
      }
    })()

    return () => {
      cancelled = true
      stopListening()
      setDeleteQuestion((q) => {
        q?.answer(false)
        return null
      })
      managerRef.current?.stop()
      managerRef.current = null
      setCanManualSync(false)
      prevStatusRef.current = 'idle'
    }
  }, [
    syncConfig?.provider,
    syncConfig?.remotePath,
    syncConfig?.pollIntervalMs,
    excludePathsKey,
    vaultFs,
    vaultId,
    vaultLabel,
    signInTick,
    sendIfLeft,
  ])

  useEffect(() => {
    document.addEventListener('visibilitychange', sendIfLeft)
    return () => document.removeEventListener('visibilitychange', sendIfLeft)
  }, [sendIfLeft])

  const pushFile = useCallback((path: string) => {
    managerRef.current?.pushFile(path).catch(() => {
      // fire-and-forget; status listener handles error display
    })
  }, [])

  const triggerFullSync = useCallback(() => {
    const mgr = managerRef.current
    if (!mgr) return
    setStatus('syncing')
    setStatusMessage(null)
    mgr.fullSync().catch(() => {
      // `SyncManager` reports failure via `onStatusChange`
    })
  }, [])

  return (
    <SyncContext.Provider
      value={{ status, statusMessage, pushFile, triggerFullSync, canManualSync }}
    >
      {children}
      {deleteQuestion && (
        <Suspense fallback={null}>
          <ConfirmDialog
            open
            title={`Sync would delete ${deleteQuestion.deletes} of ${deleteQuestion.tracked} files.`}
            description="Deleted files are kept in _mentis/trash for a month."
            confirmLabel="Delete"
            cancelLabel="Keep files"
            onConfirm={() => deleteQuestion.answer(true)}
            onOpenChange={(open) => {
              if (open) return
              // After Delete this is a no-op: the promise is already settled.
              deleteQuestion.answer(false)
              setDeleteQuestion(null)
            }}
          />
        </Suspense>
      )}
    </SyncContext.Provider>
  )
}

export function useSyncPush(): (path: string) => void {
  const ctx = useContext(SyncContext)
  return ctx?.pushFile ?? noop
}

export function useSync(): SyncContextValue | null {
  return useContext(SyncContext)
}

function noop() {}
