import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { MainSidebar } from '@/components/shell/main-sidebar'
import { markShellReady } from '@/lib/startup-mark'
import { ViewRouter } from '@/components/shell/view-router'
import { VaultSearchBootstrap } from '@/components/search/vault-search-bootstrap'
import { useUiStore } from '@/stores/ui'
import { toast } from '@/stores/toast'
import type { DesktopSettings } from '@/modules/desktop/shell'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { isDesktopApp } from '@/lib/fs/platform'
import type { FileSystemAdapter } from '@/lib/fs/types'
import { useEditorStore } from '@/stores/editor'
import { useFileTreeStore } from '@/stores/file-tree'
import { FIRST_NOTE, takeFirstNotePending, TUTORIALS_DIR } from '@/lib/vault'
import { usePdfStore } from '@/stores/pdf'
import { useCanvasStore } from '@/stores/canvas'
import { HOME_VIEW, views } from '@/core/registries'
import { currentCommandContexts, type CommandScopes } from '@/core/registries/commands'
import type { SettingsTabId } from '@/core/registries/settings'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/browser/breakpoints'
import { useMediaQuery } from '@/lib/browser/use-media-query'

// The shortcuts list is loaded the first time it is asked for (Ctrl+Shift+?).
const KeyboardShortcutsDialog = lazy(() =>
  import('@/components/shell/keyboard-shortcuts-dialog').then((m) => ({
    default: m.KeyboardShortcutsDialog,
  })),
)

// Settings are loaded the first time they are opened, and stay mounted after.
const SettingsDialog = lazy(() =>
  import('@/components/shell/settings-dialog').then((m) => ({ default: m.SettingsDialog })),
)
let desktopChecked = false

/**
 * Once per launch: the desktop settings decide whether to ask about launch
 * at login (first launch), or to say that another app holds the hotkey.
 */
async function checkDesktopOnce(): Promise<DesktopSettings | null> {
  if (desktopChecked) return null
  desktopChecked = true
  try {
    const { getDesktopSettings } = await import('@/modules/desktop/shell')
    const settings = await getDesktopSettings()
    if (settings.loginPromptAnswered && !settings.hotkey.registered) {
      toast.warning(
        `${settings.hotkey.label} is already used by another app, so the capture hotkey is off. ` +
          'Choose another in Settings › Behaviour, or use New capture in the tray menu.',
        12_000,
      )
    }
    return settings.loginPromptAnswered ? null : settings
  } catch {
    return null
  }
}

const LoginPrompt = lazy(() => import('@/components/shell/login-prompt'))

/** Reload the store a capture from the overlay window wrote into, so open views show it. */
async function refreshAfterCapture(vaultFs: FileSystemAdapter, destination?: string) {
  switch (destination) {
    case 'thought':
      await (await import('@/stores/board')).useBoardStore.getState().loadBoard(vaultFs)
      break
    case 'task': {
      // The overlay added a line to the inbox note: index it here, and Tasks shows it.
      const [{ taskInbox }, { reindexFilePath }] = await Promise.all([
        import('@/stores/tasks'),
        import('@/lib/search/build-vault-index'),
      ])
      await reindexFilePath(vaultFs, taskInbox())
      break
    }
    case 'calendar':
      await (await import('@/stores/calendar')).useCalendarStore.getState().loadEvents(vaultFs)
      break
    case 'bookmark':
      await (await import('@/stores/bookmarks')).useBookmarksStore.getState().loadBookmarks(vaultFs)
      break
    case 'list':
      await (await import('@/stores/lists')).useListsStore.getState().loadLists(vaultFs)
      break
  }
  window.dispatchEvent(new CustomEvent('ink:vault-changed'))
}

// The phone app's way in from other apps (shares, shortcuts, a reminder's item).
const ShareHost = lazy(() => import('@/modules/capture/share-host'))

// A phone's header and sheets: loaded only on a narrow screen.
const PhoneHeader = lazy(() =>
  import('@/components/shell/phone/phone-shell').then((m) => ({ default: m.PhoneHeader })),
)
const PhoneSheets = lazy(() =>
  import('@/components/shell/phone/phone-shell').then((m) => ({ default: m.PhoneSheets })),
)
const CaptureFab = lazy(() =>
  import('@/components/shell/capture-fab').then((m) => ({ default: m.CaptureFab })),
)

