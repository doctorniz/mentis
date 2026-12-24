import { create } from 'zustand'

export const HOME_TABS = ['notebooks', 'recent', 'starred'] as const
export type HomeTab = (typeof HOME_TABS)[number]

/** What is open over the phone's pages; one at a time. */
export type PhoneSheet =
  | { kind: 'vault' }
  | { kind: 'mentis' }
  /** A voice note for the notebook `folder`, or for Thoughts. */
  | { kind: 'voice'; folder: string | null }
  /** A photo for Thoughts: take one or choose one. */
  | { kind: 'photo' }
  | { kind: 'new-notebook' }
  | { kind: 'notebook'; folder: string }
  | { kind: 'note'; path: string }
  /** A new file of any type, in `folder` or, without one, the default folder. */
  | { kind: 'new-file'; folder: string | null }

interface PhoneHomeState {
  /** The folder on screen: null for Home, '' for Unfiled, else its path. */
  folder: string | null
  tab: HomeTab
  /** Search is open over Home. */
  searching: boolean
  sheet: PhoneSheet | null
  setTab: (tab: HomeTab) => void
  openFolder: (folder: string | null) => void
  setSearching: (searching: boolean) => void
  openSheet: (sheet: PhoneSheet) => void
  closeSheet: () => void
  /** Close search, or go up a folder. False on Home itself. */
  back: () => boolean
  reset: () => void
}

const HOME = { folder: null, tab: 'notebooks', searching: false, sheet: null } as const

/** Where the phone's Home is: which notebook, which list, and the sheet open over it. */
export const usePhoneHomeStore = create<PhoneHomeState>()((set, get) => ({
  ...HOME,
  setTab: (tab) => set({ tab }),
  openFolder: (folder) => set({ folder, searching: false }),
  setSearching: (searching) => set({ searching }),
  openSheet: (sheet) => set({ sheet }),
  closeSheet: () => set({ sheet: null }),
  back: () => {
    const { folder, searching } = get()
    if (searching) set({ searching: false })
    else if (folder === null) return false
    else set({ folder: folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : null })
    return true
  },
  reset: () => set(HOME),
}))
