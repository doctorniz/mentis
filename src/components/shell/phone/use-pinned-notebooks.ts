import { useEffect, useMemo } from 'react'
import { Pin, PinOff } from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { isOutsideNotebooks, isSection, pageFolders } from '@/lib/notes/notebooks'
import { isFolderGone } from '@/lib/notes/pinned-folders'
import { usePinnedNotebooksStore } from '@/stores/pinned-notebooks'
import { useVaultStore } from '@/stores/vault'
import type { FileEntry } from '@/types/files'

const NONE: string[] = []

/**
 * The pinned notebooks in pin order, only those in `root`, the vault root's
 * listing, where the caller has one (null until it is read). A pin whose folder
 * is gone from the disk, or is a section (a notebook moved into another, or
 * pinned when sections could be), is forgotten.
 */
export function usePinnedNotebooks(root?: FileEntry[] | null): string[] {
  const { vaultFs, vaultPath } = useVaultSession()
  const config = useVaultStore((s) => s.config)
  const pins = usePinnedNotebooksStore((s) => s.pins[vaultPath] ?? NONE)

  useEffect(() => {
    if (root === null) return
    const forget = (folder: string) => {
      const { isPinned, togglePinned } = usePinnedNotebooksStore.getState()
      if (isPinned(vaultPath, folder)) togglePinned(vaultPath, folder)
    }
    for (const folder of pins) {
      if (isSection(folder)) {
        forget(folder)
        continue
      }
      if (root?.some((e) => e.path === folder)) continue
      isFolderGone(vaultFs, folder)
        .then((gone) => {
          if (gone) forget(folder)
        })
        // A folder that cannot be read may only be out of reach for now.
        .catch(() => {})
    }
  }, [vaultFs, vaultPath, pins, root])

  return useMemo(() => {
    const pages = pageFolders(config)
    return pins.filter(
      (folder) =>
        !isSection(folder) &&
        !isOutsideNotebooks(folder, pages) &&
        (!root || root.some((e) => e.isDirectory && e.path === folder)),
    )
  }, [pins, root, config])
}

/** The button that pins `folder` or unpins it. Null for Unfiled, sections and folders with a page. */
export function usePinToggle(folder: string) {
  const { vaultPath } = useVaultSession()
  const config = useVaultStore((s) => s.config)
  const pinned = usePinnedNotebooksStore((s) => s.pins[vaultPath]?.includes(folder) ?? false)
  if (!folder || isSection(folder) || isOutsideNotebooks(folder, pageFolders(config))) return null
  return {
    icon: pinned ? PinOff : Pin,
    label: pinned ? 'Unpin notebook' : 'Pin notebook',
    toggle: () => usePinnedNotebooksStore.getState().togglePinned(vaultPath, folder),
  }
}
