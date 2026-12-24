// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

async function freshStore() {
  vi.resetModules()
  return import('@/stores/pinned-tiles')
}

describe('pinned tiles store', () => {
  beforeEach(() => localStorage.clear())

  it('starts on Calendar, Tasks and Thoughts', async () => {
    const { usePinnedTilesStore } = await freshStore()
    expect(usePinnedTilesStore.getState().tiles).toEqual(['calendar', 'tasks', 'thoughts'])
  })

  it('keeps a choice for the next launch, even none', async () => {
    const first = await freshStore()
    first.usePinnedTilesStore.getState().setTiles(['journal', 'chat'])
    const second = await freshStore()
    expect(second.usePinnedTilesStore.getState().tiles).toEqual(['journal', 'chat'])
    second.usePinnedTilesStore.getState().setTiles([])
    expect((await freshStore()).usePinnedTilesStore.getState().tiles).toEqual([])
  })

  it('holds three at most', async () => {
    const { usePinnedTilesStore } = await freshStore()
    usePinnedTilesStore.getState().setTiles(['calendar', 'tasks', 'thoughts', 'journal'])
    expect(usePinnedTilesStore.getState().tiles).toHaveLength(3)
  })

  it('drops unknown and repeated tiles from storage', async () => {
    localStorage.setItem('ink-pinned-tiles', JSON.stringify(['files', 'chat', 'chat', 'tasks']))
    const { usePinnedTilesStore } = await freshStore()
    expect(usePinnedTilesStore.getState().tiles).toEqual(['chat', 'tasks'])
  })

  it('falls back to the default when storage is unreadable', async () => {
    localStorage.setItem('ink-pinned-tiles', '{not json')
    const { usePinnedTilesStore } = await freshStore()
    expect(usePinnedTilesStore.getState().tiles).toEqual(['calendar', 'tasks', 'thoughts'])
  })
})
