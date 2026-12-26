import { useEffect, useState, type ComponentType } from 'react'
import type { LucideIcon, LucideProps } from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import type { FileSystemAdapter } from '@/lib/fs'
import { useFileTreeStore } from '@/stores/file-tree'

/** Icons already read, so a list shown again has them at once. */
const known = new WeakMap<FileSystemAdapter, Map<string, LucideIcon | undefined>>()

/** A folder's own icon (`_config.md`); `icon` until it is read, and where it has none. */
export function FolderIcon({
  folder,
  icon: Default,
  ...props
}: { folder: string; icon: ComponentType<LucideProps> } & LucideProps) {
  const { vaultFs } = useVaultSession()
  const refreshToken = useFileTreeStore((s) => s.refreshToken)
  const [, redraw] = useState(0)
  let icons = known.get(vaultFs)
  if (!icons) known.set(vaultFs, (icons = new Map()))
  const read = icons

  useEffect(() => {
    let stale = false
    void import('@/lib/notes/notebook-config')
      .then(async ({ NOTEBOOK_ICONS, readNotebookIcon }) => {
        const name = await readNotebookIcon(vaultFs, folder)
        const icon = name ? NOTEBOOK_ICONS[name] : undefined
        if (stale || read.get(folder) === icon) return
        read.set(folder, icon)
        redraw((n) => n + 1)
      })
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [vaultFs, folder, refreshToken, read])

  const Icon = read.get(folder) ?? Default
  return <Icon {...props} aria-hidden />
}
