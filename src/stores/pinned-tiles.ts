import { create } from 'zustand'

/** What can be pinned to the top of the phone's Home. */
export const TILE_KEYS = ['calendar', 'tasks', 'thoughts', 'journal', 'bookmarks', 'chat'] as const

export type TileKey = (typeof TILE_KEYS)[number]

export const MAX_TILES = 3
export const DEFAULT_TILES: readonly TileKey[] = ['calendar', 'tasks', 'thoughts']

const STORAGE_KEY = 'ink-pinned-tiles'

function readStored(): TileKey[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (Array.isArray(parsed)) {
      const keys = parsed.filter((k): k is TileKey => TILE_KEYS.includes(k as TileKey))
      return [...new Set(keys)].slice(0, MAX_TILES)
    }
  } catch {
    /* noop */
  }
  return [...DEFAULT_TILES]
}

interface PinnedTilesState {
  /** In the order they were picked. */
  tiles: TileKey[]
  setTiles: (tiles: TileKey[]) => void
}

/** The phone's pinned tiles, chosen in Settings. This device's, so outside the vault. */
export const usePinnedTilesStore = create<PinnedTilesState>()((set) => ({
  tiles: readStored(),
  setTiles: (tiles) => {
    const next = tiles.slice(0, MAX_TILES)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      /* noop */
    }
    set({ tiles: next })
  },
}))
