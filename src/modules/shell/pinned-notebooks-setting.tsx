import { NotebookText, X } from 'lucide-react'
import { FolderIcon } from '@/components/notes/folder-icon'
import { usePinnedNotebooks } from '@/components/shell/phone/use-pinned-notebooks'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { usePinnedNotebooksStore } from '@/stores/pinned-notebooks'

/** The notebooks pinned to Home, in the order they were pinned. */
export function PinnedNotebooksSetting() {
  const { vaultPath } = useVaultSession()
  const pinned = usePinnedNotebooks()
  const togglePinned = usePinnedNotebooksStore((s) => s.togglePinned)

  if (!pinned.length) return <p className="text-fg-muted text-sm">No pinned notebooks</p>
  return (
    <ul
      aria-label="Pinned notebooks"
      className="border-border divide-border divide-y rounded-lg border"
    >
      {pinned.map((folder) => (
        <li key={folder} className="flex min-h-11 items-center gap-3 pl-3 text-sm">
          <FolderIcon
            folder={folder}
            icon={NotebookText}
            className="text-fg-muted size-4 shrink-0"
          />
          <span className="min-w-0 flex-1 truncate">{folder}</span>
          <button
            type="button"
            aria-label={`Unpin ${folder}`}
            onClick={() => togglePinned(vaultPath, folder)}
            className="hover:bg-bg-hover text-fg-muted flex size-11 shrink-0 items-center justify-center rounded-lg"
          >
            <X className="size-4" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  )
}