// Reminders start once the shell is up, so their code is not part of startup.
const ReminderHost = lazy(() => import('@/components/reminders/reminder-host'))

const CommandPalette = lazy(() =>
  import('@/components/shell/command-palette').then((m) => ({ default: m.CommandPalette })),
)

export function AppShell({ onCloseVault }: { onCloseVault: () => void }) {
  const { vaultFs } = useVaultSession()
  const setActiveView = useUiStore((s) => s.setActiveView)
  const toggleSidebar = useUiStore((s) => s.toggleSidebar)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabId>()
  const [settingsMounted, setSettingsMounted] = useState(false)
  if (settingsOpen && !settingsMounted) setSettingsMounted(true)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteContexts, setPaletteContexts] = useState<Partial<CommandScopes>>({})
  const [paletteMounted, setPaletteMounted] = useState(false)
  const [paletteQuery, setPaletteQuery] = useState('')
  /** The first-launch question about launch at login, when it is still unanswered. */
  const [loginPrompt, setLoginPrompt] = useState<DesktopSettings | null>(null)
  if (paletteOpen && !paletteMounted) setPaletteMounted(true)

  const paletteShell = useMemo(
    () => ({
      openSettings: (tab?: SettingsTabId) => {
        setSettingsInitialTab(tab)
        setSettingsOpen(true)
      },
      openShortcuts: () => setShortcutsOpen(true),
      closeVault: onCloseVault,
    }),
    [onCloseVault],
  )

  const [remindersReady, setRemindersReady] = useState(false)

  // A vault just created with the Tutorials opens on the first, when it opens on the editor.
  // On a phone it opens on Home, where the notebook is listed: queued, the note would open
  // over the first file tapped or made.
  useEffect(() => {
    if (!takeFirstNotePending()) return
    if (useUiStore.getState().activeView === HOME_VIEW) {
      useEditorStore.getState().setPendingVaultOpenPath(FIRST_NOTE)
      useFileTreeStore.getState().setExpanded(TUTORIALS_DIR, true)
    }
  }, [])

  // Touch screens: swipe-down to close, and the Android back button.
  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches && !__MENTIS_MOBILE__) return
    let stop: (() => void) | null = null
    let cancelled = false
    void import('@/lib/browser/touch-shell').then(({ startTouchShell }) => {
      if (!cancelled) stop = startTouchShell()
    })
    return () => {
      cancelled = true
      stop?.()
    }
  }, [])

  useEffect(() => {
    void markShellReady()
    const start = () => setRemindersReady(true)
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(start, { timeout: 3000 })
      return () => cancelIdleCallback(id)
    }
    const id = setTimeout(start, 1000)
    return () => clearTimeout(id)
  }, [])

  // `>` typed first in a capture bar opens the palette with what follows it.
  useEffect(() => {
    function onOpenPalette(e: Event) {
      setPaletteQuery((e as CustomEvent<{ query?: string }>).detail?.query ?? '')
      setPaletteContexts({})
      setPaletteOpen(true)
    }
    window.addEventListener('ink:open-command-palette', onOpenPalette)
    return () => window.removeEventListener('ink:open-command-palette', onOpenPalette)
  }, [])

  // Desktop: the capture overlay is another window. Refresh what it saved
  // into, and open the palette when its bar hands over a `>` command.
  useEffect(() => {
    if (!isDesktopApp()) return
    let stop = false
    const unlisten: Array<() => void> = []
    void import('@tauri-apps/api/event').then(async ({ listen }) => {
      const offSaved = await listen<{ destination?: string }>('capture-saved', (e) => {
        void refreshAfterCapture(vaultFs, e.payload.destination)
      })
      const offPalette = await listen<string>('open-command-palette', (e) => {
        window.dispatchEvent(
          new CustomEvent('ink:open-command-palette', { detail: { query: e.payload ?? '' } }),
        )
      })
      if (stop) {
        offSaved()
        offPalette()
      } else unlisten.push(offSaved, offPalette)
    })
    void checkDesktopOnce().then((s) => s && setLoginPrompt(s))
    return () => {
      stop = true
      unlisten.forEach((off) => off())
    }
  }, [vaultFs])

  useEffect(() => {
    function onOpenAiSettings() {
      setSettingsInitialTab('models')
      setSettingsOpen(true)
    }
    window.addEventListener('ink:open-settings-ai', onOpenAiSettings)
    return () => window.removeEventListener('ink:open-settings-ai', onOpenAiSettings)
  }, [])

  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      const hasDirtyTabs = useEditorStore.getState().tabs.some((t) => t.isDirty)
      const hasDirtyPdf = usePdfStore.getState().hasUnsavedChanges
      const hasDirtyCanvas = useCanvasStore.getState().hasUnsavedChanges
      if (hasDirtyTabs || hasDirtyPdf || hasDirtyCanvas) {
        e.preventDefault()
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // An editor surface already claimed this key (e.g. in-note find on
      // Ctrl+F) — don't hijack it for a global action too.
      if (e.defaultPrevented) return

      const mod = e.metaKey || e.ctrlKey

      if (mod && e.shiftKey && e.key === '?') {
        e.preventDefault()
        setShortcutsOpen((o) => !o)
        return
      }

      if (!mod) return

      if (e.key === 'k' || e.key === 'K') {
        e.preventDefault()
        // Capture what the palette can act on (a focused editor) before it takes focus.
        setPaletteContexts(currentCommandContexts())
        setPaletteQuery('')
        setPaletteOpen((o) => !o)
        return
      }
      if (e.key === '\\') {
        e.preventDefault()
        toggleSidebar()
        return
      }
      if (e.key === ',') {
        e.preventDefault()
        setSettingsInitialTab(undefined)
        setSettingsOpen((o) => !o)
        return
      }
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('ink:open-new-popover'))
        return
      }
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        // Open the search panel (the sidebar's, or Home's on a phone)
        useUiStore.getState().requestVaultSearch()
        return
      }

      const view = views.byShortcut(e.key)
      if (view) {
        e.preventDefault()
        setActiveView(view.id)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setActiveView, toggleSidebar])

  const isPhone = useMediaQuery(MOBILE_NAV_MEDIA_QUERY)

  return (
    <div className="bg-bg safe-top safe-x md:safe-bottom flex h-screen h-svh w-full overflow-hidden">
      <MainSidebar
        onCloseVault={onCloseVault}
        onOpenSettings={() => {
          setSettingsInitialTab(undefined)
          setSettingsOpen(true)
        }}
      />
      <main className="bg-bg md:bg-bg-secondary flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {isPhone && (
          <Suspense fallback={null}>
            <PhoneHeader />
          </Suspense>
        )}
        <VaultSearchBootstrap />
        <ViewRouter />
        {isPhone ? (
          <Suspense fallback={null}>
            <PhoneSheets
              onCloseVault={onCloseVault}
              onOpenSettings={() => {
                setSettingsInitialTab(undefined)
                setSettingsOpen(true)
              }}
            />
          </Suspense>
        ) : (
          <Suspense fallback={null}>
            <CaptureFab />
          </Suspense>
        )}
      </main>
      {shortcutsOpen && (
        <Suspense fallback={null}>
          <KeyboardShortcutsDialog open onOpenChange={setShortcutsOpen} />
        </Suspense>
      )}
      {remindersReady && (
        <Suspense fallback={null}>
          <ReminderHost />
        </Suspense>
      )}
      {__MENTIS_MOBILE__ && (
        <Suspense fallback={null}>
          <ShareHost />
        </Suspense>
      )}
      {loginPrompt && (
        <Suspense fallback={null}>
          <LoginPrompt settings={loginPrompt} onDone={() => setLoginPrompt(null)} />
        </Suspense>
      )}
      {paletteMounted && (
        <Suspense fallback={null}>
          <CommandPalette
            open={paletteOpen}
            onOpenChange={setPaletteOpen}
            contexts={paletteContexts}
            initialQuery={paletteQuery}
            shell={paletteShell}
          />
        </Suspense>
      )}
      {settingsMounted && (
        <Suspense fallback={null}>
          <SettingsDialog
            open={settingsOpen}
            onOpenChange={(o) => {
              setSettingsOpen(o)
              if (!o) setSettingsInitialTab(undefined)
            }}
            initialTab={settingsInitialTab}
          />
        </Suspense>
      )}
    </div>
  )
}
