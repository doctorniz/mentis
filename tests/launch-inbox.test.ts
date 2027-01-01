// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }))

import { startLaunchInbox, type Entry } from '@/components/shell/launch-inbox'
import { OAUTH_CALLBACK_EVENT } from '@/lib/sync/oauth-session'

const launch = (target: 'capture' | 'task' | 'journal'): Entry => ({ type: 'launch', target })

describe('startLaunchInbox', () => {
  let inbox: Entry[]
  let stop: () => void = () => {}
  const seen: Entry[] = []
  const other = vi.fn(async (entry: Entry) => void seen.push(entry))

  beforeEach(() => {
    inbox = []
    seen.length = 0
    invoke.mockReset()
    invoke.mockImplementation(async () => inbox.splice(0))
  })
  afterEach(() => stop())

  it('hands over what was waiting, in order', async () => {
    inbox = [launch('journal'), launch('task')]
    stop = startLaunchInbox(other)
    await vi.waitFor(() => expect(seen).toEqual([launch('journal'), launch('task')]))
  })

  it('passes a sign-in link on unchanged', async () => {
    const url = 'mentis://auth/dropbox?code=a%2Fb&state=s'
    const back = vi.fn()
    const onBack = (e: Event) => back((e as CustomEvent).detail)
    window.addEventListener(OAUTH_CALLBACK_EVENT, onBack)
    inbox = [{ type: 'oauth-callback', url }]
    stop = startLaunchInbox(other)
    await vi.waitFor(() => expect(back).toHaveBeenCalledWith(url))
    window.removeEventListener(OAUTH_CALLBACK_EVENT, onBack)
    expect(seen).toEqual([])
  })

  it('looks again when the shell says a link arrived', async () => {
    stop = startLaunchInbox(other)
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r))
    inbox = [launch('capture')]
    window.dispatchEvent(new Event('mentis:inbox'))
    await vi.waitFor(() => expect(seen).toEqual([launch('capture')]))
  })

  it('does not miss a link that arrives while it is looking', async () => {
    let answer = (_: Entry[]) => {}
    invoke.mockImplementationOnce(() => new Promise<Entry[]>((resolve) => (answer = resolve)))
    stop = startLaunchInbox(other)
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
    inbox = [launch('capture')]
    window.dispatchEvent(new Event('mentis:inbox'))
    answer([])
    await vi.waitFor(() => expect(seen).toEqual([launch('capture')]))
  })

  it('stops looking once stopped', async () => {
    stop = startLaunchInbox(other)
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r))
    stop()
    window.dispatchEvent(new Event('mentis:inbox'))
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise((r) => setTimeout(r))
    expect(invoke).toHaveBeenCalledTimes(1)
  })
})
