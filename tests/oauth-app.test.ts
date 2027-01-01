// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }))
const setToken = vi.fn(async (..._: unknown[]) => {})
const getToken = vi.fn(async (): Promise<object | null> => null)
vi.mock('@/lib/sync/token-store', () => ({
  getToken: () => getToken(),
  setToken: (...a: unknown[]) => setToken(...a),
  clearToken: vi.fn(async () => {}),
}))

import { DropboxCallback } from '@/auth/dropbox-callback'
import { startLaunchInbox, type Entry } from '@/components/shell/launch-inbox'
import { VaultDropboxSyncPanel } from '@/components/views/vault-dropbox-sync-panel'
import {
  clearPendingSignIn,
  finishPendingSignIn,
  PHONE_WAIT_MS,
  readPendingSignIn,
  readSignInReply,
  savePendingSignIn,
  type PendingSignIn,
} from '@/lib/sync/oauth-app'
import { signInThroughBrowser } from '@/lib/sync/oauth-desktop'
import {
  APP_REDIRECT_URI,
  OAUTH_CALLBACK_EVENT,
  SYNC_SIGNED_IN_EVENT,
} from '@/lib/sync/oauth-session'
import { DropboxProvider } from '@/lib/sync/providers/dropbox'
import { useToastStore } from '@/stores/toast'
import { useVaultStore } from '@/stores/vault'
import { DEFAULT_VAULT_CONFIG } from '@/types/vault'

const PENDING_KEY = 'mentis_sync_pending_app_signin'
const VERIFIER_KEY = 'dbx_code_verifier'
const STATE = 'app-0123456789abcdef0123456789abcdef'
const vault = { vaultId: '~/Documents/Notes', remoteRoot: '/Apps/Mentis/Notes' }

const record = (over: Partial<PendingSignIn> = {}): PendingSignIn => ({
  state: STATE,
  ...vault,
  startedAt: Date.now(),
  ...over,
})
const link = (query: string, base = 'mentis://auth/dropbox') => `${base}?${query}`
const ok = link(`code=the-code&state=${STATE}`)

/** Dropbox's token endpoint. */
const dropbox = vi.fn()
const signedIn = vi.fn()

/** What a killed app leaves behind. */
function leaveBehind(over: Partial<PendingSignIn> = {}) {
  savePendingSignIn(record(over))
  localStorage.setItem(VERIFIER_KEY, 'the-verifier')
}
const sent = (call = 0) => dropbox.mock.calls[call][1].body as URLSearchParams
const settle = () => new Promise((r) => setTimeout(r, 20))

beforeEach(() => {
  // vitest sets the build's defines as globals, so a test can be the phone app.
  vi.stubGlobal('__MENTIS_MOBILE__', true)
  vi.stubGlobal('__TAURI_INTERNALS__', {})
  vi.stubGlobal('fetch', dropbox)
  localStorage.clear()
  invoke.mockReset()
  setToken.mockClear()
  signedIn.mockClear()
  dropbox.mockReset()
  dropbox.mockImplementation(async () =>
    Response.json({ access_token: 'at', refresh_token: 'rt', expires_in: 14400 }),
  )
  useToastStore.setState({ toasts: [] })
  window.addEventListener(SYNC_SIGNED_IN_EVENT, signedIn)
})
afterEach(() => {
  window.removeEventListener(SYNC_SIGNED_IN_EVENT, signedIn)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the pending sign-in record', () => {
  it('is kept, read back and cleared', () => {
    expect(readPendingSignIn()).toBeNull()
    const pending = record()
    savePendingSignIn(pending)
    expect(readPendingSignIn()).toEqual(pending)
    clearPendingSignIn(STATE)
    expect(localStorage.getItem(PENDING_KEY)).toBeNull()
  })

  it('of a newer attempt is not cleared by an older one', () => {
    savePendingSignIn(record({ state: 'app-newer' }))
    clearPendingSignIn(STATE)
    expect(readPendingSignIn()?.state).toBe('app-newer')
  })

  it.each(['{', 'null', '1', '{}', '{"state":"s"}', '{"state":1,"vaultId":"v"}'])(
    'is ignored when malformed: %s',
    (raw) => {
      localStorage.setItem(PENDING_KEY, raw)
      expect(readPendingSignIn()).toBeNull()
    },
  )
})

