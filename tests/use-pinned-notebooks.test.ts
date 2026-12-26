// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePinnedNotebooks, usePinToggle } from '@/components/shell/phone/use-pinned-notebooks'
import { usePinnedNotebooksStore } from '@/stores/pinned-notebooks'
import type { FileEntry } from '@/types/files'

const V = 'vaults/a'
const work = { name: 'Work', path: 'Work', isDirectory: true } as FileEntry
const session = { vaultPath: V, vaultFs: { readdir: async () => [work] } }

vi.mock('@/contexts/vault-fs-context', () => ({ useVaultSession: () => session }))

const pins = () => usePinnedNotebooksStore.getState().pins[V]
const { setPinned } = usePinnedNotebooksStore.getState()

beforeEach(() => {
  localStorage.clear()
  usePinnedNotebooksStore.setState({ pins: {} })
})
afterEach(cleanup)

describe('usePinToggle', () => {
  it('pins a notebook', () => {
    const { result } = renderHook(() => usePinToggle('Work'))
    expect(result.current?.label).toBe('Pin notebook')
    act(() => result.current?.toggle())
    expect(pins()).toEqual(['Work'])
    expect(result.current?.label).toBe('Unpin notebook')
  })

  it.each(['', 'Work/Receipts', 'Work/Receipts/2026', '_mentis', 'Calendar'])(
    'offers no pin for "%s"',
    (folder) => {
      expect(renderHook(() => usePinToggle(folder)).result.current).toBeNull()
    },
  )
})

describe('usePinnedNotebooks', () => {
  it.each([
    { where: 'on Home', root: [work] },
    { where: 'in Settings, without a listing', root: undefined },
  ])('never lists a pinned section, and forgets it: $where', async ({ root }) => {
    setPinned(V, ['Work/Receipts', 'Work', 'Work/Plans'])
    const seen: string[][] = []
    renderHook(() => seen.push(usePinnedNotebooks(root)))
    await waitFor(() => expect(pins()).toEqual(['Work']))
    expect(new Set(seen.map((s) => s.join()))).toEqual(new Set(['Work']))
    expect(JSON.parse(localStorage.getItem('ink-pinned-notebooks')!)).toEqual({ [V]: ['Work'] })
  })

  it('leaves stored pins alone until the root is read', () => {
    setPinned(V, ['Work/Receipts', 'Work'])
    expect(renderHook(() => usePinnedNotebooks(null)).result.current).toEqual(['Work'])
    expect(pins()).toEqual(['Work/Receipts', 'Work'])
  })
})
