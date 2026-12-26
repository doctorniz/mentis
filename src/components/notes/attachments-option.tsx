import { useEffect, useState } from 'react'
import type { FileSystemAdapter } from '@/lib/fs'
import { deletableAttachments } from '@/lib/notes/file-actions'

/**
 * The choice, in a delete dialog, to take the notes' attachments along; it
 * shows only when there are some. Loaded with `lazy`, by the dialog that opens.
 */
export default function AttachmentsOption({
  fs,
  paths,
  onChange,
}: {
  fs: FileSystemAdapter
  /** What is about to be deleted. */
  paths: readonly string[]
  /**
   * The files to delete too. Null while still looking, when a delete would
   * leave them behind unasked, and once the dialog has closed.
   */
  onChange: (files: string[] | null) => void
}) {
  const [files, setFiles] = useState<string[]>([])
  const [wanted, setWanted] = useState(true)
  const key = paths.join('\n')

  useEffect(() => {
    let stale = false
    deletableAttachments(fs, key.split('\n'))
      .catch((err: unknown) => {
        // When there is no telling what else uses them, they are not offered.
        console.error('Could not look for attachments', err)
        return []
      })
      .then((found) => {
        if (stale) return
        setFiles(found)
        setWanted(true)
        onChange(found)
      })
    return () => {
      stale = true
      onChange(null)
    }
  }, [fs, key, onChange])

  if (files.length === 0) return null
  const their = paths.length > 1 ? 'their' : 'its'
  return (
    <label className="text-fg-secondary mt-3 flex cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="accent-accent"
        checked={wanted}
        onChange={(e) => {
          setWanted(e.target.checked)
          onChange(e.target.checked ? files : [])
        }}
      />
      {files.length === 1
        ? `Also delete ${their} attachment`
        : `Also delete ${their} ${files.length} attachments`}
    </label>
  )
}
