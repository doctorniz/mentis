import type { ReminderRow } from '@/core/index/protocol'
import { OAUTH_CALLBACK_EVENT } from '@/lib/sync/oauth-session'
import { toast } from '@/stores/toast'

/**
 * What the phone asked the app to show — kept until the app is ready (Inbox.kt
 * on Android, src-tauri/src/inbox.rs on iOS) and taken here on start and
 * whenever the app comes back to the front.
 */

export type Entry =
  | {
      type: 'open-reminder'
      item: { kind: ReminderRow['kind']; path: string; title: string; at: string }
    }
  | { type: 'share-text'; text: string; subject?: string }
  | { type: 'share-files'; files: { path: string; name: string; mime: string }[] }
  | { type: 'launch'; target: 'capture' | 'task' | 'journal' }
  | { type: 'oauth-callback'; url: string }

async function take(): Promise<Entry[]> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<Entry[]>('inbox_take')
}

/**
 * A sign-in still waiting for the link has taken it by now, and this does
 * nothing. One whose app was closed meanwhile is finished here.
 */
async function finishSignIn(link: string): Promise<void> {
  try {
    const { finishPendingSignIn } = await import('@/lib/sync/oauth-app')
    await finishPendingSignIn(link)
  } catch {
    // Not logged: the error can quote Dropbox's answer.
    toast.error('Could not connect Dropbox. Try again in Settings › Sync.')
  }
}

async function handle(entry: Entry, other: (entry: Entry) => Promise<void>): Promise<void> {
  switch (entry.type) {
    case 'open-reminder': {
      const { openReminder } = await import('@/lib/reminders/actions')
      const { item } = entry
      openReminder({
        kind: item.kind,
        path: item.path,
        title: item.title,
        at: item.at,
        about: item.at,
      })
      break
    }
    case 'oauth-callback':
      window.dispatchEvent(new CustomEvent(OAUTH_CALLBACK_EVENT, { detail: entry.url }))
      // Not awaited: what else is waiting need not wait for Dropbox.
      void finishSignIn(entry.url)
      break
    default:
      await other(entry)
  }
}

/**
 * Start taking the inbox; entries other than a reminder go to `other` (shares
 * and shortcuts, for the capture module). Returns a function that stops it.
 */
export function startLaunchInbox(other: (entry: Entry) => Promise<void>): () => void {
  let busy = false
  let again = false
  const drain = async () => {
    if (busy) {
      again = true
      return
    }
    busy = true
    try {
      do {
        again = false
        for (const entry of await take()) await handle(entry, other)
      } while (again)
    } catch (e) {
      console.warn('[inbox] could not take what the phone sent:', e)
    } finally {
      busy = false
    }
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') void drain()
  }
  // iOS can deliver a link after the app is back in front; the shell then says
  // so (src-tauri/src/inbox.rs).
  const onInbox = () => void drain()
  void drain()
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('mentis:inbox', onInbox)
  return () => {
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('mentis:inbox', onInbox)
  }
}
