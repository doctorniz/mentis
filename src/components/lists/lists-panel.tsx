import { useCallback, useEffect, useState } from 'react'
import {
  ArrowLeft,
  Ellipsis,
  ListChecks,
  ListOrdered,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { ListEditor } from '@/components/lists/list-editor'
import { IconButton } from '@/components/shell/phone/icon-button'
import { BAR_CLEARANCE } from '@/components/shell/phone/phone-bar'
import { Sheet, SheetRow } from '@/components/shell/phone/sheet'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/browser/breakpoints'
import { useMediaQuery } from '@/lib/browser/use-media-query'
import { onStepBack } from '@/lib/browser/view-history'
import { listTitle, type ListKind } from '@/lib/lists'
import { useListsStore } from '@/stores/lists'
import { cn } from '@/utils/cn'

const RESET_LABEL: Record<string, string> = {
  daily: 'Resets daily',
  weekly: 'Resets weekly',
  monthly: 'Resets monthly',
}

/**
 * Tasks' Lists tab: every `.list.md` file in the vault, opened here in the list editor.
 */
export function ListsPanel() {
  const { vaultFs } = useVaultSession()
  const lists = useListsStore((s) => s.lists)
  const loading = useListsStore((s) => s.loading)
  const loadLists = useListsStore((s) => s.loadLists)
  const createList = useListsStore((s) => s.createList)
  const removeList = useListsStore((s) => s.removeList)
  const [open, setOpen] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ListKind>('checklist')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const phone = useMediaQuery(MOBILE_NAV_MEDIA_QUERY)

  useEffect(() => {
    void loadLists(vaultFs)
  }, [vaultFs, loadLists])

  async function create() {
    if (!name.trim()) return
    const path = await createList(vaultFs, name.trim(), kind)
    setName('')
    setOpen(path)
  }

  const close = useCallback(() => {
    setOpen(null)
    void loadLists(vaultFs)
  }, [vaultFs, loadLists])

  // Back closes the open list before it leaves Tasks.
  useEffect(() => (open ? onStepBack(close) : undefined), [open, close])

  if (open) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {/* A phone has the header's back arrow, and a ⋯ in the list's own toolbar. */}
        {!phone && (
          <div className="border-border flex items-center justify-between border-b px-3 py-1.5">
            <button
              type="button"
              onClick={close}
              className="text-fg-secondary hover:text-fg flex items-center gap-1.5 rounded px-2 py-1 text-sm"
            >
              <ArrowLeft className="size-4" /> All lists
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="text-fg-tertiary hover:text-danger flex items-center gap-1.5 rounded px-2 py-1 text-xs"
            >
              <Trash2 className="size-3.5" />
              Delete list
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1">
          {/* Reload when a save lands: the save made on leaving finishes after
              the overview has already read the lists. */}
          <ListEditor
            key={open}
            path={open}
            onPersisted={() => void loadLists(vaultFs)}
            scrollClass={phone ? BAR_CLEARANCE : undefined}
            actions={
              phone && (
                <IconButton
                  icon={Ellipsis}
                  label="List options"
                  onClick={() => setMenuOpen(true)}
                  className="text-fg-tertiary"
                />
              )
            }
          />
        </div>
        {menuOpen && (
          <Sheet title={listTitle(open)} showTitle onClose={() => setMenuOpen(false)}>
            <SheetRow
              icon={Trash2}
              label="Delete"
              danger
              onClick={() => {
                setMenuOpen(false)
                setConfirmDelete(true)
              }}
            />
          </Sheet>
        )}
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={`Delete ${listTitle(open)}?`}
          description="This cannot be undone."
          onConfirm={() => void removeList(vaultFs, open).then(() => setOpen(null))}
        />
      </div>
    )
  }

  const newList = (
    <div
      className={cn(
        'flex items-center gap-2 px-4',
        phone ? 'bg-bg-secondary mx-4 mb-2 rounded-3xl' : 'border-border border-t py-2.5',
      )}
    >
      <Plus className="text-fg-tertiary size-4 shrink-0" />
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && void create()}
        placeholder="New list…"
        aria-label="New list name"
        className={cn(
          'text-fg placeholder:text-fg-tertiary min-w-0 flex-1 bg-transparent text-sm outline-none',
          phone && 'h-11',
        )}
      />
      <select
        aria-label="Kind of new list"
        value={kind}
        onChange={(e) => setKind(e.target.value as ListKind)}
        className={cn(
          'text-fg text-xs',
          phone
            ? 'h-11 bg-transparent'
            : 'border-border bg-bg-secondary rounded-md border px-2 py-1',
        )}
      >
        <option value="checklist">Checklist</option>
        <option value="ordered">Ordered</option>
      </select>
    </div>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      {phone && newList}
      <div
        className={cn('min-h-0 flex-1 overflow-y-auto px-4 pt-4', phone ? BAR_CLEARANCE : 'pb-4')}
      >
        {loading ? (
          <div className="flex h-48 items-center justify-center">
            <Loader2 className="text-fg-muted size-6 animate-spin" />
          </div>
        ) : lists.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center gap-3">
            <ListChecks className="text-fg-muted/30 size-10" />
            <p className="text-fg-tertiary text-center text-sm">
              No lists yet. Checklists you tick off, routines that reset, steps in order.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {lists.map((l) => {
              const Icon = l.kind === 'ordered' ? ListOrdered : ListChecks
              return (
                <button
                  key={l.path}
                  type="button"
                  onClick={() => setOpen(l.path)}
                  className="border-border bg-bg hover:border-border-strong hover:bg-bg-hover rounded-xl border p-4 text-left transition-colors"
                >
                  <p className="text-fg mb-1.5 flex items-center gap-1.5 truncate text-sm font-semibold">
                    <Icon className="text-fg-muted size-4 shrink-0" aria-hidden />
                    {l.title}
                  </p>
                  <p className="text-fg-tertiary text-xs">
                    {l.total === 0 ? 'Empty' : `${l.done} of ${l.total} done`}
                  </p>
                  {l.reset && (
                    <p className="text-fg-tertiary mt-1 flex items-center gap-1 text-[11px]">
                      <RotateCcw className="size-3" aria-hidden /> {RESET_LABEL[l.reset]}
                    </p>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>
      {!phone && newList}
    </div>
  )
}
