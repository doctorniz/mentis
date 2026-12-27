import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { ArrowLeft, Ellipsis, Inbox, NotebookText, Search, type LucideIcon } from 'lucide-react'
import { FolderIcon } from '@/components/notes/folder-icon'
import { VaultLeftSearch } from '@/components/notes/vault-left-search'
import { useVaultSession } from '@/contexts/vault-fs-context'
import type { ManifestEntry } from '@/core/index/protocol'
import { fileTypes, useRegistryConfig } from '@/core/registries'
import { baseName, openVaultFile } from '@/lib/notes/file-actions'
import { titleFromVaultPath } from '@/lib/notes/editor-tab-from-path'
import { dayLabel, folderSubtitle, notebookLabel, UNFILED } from '@/lib/notes/notebooks'
import { useFileTreeStore } from '@/stores/file-tree'
import { useJournalStore } from '@/stores/journal'
import { usePhoneHomeStore, type HomeTab } from '@/stores/phone-home'
import { usePinnedTilesStore } from '@/stores/pinned-tiles'
import { toast } from '@/stores/toast'
import { useUiStore } from '@/stores/ui'
import { useVaultStore } from '@/stores/vault'
import { cn } from '@/utils/cn'
import { IconButton } from './icon-button'
import { BAR_CLEARANCE, PhoneBar } from './phone-bar'
import { tileOptions, useTileCounts } from './tiles'
import {
  useFolderEntries,
  useIndexedFiles,
  useNotebookFiles,
  type NotebookFiles,
} from './use-notebooks'
import { usePinnedNotebooks, usePinToggle } from './use-pinned-notebooks'

const TABS: { value: HomeTab; label: string }[] = [
  { value: 'notebooks', label: 'Notebooks' },
  { value: 'recent', label: 'Recent' },
  { value: 'starred', label: 'Starred' },
]
const RECENT = 30
const GLYPH = { className: 'text-fg-tertiary size-[22px] shrink-0', strokeWidth: 1.8 }

function Card({
  icon: Icon,
  folder,
  title,
  subtitle,
  subtitleFolder,
  onOpen,
  onOptions,
}: {
  icon: LucideIcon
  /** A notebook or section, which may have an icon of its own. */
  folder?: string
  title: string
  subtitle?: string
  /** The folder the subtitle names, whose icon goes before it. */
  subtitleFolder?: string
  onOpen: () => void
  onOptions: () => void
}) {
  return (
    <li className="bg-bg-secondary mb-2 flex items-center rounded-3xl pr-2">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-h-14 min-w-0 flex-1 items-center gap-[15px] py-[13px] pl-[18px] text-left"
      >
        {folder ? (
          <FolderIcon folder={folder} icon={Icon} {...GLYPH} />
        ) : (
          <Icon {...GLYPH} aria-hidden />
        )}
        <span className="min-w-0">
          <span className="block truncate text-[15.5px] font-medium">{title}</span>
          {subtitle && (
            <span className="text-fg-tertiary flex items-center gap-1 text-[12.5px]">
              {subtitleFolder && (
                <FolderIcon
                  folder={subtitleFolder}
                  icon={NotebookText}
                  className="size-3.5 shrink-0"
                  strokeWidth={1.8}
                />
              )}
              <span className="truncate">{subtitle}</span>
            </span>
          )}
        </span>
      </button>
      <IconButton
        icon={Ellipsis}
        label={`Options for ${title}`}
        onClick={onOptions}
        className="text-fg-tertiary"
      />
    </li>
  )
}

function FolderCard({ path, notebooks }: { path: string; notebooks: NotebookFiles }) {
  const openFolder = usePhoneHomeStore((s) => s.openFolder)
  const openSheet = usePhoneHomeStore((s) => s.openSheet)
  return (
    <Card
      icon={path ? NotebookText : Inbox}
      folder={path}
      title={path ? baseName(path) : UNFILED}
      subtitle={folderSubtitle(notebooks.tally.get(path))}
      onOpen={() => openFolder(path)}
      onOptions={() => openSheet({ kind: 'notebook', folder: path })}
    />
  )
}

/** A file. `showFolder` names its notebook, where the list mixes several. */
function FileCard({
  path,
  edited,
  showFolder = false,
}: {
  path: string
  edited: number
  showFolder?: boolean
}) {
  const { vaultFs } = useVaultSession()
  const openSheet = usePhoneHomeStore((s) => s.openSheet)
  const type = fileTypes.resolve(path)
  const title = titleFromVaultPath(path)
  return (
    <Card
      icon={(type?.appearance.icon as LucideIcon | undefined) ?? NotebookText}
      title={title}
      subtitle={[showFolder && notebookLabel(path), dayLabel(edited)].filter(Boolean).join(' • ')}
      // The folder `notebookLabel` names; a root file has none.
      subtitleFolder={showFolder ? path.split('/').slice(0, -1).join('/') : undefined}
      onOpen={() => {
        openVaultFile(vaultFs, path).catch((err: unknown) => {
          console.error('Opening failed:', err)
          toast.error(`Could not open ${title}`)
        })
      }}
      onOptions={() => openSheet({ kind: 'note', path })}
    />
  )
}

