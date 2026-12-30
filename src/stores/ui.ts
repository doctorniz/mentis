import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import type { VaultLayoutMode } from '@/types/vault'
import { HOME_VIEW, type ViewId } from '@/core/registries/views'
import { useVaultStore } from '@/stores/vault'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/browser/breakpoints'

export type ThemeChoice = 'light' | 'dark' | 'system'

/** When the editor lists its open files as tabs: `auto` with two or more, `always` with any. */
export type TabView = 'auto' | 'always' | 'never'

interface UiState {
  /** A view id or legacy alias from the view registry. */
  activeView: ViewId
  vaultMode: VaultLayoutMode
  isSidebarOpen: boolean
  sidebarWidth: number
  theme: ThemeChoice
  tabView: TabView
  activeModal: string | null
  /**
   * Vault search was asked for (Ctrl+F, the Search tab). Kept until a search
   * panel takes it, so a request made while switching to it is not lost.
   */
  vaultSearchRequested: boolean
  /** What the sidebar's search bar holds; results replace the tree while it is not empty. */
  vaultSearchQuery: string
  /** Capture was asked for from outside (a shortcut, the widget): focus the shown capture bar. */
  captureFocusRequested: boolean
  /** A new event was asked for from outside (the sidebar's New menu): the calendar opens its dialog. */
  newEventRequested: boolean
  /** A voice thought was asked for from outside (New, the capture bar): Thoughts starts recording. */
  recordRequested: boolean

  setActiveView: (view: ViewId) => void
  setVaultSearchQuery: (query: string) => void
  /** Show Thoughts, recording. */
  requestRecord: () => void
  /** Thoughts on screen: take a pending record request. */
  takeRecordRequest: () => boolean
  /** Show the calendar with a new event started. */
  requestNewEvent: () => void
  /** The calendar on screen: take a pending new-event request. */
  takeNewEventRequest: () => boolean
  /** Open search: in the sidebar, or on a phone in Notes. */
  requestVaultSearch: () => void
  /** The search panel on screen: take a pending search request. */
  takeVaultSearchRequest: () => boolean
  /** Show `view` with its capture bar focused. */
  requestCaptureFocus: (view: ViewId) => void
  /** A capture bar on screen: take a pending focus request. */
  takeCaptureFocusRequest: () => boolean
  setVaultMode: (mode: VaultLayoutMode) => void
  /** Restore `vaultMode` from `localStorage` for the active vault path (call when vault opens or path changes). */
  hydrateVaultLayoutForActiveVault: () => void
  toggleSidebar: () => void
  setSidebarOpen: (open: boolean) => void
  setSidebarWidth: (width: number) => void
  setTheme: (theme: ThemeChoice) => void
  setTabView: (tabView: TabView) => void
  openModal: (id: string) => void
  closeModal: () => void
}

function readStoredTheme(): ThemeChoice {
  if (typeof window === 'undefined') return 'system'
  try {
    const v = localStorage.getItem('ink-theme')
    if (v === 'light' || v === 'dark') return v
  } catch {
    /* noop */
  }
  return 'system'
}

function readStoredTabView(): TabView {
  if (typeof window === 'undefined') return 'auto'
  try {
    const v = localStorage.getItem('ink-tab-view')
    if (v === 'always' || v === 'never') return v
  } catch {
    /* noop */
  }
  return 'auto'
}

function applyThemeClass(theme: ThemeChoice) {
  if (typeof document === 'undefined') return
  const isDark =
    theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme:dark)').matches)
  document.documentElement.classList.toggle('dark', isDark)
}

function readStoredVaultMode(): VaultLayoutMode {
  if (typeof window === 'undefined') return 'tree'
  try {
    const v = localStorage.getItem('ink-vault-mode')
    if (v === 'browse' || v === 'tree') return v
    if (v === 'sync') return 'tree'
  } catch {
    /* noop */
  }
  return 'tree'
}

