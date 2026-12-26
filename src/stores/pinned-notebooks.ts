import { create } from 'zustand'

const STORAGE_KEY = 'ink-pinned-notebooks'

/** Folder paths in the order they were pinned, by vault: two can have a folder of the same name. */
type Pins = Record<string, string[]>

function readStored(): Pins {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.fromEntries(
        Object.entries(parsed).flatMap(([vault, folders]) =>
          Array.isArray(folders)
            ? [[vault, [...new Set(folders.filter((f) => f && typeof f === 'string'))]]]
            : [],
        ),
      )
    }
  } catch {
    /* noop */
  }
  return {}
}

interface PinnedNotebooksState {
  pins: Pins
  setPinned: (vault: string, folders: string[]) => void
  togglePinned: (vault: string, folder: string) => void
  isPinned: (vault: string, folder: string) => boolean
}

/** The notebooks pinned to the phone's Home. This device's, so outside the vault. */
export const usePinnedNotebooksStore = create<PinnedNotebooksState>()((set, get) => ({
  pins: readStored(),
  setPinned: (vault, folders) => {
    const pins = { ...get().pins, [vault]: folders }
    if (!folders.length) delete pins[vault]
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(pins))
    } catch {
      /* noop */
    }
    set({ pins })
  },
  togglePinned: (vault, folder) => {
    const { pins, isPinned, setPinned } = get()
    const folders = pins[vault] ?? []
    setPinned(
      vault,
      isPinned(vault, folder) ? folders.filter((f) => f !== folder) : [...folders, folder],
    )
  },
  isPinned: (vault, folder) => get().pins[vault]?.includes(folder) ?? false,
}))