function Empty({ children }: { children: string }) {
  return <p className="text-fg-tertiary px-1 py-6 text-center text-sm">{children}</p>
}

function List({ label, empty, children }: { label: string; empty?: string; children: ReactNode }) {
  return empty ? <Empty>{empty}</Empty> : <ul aria-label={label}>{children}</ul>
}

function Notebooks({ notebooks }: { notebooks: NotebookFiles }) {
  const entries = useFolderEntries('')
  const pinned = usePinnedNotebooks(entries)
  if (!entries) return null
  // A pinned notebook is listed once, with the pinned ones.
  const folders = entries.filter((e) => e.isDirectory && !pinned.includes(e.path))
  const loose = entries.some((e) => !e.isDirectory)
  const rest = folders.length > 0 || loose
  return (
    <>
      {pinned.length > 0 && (
        <>
          <h2 className="text-fg-tertiary px-1 pb-2 text-[13px]">Pinned</h2>
          <List label="Pinned">
            {pinned.map((path) => (
              <FolderCard key={path} path={path} notebooks={notebooks} />
            ))}
          </List>
          {rest && <h2 className="text-fg-tertiary px-1 pt-3 pb-2 text-[13px]">Notebooks</h2>}
        </>
      )}
      {(rest || !pinned.length) && (
        <List label="Notebooks" empty={rest ? undefined : 'No notebooks yet'}>
          {folders.map((f) => (
            <FolderCard key={f.path} path={f.path} notebooks={notebooks} />
          ))}
          {loose && <FolderCard path="" notebooks={notebooks} />}
        </List>
      )}
    </>
  )
}

function Recent({ notebooks }: { notebooks: NotebookFiles }) {
  const recent = useMemo(
    () => [...notebooks.files].sort((a, b) => b.mtime - a.mtime).slice(0, RECENT),
    [notebooks],
  )
  return (
    <List label="Recent" empty={recent.length ? undefined : 'No notes yet'}>
      {recent.map((f) => (
        <FileCard key={f.path} path={f.path} edited={f.mtime} showFolder />
      ))}
    </List>
  )
}

/** A star is only a path: a folder holds notes, or at least has no file extension. */
const isFolder = (path: string, { tally }: NotebookFiles) =>
  tally.has(path) || !(fileTypes.resolve(path) || /\.\w{1,8}$/.test(path))

function Starred({ notebooks }: { notebooks: NotebookFiles }) {
  const starred = useFileTreeStore((s) => s.starredPaths)
  return (
    <List label="Starred" empty={starred.length ? undefined : 'Nothing starred'}>
      {starred.map((path) =>
        isFolder(path, notebooks) ? (
          <FolderCard key={path} path={path} notebooks={notebooks} />
        ) : (
          <FileCard key={path} path={path} edited={notebooks.edited.get(path) ?? 0} showFolder />
        ),
      )}
    </List>
  )
}

function Tiles({ indexed }: { indexed: ManifestEntry[] }) {
  useRegistryConfig()
  const picked = usePinnedTilesStore((s) => s.tiles)
  const counts = useTileCounts(picked, indexed)
  const options = new Map(tileOptions().map((o) => [o.key, o]))
  const tiles = picked.flatMap((k) => options.get(k) ?? [])
  if (!tiles.length) return null
  return (
    <nav aria-label="Pinned" className="grid grid-cols-3 gap-2 pb-4">
      {tiles.map(({ key, label, icon: Icon, run }) => (
        <button
          key={key}
          type="button"
          onClick={run}
          className="bg-bg-secondary active:bg-bg-tertiary flex h-[104px] min-w-0 flex-col rounded-[22px] p-3.5 text-left"
        >
          <Icon className="text-accent size-[22px]" strokeWidth={1.8} aria-hidden />
          <span className="mt-auto truncate text-sm font-medium">{label}</span>
          <span className="text-fg-tertiary h-4 truncate text-xs">{counts[key]}</span>
        </button>
      ))}
    </nav>
  )
}

