// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/views/calendar-view', () => ({
  CalendarView: () => createElement('div', null, 'the calendar'),
}))
vi.mock('@/lib/search', () => ({
  getReminderRows: async () => [],
  whenSearchIndexOpen: async () => {},
}))

import { TaskDetailDialog } from '@/components/tasks/task-detail-dialog'
import { CalendarPage } from '@/components/views/calendar-page'
import { VaultFsProvider, type VaultSessionValue } from '@/contexts/vault-fs-context'
import { isIosApp } from '@/lib/fs/platform'
import { applyNotificationActions } from '@/lib/reminders/notification-actions'
import type { TaskItem } from '@/types/tasks'

/** The iPhone app once had neither: nothing scheduled its reminders. */

const session = { vaultFs: {}, rootFs: {}, vaultPath: 'V', config: {} } as VaultSessionValue
const task = {
  id: 'a.md:0',
  path: 'a.md',
  line: 0,
  raw: '- [ ] Pay rent >2027-01-04',
  title: 'Pay rent',
  done: false,
  priority: 3,
  due: '2027-01-04',
} as TaskItem

let root: Root
const show = (what: ReactElement) =>
  act(async () => root.render(createElement(VaultFsProvider, { value: session, children: what })))

beforeEach(() => {
  // vitest sets the build's defines as globals, so a test can be the phone app.
  vi.stubGlobal('__MENTIS_MOBILE__', true)
  vi.stubGlobal('__TAURI_INTERNALS__', {})
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone)')
  localStorage.clear()
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('on an iPhone', () => {
  it('Calendar has its Reminders tab, which opens', async () => {
    expect(isIosApp()).toBe(true)
    await show(createElement(CalendarPage))
    expect(document.body.textContent).toContain('the calendar')
    const tab = [...document.querySelectorAll<HTMLElement>('button, [role=tab]')].find((b) =>
      b.textContent?.includes('Reminders'),
    )
    expect(tab).toBeDefined()
    await act(async () => tab!.click())
    expect(document.body.textContent).not.toContain('the calendar')
  })

  it('a task has Remind at', async () => {
    expect(isIosApp()).toBe(true)
    await show(createElement(TaskDetailDialog, { open: true, onOpenChange: () => {}, task }))
    const time = document.querySelector<HTMLInputElement>('input[type=time]')
    expect(time?.closest('label')?.textContent).toBe('Remind at')
    expect(time?.disabled).toBe(false)
  })
})

describe('choices made on notifications', () => {
  it('for another vault are taken and dropped', async () => {
    const invoke = vi.fn(async () => [
      {
        action: 'done',
        whenMs: 1,
        item: { kind: 'task', path: 'a.md', title: 'T', at: '2027-01-04T09:00', vault: 'Other' },
      },
    ])
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
    expect(await applyNotificationActions(session.vaultFs, 'V')).toEqual([])
    expect(invoke).toHaveBeenCalledTimes(1)
  })
})
