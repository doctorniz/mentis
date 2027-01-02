import type { ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  FilePlus,
  FolderInput,
  FolderPlus,
  Loader2,
  PenLine,
  TextCursorInput,
  Trash2,
  type LucideIcon,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import type { ProposedChange, ToolProposal } from '@/types/chat'
import { cn } from '@/utils/cn'

const KINDS: Record<ProposedChange['kind'], { icon: LucideIcon; label: string }> = {
  create_note: { icon: FilePlus, label: 'New note' },
  edit_note: { icon: PenLine, label: 'Edit note' },
  move_notes: { icon: FolderInput, label: 'Move notes' },
  create_folder: { icon: FolderPlus, label: 'New folder' },
  rename_file: { icon: TextCursorInput, label: 'Rename file' },
  rename_folder: { icon: TextCursorInput, label: 'Rename folder' },
  delete_paths: { icon: Trash2, label: 'Delete' },
}

const ROOT = 'Top of the vault'

/** Text as it would be written, never rendered: it is the model's. */
function Preview({ label, children }: { label?: string; children: string }) {
  return (
    <div>
      {label && <p className="text-fg-muted mb-1 text-xs">{label}</p>}
      <pre className="bg-bg-secondary text-fg max-h-60 overflow-y-auto rounded-md px-3 py-2 font-sans text-sm leading-relaxed break-words whitespace-pre-wrap">
        {children || '(nothing)'}
      </pre>
    </div>
  )
}

function Paths({ children }: { children: ReactNode }) {
  return <ul className="max-h-60 space-y-1 overflow-y-auto text-sm break-words">{children}</ul>
}

function FromTo({ from, to }: { from: string; to: string }) {
  return (
    <p className="text-sm break-words">
      {from} <ArrowRight className="text-fg-muted inline size-3.5" aria-label="to" /> {to}
    </p>
  )
}

function NewFolders({ paths }: { paths: string[] | undefined }) {
  if (!paths) return null
  return <p className="text-fg-secondary text-sm break-words">Also creates {paths.join(', ')}</p>
}

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)

function Details({ proposal: p }: { proposal: ToolProposal }) {
  switch (p.kind) {
    case 'create_note':
      return (
        <>
          <p className="text-sm font-medium break-words">{p.path}</p>
          <NewFolders paths={p.createFolders} />
          {p.tags && (
            <p className="text-fg-secondary text-sm break-words">
              {p.tags.map((t) => `#${t}`).join(' ')}
            </p>
          )}
          <Preview>{p.content}</Preview>
        </>
      )
    case 'edit_note':
      return (
        <>
          <p className="text-sm font-medium break-words">{p.path}</p>
          {p.edit.mode === 'append' && <Preview label="Add at the end">{p.edit.text}</Preview>}
          {p.edit.mode === 'replace' && (
            <>
              <Preview label="Replace">{p.edit.find}</Preview>
              <Preview label="With">{p.edit.replacement}</Preview>
            </>
          )}
          {p.edit.mode === 'rewrite' && (
            <Preview label="Replace the whole text with">{p.edit.content}</Preview>
          )}
        </>
      )
    case 'move_notes': {
      const folder = p.toFolder ? `${p.toFolder}/` : ''
      return (
        <>
          <NewFolders paths={p.createFolders} />
          <Paths>
            {p.paths.map((path) => (
              <li key={path}>
                <FromTo from={path} to={`${folder}${baseName(path)}`} />
                {p.collisions?.includes(path) && (
                  <p className="text-danger text-xs">That name is taken there: this one stays.</p>
                )}
              </li>
            ))}
          </Paths>
        </>
      )
    }
    case 'create_folder':
      return <p className="text-sm font-medium break-words">{p.path}</p>
    case 'rename_file':
    case 'rename_folder':
      return <FromTo from={p.path} to={p.newPath} />
    case 'delete_paths':
      return (
        <>
          <Paths>
            {p.items.map((i) => (
              <li key={i.path}>
                {i.path}
                {i.isFolder && ` (folder, ${i.fileCount} ${i.fileCount === 1 ? 'file' : 'files'})`}
              </li>
            ))}
          </Paths>
          {p.attachments.length > 0 && (
            <div>
              <p className="text-fg-muted mb-1 text-xs">Attachments nothing else uses</p>
              <Paths>
                {p.attachments.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </Paths>
            </div>
          )}
          <p className="text-danger text-sm font-medium">This can&apos;t be undone.</p>
        </>
      )
  }
}

/** A change proposed in vault chat. Nothing happens to the vault until Apply. */
export function ProposalCard({
  proposal: p,
  applying,
  onApply,
  onDiscard,
  onOpen,
}: {
  proposal: ToolProposal
  applying: boolean
  onApply: () => void
  onDiscard: () => void
  onOpen?: (path: string) => void
}) {
  const { icon: Icon, label } = KINDS[p.kind]
  const danger = p.kind === 'delete_paths'
  const openPath = p.status === 'applied' ? p.result?.finalPath : undefined
  return (
    <section
      aria-label={p.kind === 'move_notes' ? `${label} to ${p.toFolder || ROOT}` : label}
      data-status={p.status}
      className={cn(
        'bg-bg text-fg w-full rounded-xl border font-sans',
        danger && p.status === 'pending' ? 'border-danger/50' : 'border-border',
      )}
    >
      <div className="border-border flex items-center gap-2 border-b px-4 py-2.5">
        <Icon
          className={cn('size-4 shrink-0', danger ? 'text-danger' : 'text-accent')}
          aria-hidden
        />
        <h3 className="text-sm font-semibold break-words">
          {p.kind === 'move_notes' ? `${label} to ${p.toFolder || ROOT}` : label}
        </h3>
      </div>

      <div className="space-y-2 px-4 py-3">
        <Details proposal={p} />
      </div>

      <div className="border-border border-t px-4 py-2.5">
        {p.status === 'pending' ? (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" className="h-11" disabled={applying} onClick={onDiscard}>
              Discard
            </Button>
            <Button
              variant={danger ? 'danger' : 'primary'}
              className="h-11 min-w-24"
              disabled={applying}
              onClick={onApply}
            >
              {applying && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              Apply
            </Button>
          </div>
        ) : (
          <div role="status" className="flex flex-wrap items-center gap-x-3 text-sm">
            {p.status === 'discarded' && <p className="text-fg-muted">Discarded</p>}
            {p.status === 'applied' && (
              <p className="min-w-0 break-words">
                <Check className="text-accent mr-1 inline size-4" aria-hidden />
                {p.result?.message ?? 'Applied'}
              </p>
            )}
            {p.status === 'error' && (
              <p className="text-danger min-w-0 break-words">
                {p.result && `${p.result.message}. `}
                {p.error}
              </p>
            )}
            {openPath && onOpen && (
              <button
                type="button"
                onClick={() => onOpen(openPath)}
                className="text-accent min-h-11 px-1 font-medium"
              >
                Open
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