function Home() {
  const config = useVaultStore((s) => s.config)
  const tab = usePhoneHomeStore((s) => s.tab)
  const { setTab, setSearching, openSheet } = usePhoneHomeStore.getState()
  const indexed = useIndexedFiles()
  const notebooks = useNotebookFiles(indexed)
  const today = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })

  return (
    <>
      <header className="flex items-center gap-1 pb-1">
        <h1 className="min-w-0 flex-1 truncate pl-1 text-[23px] font-medium">Mentis</h1>
        <IconButton icon={Search} label="Search" onClick={() => setSearching(true)} />
        <button
          type="button"
          aria-label="Vault menu"
          onClick={() => openSheet({ kind: 'vault' })}
          className="flex size-11 items-center justify-center"
        >
          <span className="bg-accent text-accent-fg flex size-9 items-center justify-center rounded-full text-[15px] font-medium">
            {(config?.name?.trim()[0] ?? 'M').toUpperCase()}
          </span>
        </button>
      </header>
      <div className="flex min-h-11 items-center justify-between gap-3 px-1 pb-2 text-sm">
        <span className="text-fg-tertiary truncate">{today}</span>
        {config?.dailyNotesEnabled !== false && (
          <button
            type="button"
            onClick={() => useJournalStore.getState().openDay()}
            className="text-accent min-h-11 shrink-0"
          >
            Today&apos;s journal
          </button>
        )}
      </div>
      <Tiles indexed={indexed} />
      <div role="tablist" aria-label="Lists" className="flex gap-2 pb-3">
        {TABS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={cn(
              'h-11 rounded-full px-4 text-sm',
              tab === value ? 'bg-bg-tertiary text-fg' : 'text-fg-tertiary',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'notebooks' && <Notebooks notebooks={notebooks} />}
      {tab === 'recent' && <Recent notebooks={notebooks} />}
      {tab === 'starred' && <Starred notebooks={notebooks} />}
    </>
  )
}

/** One notebook or section: its sections, then its files. Unfiled is the vault's root files. */
function Notebook({ folder }: { folder: string }) {
  const entries = useFolderEntries(folder)
  const notebooks = useNotebookFiles(useIndexedFiles())
  const pin = usePinToggle(folder)
  const { back, openSheet } = usePhoneHomeStore.getState()
  const sections = folder ? (entries ?? []).filter((e) => e.isDirectory) : []
  const files = (entries ?? []).filter((e) => !e.isDirectory)

  return (
    <>
      <header className="flex items-center gap-1 pb-3">
        <IconButton icon={ArrowLeft} label="Back" onClick={() => void back()} />
        {folder ? (
          <FolderIcon folder={folder} icon={NotebookText} {...GLYPH} />
        ) : (
          <Inbox {...GLYPH} aria-hidden />
        )}
        <h1 className="min-w-0 flex-1 truncate pl-1 text-xl font-medium">
          {folder ? baseName(folder) : UNFILED}
        </h1>
        {pin && <IconButton icon={pin.icon} label={pin.label} onClick={pin.toggle} />}
        <IconButton
          icon={Ellipsis}
          label="Notebook options"
          onClick={() => openSheet({ kind: 'notebook', folder })}
        />
      </header>
      {sections.length > 0 && (
        <>
          <h2 className="text-fg-tertiary px-1 pb-2 text-[13px]">Sections</h2>
          <List label="Sections">
            {sections.map((s) => (
              <FolderCard key={s.path} path={s.path} notebooks={notebooks} />
            ))}
          </List>
        </>
      )}
      {files.length > 0 && (
        <>
          {sections.length > 0 && (
            <h2 className="text-fg-tertiary px-1 pt-3 pb-2 text-[13px]">Notes</h2>
          )}
          <List label="Notes">
            {files.map((f) => (
              <FileCard
                key={f.path}
                path={f.path}
                edited={
                  notebooks.edited.get(f.path) ?? (f.modifiedAt ? Date.parse(f.modifiedAt) || 0 : 0)
                }
              />
            ))}
          </List>
        </>
      )}
      {entries && !sections.length && !files.length && <Empty>No notes yet</Empty>}
    </>
  )
}

/** How far each page was scrolled, so coming back from a note lands where it was left. */
const scrolled = new Map<string | null, number>()

/**
 * The phone's Home: the pinned pages, then the vault's folders as notebooks.
 * A notebook opens in place of it, and search over either.
 */
export default function PhoneHome() {
  const folder = usePhoneHomeStore((s) => s.folder)
  const searching = usePhoneHomeStore((s) => s.searching)
  const scrollRef = useRef<HTMLDivElement>(null)

  const searchRequested = useUiStore((s) => s.vaultSearchRequested)
  useEffect(() => {
    if (!searchRequested || !useUiStore.getState().takeVaultSearchRequest()) return
    usePhoneHomeStore.getState().setSearching(true)
  }, [searchRequested])

  // Any part of the app that creates, renames or deletes a file says so.
  useEffect(() => {
    const handler = () => useFileTreeStore.getState().refreshTree()
    window.addEventListener('ink:vault-changed', handler)
    return () => window.removeEventListener('ink:vault-changed', handler)
  }, [])

  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrolled.get(folder) ?? 0
  }, [folder, searching])

  if (searching) {
    return (
      <div data-testid="phone-home" className="text-fg flex min-h-0 flex-1 flex-col">
        <VaultLeftSearch
          onClose={() => usePhoneHomeStore.getState().setSearching(false)}
          rootClassName="h-auto min-h-0 w-full max-w-none flex-1 border-r-0 bg-transparent"
        />
      </div>
    )
  }
  return (
    <div data-testid="phone-home" className="text-fg relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={(e) => scrolled.set(folder, e.currentTarget.scrollTop)}
        className={cn('min-h-0 flex-1 overflow-y-auto px-4 pt-[18px]', BAR_CLEARANCE)}
      >
        {folder === null ? <Home /> : <Notebook key={folder} folder={folder} />}
      </div>
      <PhoneBar />
    </div>
  )
}