describe('readSignInReply', () => {
  it.each(['mentis://auth/dropbox', 'https://mentis.ink/auth/dropbox'])(
    'reads the code from %s',
    (base) => {
      expect(readSignInReply(link(`code=c&state=${STATE}`, base), STATE)).toEqual({ code: 'c' })
    },
  )

  it('gives the reason for a refusal, the description first', () => {
    expect(readSignInReply(link(`error=access_denied&state=${STATE}`), STATE)).toEqual({
      error: 'access_denied',
    })
    expect(
      readSignInReply(
        link(`error=access_denied&error_description=The+user+said+no&state=${STATE}`),
        STATE,
      ),
    ).toEqual({ error: 'The user said no' })
  })

  it('reports a missing code', () => {
    expect(readSignInReply(link(`state=${STATE}`), STATE)).toEqual({
      error: 'Sign-in finished without an authorization code.',
    })
  })

  it('is null for another attempt, no state, or no link', () => {
    expect(readSignInReply(link('code=c&state=app-other'), STATE)).toBeNull()
    expect(readSignInReply(link('code=c'), STATE)).toBeNull()
    expect(readSignInReply('not a link', STATE)).toBeNull()
  })
})

describe('the website callback page', () => {
  it.each(['sl.AbC-_123', 'a/b+c d%2F=&é'])('hands the code back as it came: %s', async (code) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const before = window.location.href
    const arrived = `/auth/dropbox?code=${encodeURIComponent(code)}&state=${STATE}`
    // Only what the page reads and sets; a real one would leave the test page.
    const location = { search: new URL(arrived, 'https://mentis.ink').search, href: '' }
    const spy = vi.spyOn(window, 'location', 'get').mockReturnValue(location as Location)
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () => root.render(createElement(DropboxCallback)))
    const button = host.querySelector('a')
    spy.mockRestore()

    expect(window.location.href).toBe(before)
    expect(button?.textContent).toBe('Open Mentis')
    expect(button?.getAttribute('href')).toBe(location.href)
    expect(location.href.startsWith('mentis://auth/dropbox?')).toBe(true)
    expect(readSignInReply(location.href, STATE)).toEqual({ code })
    await act(async () => root.unmount())
  })
})

describe('finishPendingSignIn', () => {
  it.each(['mentis://auth/dropbox', 'https://mentis.ink/auth/dropbox'])(
    'trades the code for the token, with the kept verifier (%s)',
    async (base) => {
      leaveBehind()
      await finishPendingSignIn(link(`code=a%2Fb&state=${STATE}`, base))

      expect(dropbox).toHaveBeenCalledTimes(1)
      expect(sent().get('code')).toBe('a/b')
      expect(sent().get('code_verifier')).toBe('the-verifier')
      expect(sent().get('redirect_uri')).toBe(APP_REDIRECT_URI)
      expect(setToken).toHaveBeenCalledWith(
        'dropbox',
        vault.vaultId,
        expect.objectContaining({ accessToken: 'at', refreshToken: 'rt' }),
      )
      expect(signedIn).toHaveBeenCalledTimes(1)
      expect(localStorage.length).toBe(0)
    },
  )

  it('clears the record before asking Dropbox, so the same link twice is one exchange', async () => {
    leaveBehind()
    dropbox.mockImplementationOnce(async () => {
      expect(readPendingSignIn()).toBeNull()
      return Response.json({ access_token: 'at', expires_in: 1 })
    })
    await Promise.all([finishPendingSignIn(ok), finishPendingSignIn(ok)])
    await finishPendingSignIn(ok)
    expect(dropbox).toHaveBeenCalledTimes(1)
    expect(signedIn).toHaveBeenCalledTimes(1)
  })

  it('does nothing with no record', async () => {
    localStorage.setItem(VERIFIER_KEY, 'the-verifier')
    await finishPendingSignIn(ok)
    expect(dropbox).not.toHaveBeenCalled()
    expect(localStorage.getItem(VERIFIER_KEY)).toBe('the-verifier')
  })

  it('ignores a link for another attempt and keeps waiting', async () => {
    leaveBehind()
    await finishPendingSignIn(link('code=c&state=app-other'))
    expect(dropbox).not.toHaveBeenCalled()
    await finishPendingSignIn(ok)
    expect(signedIn).toHaveBeenCalledTimes(1)
  })

  it('forgets an attempt older than the wait', async () => {
    leaveBehind({ startedAt: Date.now() - PHONE_WAIT_MS - 1 })
    await finishPendingSignIn(ok)
    expect(dropbox).not.toHaveBeenCalled()
    expect(localStorage.length).toBe(0)
  })

  it.each([`error=access_denied&state=${STATE}`, `state=${STATE}`])(
    'forgets a refused attempt quietly: %s',
    async (query) => {
      leaveBehind()
      await finishPendingSignIn(link(query))
      expect(dropbox).not.toHaveBeenCalled()
      expect(signedIn).not.toHaveBeenCalled()
      expect(localStorage.length).toBe(0)
    },
  )

  it('rejects and forgets when Dropbox refuses the code', async () => {
    leaveBehind()
    dropbox.mockImplementationOnce(async () => new Response('invalid_grant', { status: 400 }))
    await expect(finishPendingSignIn(ok)).rejects.toThrow('invalid_grant')
    expect(signedIn).not.toHaveBeenCalled()
    expect(localStorage.length).toBe(0)
  })

  it.each([
    ['the website', false, false],
    ['a phone browser', true, false],
    ['the desktop app', false, true],
  ])('never runs on %s', async (_, mobile, tauri) => {
    vi.stubGlobal('__MENTIS_MOBILE__', mobile)
    if (!tauri) delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    leaveBehind()
    await finishPendingSignIn(ok)
    expect(dropbox).not.toHaveBeenCalled()
    expect(readPendingSignIn()).not.toBeNull()
  })
})

