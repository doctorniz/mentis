import { useEffect, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import type { FileSystemAdapter } from '@/lib/fs'
import { titleFromVaultPath } from '@/lib/notes/editor-tab-from-path'
import { Button } from '@/components/ui/button'

export function RenameNoteDialog({
  open,
  onOpenChange,
  vaultFs,
  currentPath,
  onRenamed,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  vaultFs: FileSystemAdapter
  currentPath: string
  onRenamed?: () => void
}) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(titleFromVaultPath(currentPath))
    setError(null)
  }, [open, currentPath])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const trimmed = name.trim()
    if (!trimmed) {
      setError('Enter a name.')
      return
    }
    if (/[/\\]/.test(trimmed)) {
      setError('Name cannot contain slashes.')
      return
    }

    setBusy(true)
    try {
      // Loaded when needed: this dialog is part of what startup loads.
      const { renameVaultFile } = await import('@/lib/notes/file-actions')
      const newPath = await renameVaultFile(vaultFs, currentPath, trimmed)
      if (newPath !== currentPath) onRenamed?.()
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rename failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[199] bg-black/40" />
        <Dialog.Content className="border-border-strong bg-bg fixed top-1/2 left-1/2 z-[200] w-[min(100%,360px)] -translate-x-1/2 -translate-y-1/2 rounded-xl border p-4 shadow-lg">
          <Dialog.Title className="text-fg text-sm font-semibold">Rename note</Dialog.Title>
          <Dialog.Description className="text-fg-secondary mt-1 text-xs">
            Changes the file name in your vault (keeps <code className="text-fg">.md</code>).
          </Dialog.Description>
          <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
            <input
              type="text"
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              aria-label="New note name"
              className="border-border-strong focus:border-accent focus:ring-accent/20 bg-bg text-fg w-full rounded-lg border px-3 py-2 text-sm focus:ring-2 focus:outline-none"
              autoFocus
              disabled={busy}
            />
            {error && (
              <p className="text-danger text-xs" role="alert">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? 'Renaming…' : 'Rename'}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
