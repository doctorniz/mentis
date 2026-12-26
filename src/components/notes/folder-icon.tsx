import { useEffect, useRef, useState, type ComponentType } from 'react'
import type { LucideIcon, LucideProps } from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import type { FileSystemAdapter } from '@/lib/fs'
import type { TrackedFs } from '@/lib/fs/track'
import { useFileTreeStore } from '@/stores/file-tree'

type FolderIcons<T> = WeakMap<FileSystemAdapter, Map<string, T>>

/** Icons already read, so a list shown again has them at once, even while they are read again. */
const known: FolderIcons<LucideIcon | undefined> = new WeakMap()

/** One read per folder, under way or done, shared until its `_config.md` may have changed. */
let reads: FolderIcons<Promise<LucideIcon | undefined>> = new WeakMap()

// The event names no file: sync or another program may have changed any of them.
window.addEventListener('ink:vault-changed', () => {
  reads = new WeakMap()
})

function knownIcons(fs: FileSystemAdapter) {
  let icons = known.get(fs)
  if (!icons) {
    known.set(fs, (icons = new Map()))
    // Changes made in the app say what they touched, and not all of them send the event.
    ;(fs as Partial<TrackedFs>).onChange?.(({ here, gone }) => {
      const folders = reads.get(fs)
      for (const folder of folders?.keys() ?? []) {
        const touched = (path?: string) => path && `${folder}/_config.md/`.startsWith(`${path}/`)
        if (touched(here) || touched(gone)) folders?.delete(folder)
      }
    })
  }
  return icons
}

/** How the browser, the desktop and Android each say that a file is not there. */
const MISSING = /not ?found|os error [23]\b/i

function readIcon(fs: FileSystemAdapter, folder: string): Promise<LucideIcon | undefined> {
  let folders = reads.get(fs)
  if (!folders) reads.set(fs, (folders = new Map()))
  const shared = folders.get(folder)
  if (shared) return shared

  const mine = folders
  const forget = () => {
    if (mine.get(folder) === read) mine.delete(folder)
  }
  const read = (async () => {
    const { NOTEBOOK_ICONS, readNotebookIcon } = await import('@/lib/notes/notebook-config')
    let missing = false
    // `readNotebookIcon` says null for a missing file and a failed read alike.
    const noting = {
      readTextFile: (path: string) =>
        fs.readTextFile(path).catch((err: unknown) => {
          missing = MISSING.test(String(err))
          throw err
        }),
    } as FileSystemAdapter
    const name = await readNotebookIcon(noting, folder)
    // Only a missing file is a lasting "none"; anything else is tried again by the next mount.
    if (!name && !missing) forget()
    return name ? NOTEBOOK_ICONS[name] : undefined
  })()
  mine.set(folder, read)
  read.catch(forget)
  return read
}

/** A folder's own icon (`_config.md`); `icon` until it is read, and where it has none. */
export function FolderIcon({
  folder,
  icon: Default,
  ...props
}: { folder: string; icon: ComponentType<LucideProps> } & LucideProps) {
  const { vaultFs } = useVaultSession()
  const refreshToken = useFileTreeStore((s) => s.refreshToken)
  const [, redraw] = useState(0)
  const icons = knownIcons(vaultFs)
  const own = icons.get(folder)
  const drawn = useRef(own)

  useEffect(() => {
    drawn.current = own
  })

  // A refresh only asks again: the disk is read if something changed since.
  useEffect(() => {
    let stale = false
    readIcon(vaultFs, folder)
      .then((icon) => {
        if (stale) return
        icons.set(folder, icon)
        // Another mount sharing the read may have set it already.
        if (drawn.current !== icon) redraw((n) => n + 1)
      })
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [vaultFs, folder, refreshToken, icons])

  const Icon = own ?? Default
  return <Icon {...props} aria-hidden />
}
