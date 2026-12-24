import { useEffect } from 'react'
import type { LucideIcon } from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import type { ManifestEntry } from '@/core/index/protocol'
import { useRegistryConfig, views } from '@/core/registries'
import type { ViewId } from '@/core/registries/views'
import { expandEvents } from '@/lib/calendar/recurrence'
import { isDueToday, isOverdue } from '@/lib/tasks/index'
import { formatLocalDate } from '@/lib/tasks/recurrence'
import { useCalendarStore } from '@/stores/calendar'
import { useJournalStore } from '@/stores/journal'
import { TILE_KEYS, type TileKey } from '@/stores/pinned-tiles'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import { THOUGHTS_DIR } from '@/types/vault'

export interface TileOption {
  key: TileKey
  label: string
  icon: LucideIcon
  run: () => void
}

const TILE_VIEW: Record<TileKey, ViewId> = {
  calendar: 'calendar',
  tasks: 'tasks',
  thoughts: 'board',
  journal: 'journal',
  bookmarks: 'bookmarks',
  chat: 'vault-chat',
}

/** The pages that can be pinned to Home, in the order Settings lists them. Chat only while on. */
export function tileOptions(): TileOption[] {
  return TILE_KEYS.flatMap((key) => {
    const def = views.get(TILE_VIEW[key])
    if (!def) return []
    return {
      key,
      label: def.label,
      icon: def.icon as LucideIcon,
      run: () =>
        key === 'journal'
          ? useJournalStore.getState().openDay()
          : useUiStore.getState().setActiveView(TILE_VIEW[key]),
    }
  })
}

/** The line under each pinned tile's name, left out where there is nothing to say. */
export function useTileCounts(
  tiles: readonly TileKey[],
  indexed: readonly ManifestEntry[],
): Partial<Record<TileKey, string>> {
  const { vaultFs } = useVaultSession()
  const config = useRegistryConfig()
  const events = useCalendarStore((s) => s.events)
  const tasks = useTasksStore((s) => s.items)
  const wantsEvents = tiles.includes('calendar')
  const wantsTasks = tiles.includes('tasks')

  // Read once Home is on screen, so the counts never hold up opening the vault.
  useEffect(() => {
    const load = () => {
      const calendar = useCalendarStore.getState()
      if (wantsEvents && !calendar.events.length && !calendar.loading) {
        void calendar.loadEvents(vaultFs).catch(() => {})
      }
      const { loaded, loading, loadTasks } = useTasksStore.getState()
      if (wantsTasks && !loaded && !loading) void loadTasks(vaultFs).catch(() => {})
    }
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(load, { timeout: 2000 })
      return () => cancelIdleCallback(id)
    }
    const id = setTimeout(load, 500)
    return () => clearTimeout(id)
  }, [vaultFs, wantsEvents, wantsTasks])

  const today = formatLocalDate(new Date())
  const counts: Partial<Record<TileKey, string>> = {}
  if (wantsEvents) {
    const n = expandEvents(events, today, today).length
    if (n) counts.calendar = `${n} today`
  }
  if (wantsTasks) {
    const n = tasks.filter((t) => !t.done && (isOverdue(t) || isDueToday(t))).length
    if (n) counts.tasks = `${n} due`
  }
  if (tiles.includes('thoughts')) {
    const dir = `${config?.thoughtsFolder?.replace(/^\/+|\/+$/g, '') || THOUGHTS_DIR}/`
    const n = indexed.filter((f) => f.path.startsWith(dir) && f.path.endsWith('.md')).length
    if (n) counts.thoughts = String(n)
  }
  return counts
}
