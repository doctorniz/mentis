import { isTauri } from '@/lib/fs/platform'
import { APP_REDIRECT_URI, SYNC_SIGNED_IN_EVENT } from '@/lib/sync/oauth-session'

/**
 * The phone's sign-in once the browser has it. The phone may close the app
 * meanwhile, so what is needed to finish is kept in localStorage: this record,
 * and the PKCE verifier (providers/dropbox.ts). Never a code or a token.
 *
 * Whoever finishes a sign-in clears its record first, so it is finished once:
 * the attempt still waiting in the app (oauth-desktop.ts), or else
 * `finishPendingSignIn`.
 */
export interface PendingSignIn {
  state: string
  /** Must match `SyncProvider` token key (`activeVaultPath` / scoped vault path). */
  vaultId: string
  remoteRoot: string
  /** Unix ms. */
  startedAt: number
}

const PENDING_KEY = 'mentis_sync_pending_app_signin'

/** How long the phone waits for the browser to hand sign-in back. */
export const PHONE_WAIT_MS = 10 * 60 * 1000

export function savePendingSignIn(pending: PendingSignIn): void {
  localStorage.setItem(PENDING_KEY, JSON.stringify(pending))
}

export function readPendingSignIn(): PendingSignIn | null {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as PendingSignIn | null
    const valid =
      p &&
      typeof p.state === 'string' &&
      typeof p.vaultId === 'string' &&
      typeof p.remoteRoot === 'string' &&
      typeof p.startedAt === 'number'
    return valid ? p : null
  } catch {
    return null
  }
}

/** Forget the attempt with this `state`; a newer one is left alone. */
export function clearPendingSignIn(state: string): void {
  if (readPendingSignIn()?.state === state) localStorage.removeItem(PENDING_KEY)
}

export type SignInReply = { code: string } | { error: string }

/**
 * What a returned link says, or null if it does not answer the attempt with
 * this `state`. The link may be `mentis://…` or `https://…`.
 */
export function readSignInReply(link: string, state: string): SignInReply | null {
  let params: URLSearchParams
  try {
    params = new URL(link).searchParams
  } catch {
    return null
  }
  if (params.get('state') !== state) return null
  const error = params.get('error_description') ?? params.get('error')
  if (error) return { error }
  const code = params.get('code')
  return code ? { code } : { error: 'Sign-in finished without an authorization code.' }
}

/**
 * Finish a sign-in whose app was closed while the browser had it. Does nothing
 * unless the link answers the recorded attempt in time; a refused one is only
 * forgotten. Rejects if Dropbox cannot be asked for the token.
 */
export async function finishPendingSignIn(link: string): Promise<void> {
  if (!__MENTIS_MOBILE__ || !isTauri()) return
  const pending = readPendingSignIn()
  if (!pending) return
  const expired = Date.now() - pending.startedAt > PHONE_WAIT_MS
  const reply = readSignInReply(link, pending.state)
  if (!expired && !reply) return

  clearPendingSignIn(pending.state)
  if (expired || !reply || 'error' in reply) {
    forgetVerifier()
    return
  }
  try {
    const { DropboxProvider } = await import('@/lib/sync/providers/dropbox')
    await new DropboxProvider({
      clientId: process.env.NEXT_PUBLIC_DROPBOX_CLIENT_ID ?? '',
      vaultId: pending.vaultId,
      remoteRoot: pending.remoteRoot,
    }).handleAuthCallback(reply.code, APP_REDIRECT_URI)
  } catch (e) {
    forgetVerifier()
    throw e
  }
  window.dispatchEvent(new Event(SYNC_SIGNED_IN_EVENT))
}

/** The one `DropboxProvider` keeps; it removes it itself after a sign-in. */
function forgetVerifier(): void {
  localStorage.removeItem('dbx_code_verifier')
}