export const useUiStore = create<UiState>()(
  immer((set, get) => ({
    activeView: HOME_VIEW,
    vaultMode: readStoredVaultMode(),
    isSidebarOpen: true,
    sidebarWidth: 260,
    theme: readStoredTheme(),
    tabView: readStoredTabView(),
    activeModal: null,
    vaultSearchRequested: false,
    vaultSearchQuery: '',
    captureFocusRequested: false,
    recordRequested: false,
    newEventRequested: false,

    setVaultSearchQuery: (query) =>
      set((state) => {
        state.vaultSearchQuery = query
      }),

    requestNewEvent: () =>
      set((state) => {
        state.newEventRequested = true
        state.activeView = 'calendar'
      }),

    takeNewEventRequest: () => {
      if (!get().newEventRequested) return false
      set((state) => {
        state.newEventRequested = false
      })
      return true
    },

    requestRecord: () =>
      set((state) => {
        state.recordRequested = true
        state.activeView = 'board'
      }),

    takeRecordRequest: () => {
      if (!get().recordRequested) return false
      set((state) => {
        state.recordRequested = false
      })
      return true
    },

    requestCaptureFocus: (view) =>
      set((state) => {
        state.captureFocusRequested = true
        state.activeView = view
      }),

    takeCaptureFocusRequest: () => {
      if (!get().captureFocusRequested) return false
      set((state) => {
        state.captureFocusRequested = false
      })
      return true
    },

    requestVaultSearch: () =>
      set((state) => {
        state.vaultSearchRequested = true
        // On a phone search opens on Home; wide, it is in the sidebar beside any view.
        if (window.matchMedia(MOBILE_NAV_MEDIA_QUERY).matches) state.activeView = 'tree'
        else state.isSidebarOpen = true
      }),

    takeVaultSearchRequest: () => {
      if (!get().vaultSearchRequested) return false
      set((state) => {
        state.vaultSearchRequested = false
      })
      return true
    },

    setActiveView: (view) =>
      set((state) => {
        state.activeView = view
      }),

    setVaultMode: (mode) =>
      set((state) => {
        state.vaultMode = mode
        try {
          localStorage.setItem('ink-vault-mode', mode)
          const path = useVaultStore.getState().activeVaultPath
          if (path) localStorage.setItem(`ink-vault-layout:${path}`, mode)
        } catch {
          /* noop */
        }
      }),

    hydrateVaultLayoutForActiveVault: () =>
      set((state) => {
        const path = useVaultStore.getState().activeVaultPath
        if (!path) return
        try {
          const v = localStorage.getItem(`ink-vault-layout:${path}`)
          if (v === 'browse' || v === 'tree') state.vaultMode = v
          else if (v === 'sync') state.vaultMode = 'tree'
        } catch {
          /* noop */
        }
      }),

    toggleSidebar: () =>
      set((state) => {
        state.isSidebarOpen = !state.isSidebarOpen
      }),

    setSidebarOpen: (open) =>
      set((state) => {
        state.isSidebarOpen = open
      }),

    setSidebarWidth: (width) =>
      set((state) => {
        state.sidebarWidth = Math.max(200, Math.min(400, width))
      }),

    setTheme: (theme) =>
      set((state) => {
        state.theme = theme
        try {
          localStorage.setItem('ink-theme', theme)
        } catch {
          /* noop */
        }
        applyThemeClass(theme)
      }),

    setTabView: (tabView) =>
      set((state) => {
        state.tabView = tabView
        try {
          localStorage.setItem('ink-tab-view', tabView)
        } catch {
          /* noop */
        }
      }),

    openModal: (id) =>
      set((state) => {
        state.activeModal = id
      }),

    closeModal: () =>
      set((state) => {
        state.activeModal = null
      }),
  })),
)

if (typeof window !== 'undefined') {
  applyThemeClass(useUiStore.getState().theme)

  const mq = matchMedia('(prefers-color-scheme:dark)')
  mq.addEventListener('change', () => {
    if (useUiStore.getState().theme === 'system') {
      applyThemeClass('system')
    }
  })
}
