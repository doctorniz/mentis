import { useEffect, useMemo } from 'react'
import { Pin, PinOff } from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { isOutsideNotebooks, pageFolders } from '@/lib/notes/notebooks'
import { isFolderGone } from '@/lib/notes/pinned-folders'
import { usePinnedNotebooksStore } from '@/stores/pinned-notebooks'
import { useVaultStore } from '@/stores/vault'
import type { FileEntry } from '@/types/files'

const NONE: string[] = []

/**
 * The pinned folders in pin order, those at the root only if they are in `root`,
 * its listing, where the caller has one (null until it is read). A pin whose
 * folder is gone from the disk is forgotten.
 */
export function usePinnedNotebooks(root?: FileEntry[] | null): string[] {
  const { vaultFs, vaultPath } = useVaultSession()
  const config = useVaultStore((s) => s.config)
  const pins = usePinnedNotebooksStore((s) => s.pins[vaultPath] ?? NONE)

  useEffect(() => {
    if (root === null) return
    for (const folder of pins) {
      if (root?.some((e) => e.path === folder)) continue
      isFolderGone(vaultFs, folder)
        .then((gone) => {
          const { isPinned, togglePinned } = usePinnedNotebooksStore.getState()
          if (gone && isPinned(vaultPath, folder)) togglePinned(vaultPath, folder)
        })
        // A folder that cannot be read may only be out of reach for now.
        .catch(() => {})
    }
  }, [vaultFs, vaultPath, pins, root])

  return useMemo(() => {
    const pages = pageFolders(config)
    return pins.filter(
      (folder) =>
        !isOutsideNotebooks(folder, pages) &&
        (!root || folder.includes('/') || root.some((e) => e.isDirectory && e.path === folder)),
    )
  }, [pins, root, config])
}

/** The button that pins `folder` or unpins it. Null for Unfiled and folders with a page. */
export function usePinToggle(folder: string) {
  const { vaultPath } = useVaultSession()
  const config = useVaultStore((s) => s.config)
  const pinned = usePinnedNotebooksStore((s) => s.pins[vaultPath]?.includes(folder) ?? false)
  if (!folder || isOutsideNotebooks(folder, pageFolders(config))) return null
  return {
    icon: pinned ? PinOff : Pin,
    label: pinned ? 'Unpin notebook' : 'Pin notebook',
    toggle: () => usePinnedNotebooksStore.getState().togglePinned(vaultPath, folder),
  }
}
