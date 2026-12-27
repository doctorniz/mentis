import { views } from '@/core/registries'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/browser/breakpoints'
import { useEditorStore } from '@/stores/editor'
import { usePhoneHomeStore } from '@/stores/phone-home'
import { useUiStore } from '@/stores/ui'

/**
 * Where back goes: the views visited and, on a phone, the files shown in the
 * editor. On a phone everything ends at Home. Used by the phone header's back
 * arrow and Android's back button.
 */

interface Visit {
  view: string
  /** The file shown, for the editor. */
  tabId: string | null
}

const MAX_VISITS = 30
/** A file replaced sooner than this was only passed through (a link that opens another file). */
const SEEN_MS = 1000

const visits: Visit[] = []
let steppingBack = false
let users = 0
let stopTracking: (() => void) | null = null

const isPhone = () => window.matchMedia(MOBILE_NAV_MEDIA_QUERY).matches
const viewId = (view: string): string => views.resolve(view)?.def.id ?? view

function push(visit: Visit) {
  visits.push(visit)
  if (visits.length > MAX_VISITS) visits.shift()
}

function track(): () => void {
  let shownAt = Date.now()
  const stopViews = useUiStore.subscribe((s, prev) => {
    const to = viewId(s.activeView)
    const from = viewId(prev.activeView)
    if (to === from) return
    shownAt = Date.now()
    if (to === 'tree') visits.length = 0
    else if (!steppingBack && from !== 'tree') {
      push({ view: from, tabId: from === 'vault' ? useEditorStore.getState().activeTabId : null })
    }
  })
  const stopTabs = useEditorStore.subscribe((s, prev) => {
    if (s.activeTabId === prev.activeTabId) return
    const seen = Date.now() - shownAt >= SEEN_MS
    shownAt = Date.now()
    if (steppingBack || !seen || !isPhone()) return
    if (viewId(useUiStore.getState().activeView) !== 'vault') return
    const left = prev.activeTabId
    if (left && s.tabs.some((t) => t.id === left)) push({ view: 'vault', tabId: left })
  })
  return () => {
    stopViews()
    stopTabs()
    visits.length = 0
  }
}

/** Start remembering visits. Several callers share one record; it ends with the last. */
export function trackViewHistory(): () => void {
  if (users++ === 0) stopTracking = track()
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    if (--users === 0) {
      stopTracking?.()
      stopTracking = null
    }
  }
}

/**
 * Pages' own steps back, taken before leaving them: last in, first out. One
 * back runs only the newest, which stays until its owner ends it.
 */
const withinPage: { fn: () => void }[] = []

/**
 * While a page shows something it opened (a list), back runs `fn` instead.
 * Returns what ends that: it removes this entry only, in any order, and may be
 * called again.
 */
export function onStepBack(fn: () => void): () => void {
  const entry = { fn }
  withinPage.push(entry)
  return () => {
    const i = withinPage.indexOf(entry)
    if (i !== -1) withinPage.splice(i, 1)
  }
}

/** Go back one step. False if there is nowhere to go back to. */
export function stepBack(): boolean {
  const own = withinPage.at(-1)
  if (own) {
    own.fn()
    return true
  }
  const ui = useUiStore.getState()
  const phone = isPhone()
  if (phone && viewId(ui.activeView) === 'tree') return usePhoneHomeStore.getState().back()

  steppingBack = true
  try {
    for (let visit = visits.pop(); visit; visit = visits.pop()) {
      const { tabs, activeTabId, setActiveTab } = useEditorStore.getState()
      if (phone && visit.view === 'vault') {
        // A file closed since is no longer somewhere to go back to.
        if (!tabs.some((t) => t.id === visit!.tabId)) continue
        const showing = viewId(ui.activeView) === 'vault' && activeTabId === visit.tabId
        if (showing) continue
        setActiveTab(visit.tabId!)
      }
      ui.setActiveView(visit.view as never)
      return true
    }
    if (!phone) return false
    ui.setActiveView('tree')
    return true
  } finally {
    steppingBack = false
  }
}
