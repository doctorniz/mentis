import { useEffect, useState } from 'react'
import { Folder, Inbox } from 'lucide-react'
import { listVaultFolders, resetFolderList } from '@/components/settings/folder-list'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { moveVaultFile, parentFolder } from '@/lib/notes/file-actions'
import { notebookFolders } from '@/lib/notes/attachment-folders'
import { isOutsideNotebooks, pageFolders, UNFILED } from '@/lib/notes/notebooks'
import { toast } from '@/stores/toast'
import { useVaultStore } from '@/stores/vault'
import { Sheet, SheetRow } from './sheet'

/** Pick the notebook or section a file moves to. */
export function MoveSheet({ path, onClose }: { path: string; onClose: () => void }) {
  const { vaultFs } = useVaultSession()
  const [folders, setFolders] = useState<string[]>([])
  const from = parentFolder(path)

  useEffect(() => {
    let stale = false
    resetFolderList()
    void listVaultFolders(vaultFs)
      .then((all) => {
        const pages = pageFolders(useVaultStore.getState().config)
        const folders = all
          .map((f) => f.slice(1))
          .filter((f) => f && !/\/[_.]/.test(f) && !isOutsideNotebooks(f, pages))
        return notebookFolders(vaultFs, folders)
      })
      .then((found) => {
        if (!stale) setFolders(found)
      })
    return () => {
      stale = true
    }
  }, [vaultFs])

  async function move(dir: string) {
    onClose()
    try {
      await moveVaultFile(vaultFs, path, dir)
      toast.success(`Moved to ${dir || UNFILED}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not move this')
    }
  }

  return (
    <Sheet title="Move to" showTitle onClose={onClose}>
      <div className="min-h-0 overflow-y-auto">
        {from !== '' && <SheetRow icon={Inbox} label={UNFILED} onClick={() => void move('')} />}
        {folders
          .filter((f) => f !== from)
          .map((f) => (
            <SheetRow
              key={f}
              icon={Folder}
              folder={f}
              label={f.split('/').join(' / ')}
              onClick={() => void move(f)}
            />
          ))}
      </div>
    </Sheet>
  )
}