describe('sign-in on the phone, the app still running', () => {
  function provider() {
    return {
      getAuthUrl: vi.fn(
        (redirect: string) => `https://www.dropbox.com/oauth2/authorize?r=${redirect}`,
      ),
      handleAuthCallback: vi.fn(async () => {}),
    }
  }
  /** Wait for the browser to be opened; the attempt's `state`. */
  async function opened(): Promise<string> {
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
    return new URL(invoke.mock.calls[0][1].authUrl).searchParams.get('state')!
  }
  const comeBack = (url: string) =>
    window.dispatchEvent(new CustomEvent(OAUTH_CALLBACK_EVENT, { detail: url }))

  it('opens the browser, never the desktop listener, with the record kept', async () => {
    const p = provider()
    const done = signInThroughBrowser(p, vault)
    const state = await opened()
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(['oauth_open'])
    expect(p.getAuthUrl).toHaveBeenCalledWith(APP_REDIRECT_URI)
    expect(state).toMatch(/^app-[0-9a-f]{32}$/)
    expect(readPendingSignIn()).toEqual({ state, ...vault, startedAt: expect.any(Number) })

    comeBack(link('code=c&state=app-other'))
    expect(readPendingSignIn()).not.toBeNull()
    comeBack(link(`code=a%2Fb&state=${state}`))
    // At once: whoever looks next must not find it.
    expect(readPendingSignIn()).toBeNull()
    await done
    expect(p.handleAuthCallback).toHaveBeenCalledWith('a/b', APP_REDIRECT_URI)
  })

  it('reports a refusal and clears the record', async () => {
    const p = provider()
    const done = signInThroughBrowser(p, vault)
    const failed = expect(done).rejects.toThrow('The user said no')
    comeBack(link(`error_description=The+user+said+no&state=${await opened()}`))
    await failed
    expect(p.handleAuthCallback).not.toHaveBeenCalled()
    expect(readPendingSignIn()).toBeNull()
  })

  it('clears the record when the browser does not open', async () => {
    // Its wait is left running, as before; never let it end in this test.
    vi.useFakeTimers()
    invoke.mockRejectedValue('cannot open the browser')
    await expect(signInThroughBrowser(provider(), vault)).rejects.toThrow('cannot open')
    expect(readPendingSignIn()).toBeNull()
  })

  it('clears the record when it times out', async () => {
    vi.useFakeTimers()
    const done = signInThroughBrowser(provider(), vault)
    const failed = expect(done).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(PHONE_WAIT_MS - 1)
    expect(readPendingSignIn()).not.toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    await failed
    expect(readPendingSignIn()).toBeNull()
  })
})

