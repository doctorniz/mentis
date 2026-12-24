import { useEffect, useMemo, useState } from 'react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import type { ManifestEntry } from '@/core/index/protocol'
import { fileTypes } from '@/core/registries'
import type { FileSystemAdapter } from '@/lib/fs/types'
import {
  isOutsideNotebooks,
  pageFolders,
  tallyFolders,
  type FolderTally,
} from '@/lib/notes/notebooks'
import { listFolder } from '@/lib/notes/tree-listing'
import { INDEX_CHANGED_EVENTS } from '@/lib/search/index-events'
import { getIndexManifest, whenSearchIndexOpen } from '@/lib/search/index'
import { useFileTreeStore } from '@/stores/file-tree'
import { useVaultStore } from '@/stores/vault'
import type { FileEntry } from '@/types/files'

const RELOAD_DELAY_MS = 150

/** Every file the index knows, read again when the index changes. */
export function useIndexedFiles(): ManifestEntry[] {
  const { vaultFs } = useVaultSession()
  const [files, setFiles] = useState<ManifestEntry[]>([])
  useEffect(() => {
    let latest = 0
    let stopped = false
    const load = () => {
      const mine = ++latest
      void whenSearchIndexOpen()
        .then(getIndexManifest)
        .then((all) => {
          if (!stopped && mine === latest) setFiles(all)
        })
        .catch(() => {})
    }
    // Sync can change many files at once: read the list when they pause.
    let timer = 0
    const loadSoon = () => {
      clearTimeout(timer)
      timer = window.setTimeout(load, RELOAD_DELAY_MS)
    }
    load()
    INDEX_CHANGED_EVENTS.forEach((e) => window.addEventListener(e, loadSoon))
    return () => {
      stopped = true
      clearTimeout(timer)
      INDEX_CHANGED_EVENTS.forEach((e) => window.removeEventListener(e, loadSoon))
    }
  }, [vaultFs])
  return files
}

export interface NotebookFiles {
  /** The files that belong to notebooks, or are unfiled. */
  files: ManifestEntry[]
  tally: Map<string, FolderTally>
  /** Last edits, in ms, by path. */
  edited: Map<string, number>
}

export function useNotebookFiles(indexed: ManifestEntry[]): NotebookFiles {
  const config = useVaultStore((s) => s.config)
  return useMemo(() => {
    const pages = pageFolders(config)
    const files = indexed.filter(
      (f) => fileTypes.resolve(f.path) && !isOutsideNotebooks(f.path, pages),
    )
    return {
      files,
      tally: tallyFolders(files),
      edited: new Map(files.map((f) => [f.path, f.mtime])),
    }
  }, [indexed, config])
}

/** The last listing of each folder, so going back to one shows it at once. */
const listings = new WeakMap<FileSystemAdapter, Map<string, FileEntry[]>>()

function listingsOf(fs: FileSystemAdapter) {
  let known = listings.get(fs)
  if (!known) listings.set(fs, (known = new Map()))
  return known
}

/** What is in a folder ('' for the vault's root), without the pages' own folders. Null until read. */
export function useFolderEntries(dir: string): FileEntry[] | null {
  const { vaultFs } = useVaultSession()
  const config = useVaultStore((s) => s.config)
  const refreshToken = useFileTreeStore((s) => s.refreshToken)
  const [, redraw] = useState(0)
  const known = listingsOf(vaultFs)

  useEffect(() => {
    let cancelled = false
    let timer = 0
    const show = (entries: FileEntry[]) => {
      known.set(dir, entries)
      redraw((n) => n + 1)
    }
    const list = () => listFolder(vaultFs, dir, show, () => cancelled, !known.has(dir))
    // A folder that cannot be read yet (a phone still restoring access) is tried once more.
    list().catch(() => {
      if (cancelled) return
      timer = window.setTimeout(() => {
        list().catch(() => {
          if (!cancelled && !known.has(dir)) show([])
        })
      }, 800)
    })
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [vaultFs, dir, refreshToken, known])

  const entries = known.get(dir)
  return useMemo(() => {
    if (!entries) return null
    const pages = pageFolders(config)
    return entries.filter(
      (e) =>
        !isOutsideNotebooks(e.path, pages) &&
        // The root also collects what is not the vault's (`desktop.ini`). Files lists it all.
        (dir !== '' || e.isDirectory || fileTypes.resolve(e.path)),
    )
  }, [entries, config, dir])
}
