import type { FileSystemAdapter } from '@/lib/fs'
import { changeConfig } from '@/lib/vault/change-config'
import { useFileTreeStore } from '@/stores/file-tree'
import { usePinnedNotebooksStore } from '@/stores/pinned-notebooks'
import { useVaultStore } from '@/stores/vault'

const trim = (p: string) => p.replace(/^\/+|\/+$/g, '')

/**
 * Stars after `from` moved to `to` (`null`: deleted). A folder carries the
 * stars of everything under it. Returns `paths` itself when nothing changed.
 */
export function remapStarred(paths: string[], from: string, to: string | null): string[] {
  const src = trim(from)
  const dst = to === null ? null : trim(to)
  let changed = false
  const out: string[] = []
  for (const p of paths) {
    const path = trim(p)
    const inside = path === src || path.startsWith(`${src}/`)
    if (!inside) {
      out.push(p)
      continue
    }
    changed = true
    if (dst !== null) out.push(dst + path.slice(src.length))
  }
  return changed ? [...new Set(out)] : paths
}

/** Where stars were kept before they moved into the vault (per browser). */
const legacyKey = (vaultPath: string) => `mentis:starred:${vaultPath}`

function takeLegacyStars(vaultPath: string): string[] {
  try {
    const raw = localStorage.getItem(legacyKey(vaultPath))
    if (raw === null) return []
    localStorage.removeItem(legacyKey(vaultPath))
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/**
 * Loads the vault's stars from `config.json` into the file tree and writes
 * every later change back. Returns a function that stops it.
 */
export function startStarredSync(vaultFs: FileSystemAdapter, vaultPath: string): () => void {
  const saved = useVaultStore.getState().config?.starred ?? []
  const legacy = takeLegacyStars(vaultPath)
  const initial = legacy.length > 0 ? [...new Set([...saved, ...legacy])] : saved
  useFileTreeStore.setState({ starredPaths: initial })

  const persist = (starred: string[]) => void changeConfig(vaultFs, { starred }).catch(() => {})
  if (initial !== saved) persist(initial)

  const stop = useFileTreeStore.subscribe((state, prev) => {
    if (state.starredPaths === prev.starredPaths) return
    // Just read from it: another device's, brought by sync.
    const inConfig = useVaultStore.getState().config?.starred ?? []
    if (JSON.stringify(state.starredPaths) !== JSON.stringify(inConfig)) persist(state.starredPaths)
  })
  return () => {
    stop()
    useFileTreeStore.setState({ starredPaths: [] })
  }
}

/** Keep stars and pinned notebooks attached to what moves, and drop those of what is deleted. */
export function moveStars(from: string, to: string | null): void {
  const current = useFileTreeStore.getState().starredPaths
  const next = remapStarred(current, from, to)
  if (next !== current) useFileTreeStore.setState({ starredPaths: next })

  const vault = useVaultStore.getState().activeVaultPath ?? ''
  const { pins, setPinned } = usePinnedNotebooksStore.getState()
  const pinned = pins[vault]
  if (!pinned) return
  const moved = remapStarred(pinned, from, to)
  if (moved !== pinned) setPinned(vault, moved)
}