describe('a sign-in link in the inbox', () => {
  let inbox: Entry[] = []
  let stop = () => {}
  const other = vi.fn(async () => {})
  const messages = () => useToastStore.getState().toasts.map((t) => t.message)

  beforeEach(() => {
    inbox = []
    invoke.mockImplementation(async (name: string) =>
      name === 'inbox_take' ? inbox.splice(0) : null,
    )
  })
  afterEach(() => stop())

  it('finishes the sign-in of an app that was closed, on the next start', async () => {
    // The first run: it opens the browser, then the process is gone, and with
    // it the waiting sign-in. Only what is stored is left.
    new DropboxProvider({ clientId: 'k', ...vault }).getAuthUrl(APP_REDIRECT_URI)
    const verifier = localStorage.getItem(VERIFIER_KEY)
    savePendingSignIn(record())
    vi.resetModules()
    const next = await import('@/components/shell/launch-inbox')

    inbox = [
      { type: 'oauth-callback', url: link(`code=a%2Fb&state=${STATE}`) },
      { type: 'launch', target: 'journal' },
    ]
    stop = next.startLaunchInbox(other)
    await vi.waitFor(() => expect(signedIn).toHaveBeenCalledTimes(1))
    expect(dropbox).toHaveBeenCalledTimes(1)
    expect(sent().get('code')).toBe('a/b')
    expect(sent().get('code_verifier')).toBe(verifier)
    expect(setToken).toHaveBeenCalledWith('dropbox', vault.vaultId, expect.anything())
    expect(localStorage.length).toBe(0)
    expect(other).toHaveBeenCalledWith({ type: 'launch', target: 'journal' })
  })

  it('is exchanged once when the app is still waiting for it', async () => {
    stop = startLaunchInbox(other)
    const done = signInThroughBrowser(new DropboxProvider({ clientId: 'k', ...vault }), vault)
    await vi.waitFor(() => expect(readPendingSignIn()).not.toBeNull())
    const url = link(`code=c&state=${readPendingSignIn()!.state}`)
    inbox = [
      { type: 'oauth-callback', url },
      { type: 'oauth-callback', url },
    ]
    window.dispatchEvent(new Event('mentis:inbox'))
    await done
    await settle()
    expect(dropbox).toHaveBeenCalledTimes(1)
    expect(messages()).toEqual([])
  })

  it('says nothing when consent was refused or nobody is waiting', async () => {
    leaveBehind()
    inbox = [
      { type: 'oauth-callback', url: link(`error=access_denied&state=${STATE}`) },
      { type: 'oauth-callback', url: ok },
    ]
    stop = startLaunchInbox(other)
    await vi.waitFor(() => expect(localStorage.length).toBe(0))
    await settle()
    expect(dropbox).not.toHaveBeenCalled()
    expect(messages()).toEqual([])
  })

  it('says so, without the details, when the exchange fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    leaveBehind()
    dropbox.mockImplementationOnce(async () => new Response('invalid_grant', { status: 400 }))
    inbox = [{ type: 'oauth-callback', url: ok }]
    stop = startLaunchInbox(other)
    await vi.waitFor(() =>
      expect(messages()).toEqual(['Could not connect Dropbox. Try again in Settings › Sync.']),
    )
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('Settings on an iPhone', () => {
  it('has Sync', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone)')
    vi.resetModules()
    const { isIosApp } = await import('@/lib/fs/platform')
    expect(isIosApp()).toBe(true)
    const { default: sections } = await import('@/modules/sync/settings')
    expect(sections.map((s) => s.id)).toEqual(['sync.cloud'])
  })
})

describe('the Sync settings, open while a sign-in is finished elsewhere', () => {
  it('show it as connected', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    useVaultStore.setState({ activeVaultPath: vault.vaultId })
    const host = document.createElement('div')
    const panel = createRoot(host)
    await act(async () =>
      panel.render(
        createElement(VaultDropboxSyncPanel, {
          vaultConfig: {
            ...DEFAULT_VAULT_CONFIG,
            sync: { provider: 'dropbox', remotePath: '/Apps/Mentis/Notes', pollIntervalMs: 30_000 },
          },
          setSync: () => {},
          saveNow: async () => {},
          persistSyncFieldsToDisk: false,
        }),
      ),
    )
    expect(host.textContent).toContain('Not connected')
    getToken.mockResolvedValueOnce({ accessToken: 'at' })
    await act(async () => void window.dispatchEvent(new Event(SYNC_SIGNED_IN_EVENT)))
    expect(host.textContent).toContain('Connected to Dropbox')
    await act(async () => panel.unmount())
  })
})
