import { useCallback, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Ellipsis, Pencil, Trash2 } from 'lucide-react'
import { IconButton } from '@/components/shell/phone/icon-button'
import { Sheet, SheetRow } from '@/components/shell/phone/sheet'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { formatDueLabel, isDueToday, isOverdue } from '@/lib/tasks'
import { useNoHover } from '@/lib/browser/use-no-hover'
import { useSwipe } from '@/lib/browser/use-swipe'
import { useTasksStore } from '@/stores/tasks'
import type { TaskItem } from '@/types/tasks'
import { cn } from '@/utils/cn'
import { useDeleteTask } from './use-delete-task'

/** A note's name for showing beside its task: the file name without `.md`. */
export const noteName = (path: string) => path.split('/').pop()!.replace(/\.md$/i, '')

// Priority ring colours for the checkbox border
const PRIORITY_RING: Record<number, string> = {
  1: 'border-red-500',
  2: 'border-orange-400',
  3: 'border-blue-400',
  4: 'border-border',
}

export function TaskRow({
  item,
  depth = 0,
  onEdit,
  showNote = false,
}: {
  item: TaskItem
  depth?: number
  onEdit: (item: TaskItem) => void
  /** Name the note the task is in (By date, where tasks from many notes mix). */
  showNote?: boolean
}) {
  const { vaultFs } = useVaultSession()
  const toggleTask = useTasksStore((s) => s.toggleTask)
  const deleteTask = useDeleteTask()
  const noHover = useNoHover()
  const [menuOpen, setMenuOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [hovered, setHovered] = useState(false)

  const isDone = item.done
  const hasChildren = item.children.length > 0
  const doneChildren = item.children.filter((c) => c.done).length

  const handleToggle = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation()
      void toggleTask(vaultFs, item)
    },
    [vaultFs, item, toggleTask],
  )

  const handleDelete = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation()
      void deleteTask(item)
    },
    [item, deleteTask],
  )

  const handleEdit = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation()
      onEdit(item)
    },
    [onEdit, item],
  )

  const priorityRing = PRIORITY_RING[item.priority] ?? 'border-border'

  // Touch: swipe right to complete (or reopen), left to delete with Undo.
  const swipe = useSwipe({
    onRight: () => void toggleTask(vaultFs, item),
    onLeft: () => void deleteTask(item),
  })

  return (
    <>
      <div
        className={cn(
          'relative overflow-hidden',
          swipe.dx > 0 && 'bg-emerald-500/20',
          swipe.dx < 0 && 'bg-red-500/20',
        )}
      >
        <div
          {...swipe.handlers}
          className={cn(
            'group border-border/40 flex touch-pan-y items-center gap-2.5 border-b py-2.5 transition-colors last:border-b-0',
            isDone ? 'opacity-40' : 'hover:bg-bg-hover/50',
            'cursor-pointer',
            swipe.swiping ? 'bg-bg' : 'transition-transform',
          )}
          style={{
            paddingLeft: `${16 + depth * 24}px`,
            paddingRight: 12,
            transform: swipe.dx ? `translateX(${swipe.dx}px)` : undefined,
          }}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onClick={() => onEdit(item)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            // Enter on a button inside it is that button's.
            if (e.key === 'Enter' && e.target === e.currentTarget) onEdit(item)
          }}
        >
          {/* Collapse chevron or spacer */}
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setCollapsed((c) => !c)
              }}
              className="text-fg-muted hover:text-fg -mx-0.5 shrink-0 touch-manipulation rounded p-0.5"
            >
              {collapsed ? (
                <ChevronRight className="size-3.5" />
              ) : (
                <ChevronDown className="size-3.5" />
              )}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}

          {/* Checkbox — priority ring colour */}
          <button
            type="button"
            onClick={handleToggle}
            className={cn(
              'flex size-5 shrink-0 touch-manipulation items-center justify-center rounded-full border-2 transition-colors pointer-coarse:size-6',
              isDone ? 'border-fg-muted/40 bg-fg-muted/20' : cn(priorityRing, 'hover:bg-accent/10'),
            )}
            aria-label={isDone ? 'Mark incomplete' : 'Mark complete'}
          >
            {isDone && <Check className="text-fg-muted/60 size-3" strokeWidth={3} />}
          </button>

          {/* Title */}
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-sm leading-snug',
              isDone ? 'text-fg-muted line-through' : 'text-fg',
            )}
          >
            {item.title || 'Untitled'}
          </span>
          {showNote && (
            <span className="text-fg-muted max-w-[30%] shrink-0 truncate text-xs">
              {noteName(item.path)}
            </span>
          )}

          {/* Right-side metadata */}
          <div className="flex shrink-0 items-center gap-1.5">
            {/* Subtask count */}
            {hasChildren && (
              <span className="text-fg-muted/60 text-[10px] tabular-nums">
                {doneChildren}/{item.children.length}
              </span>
            )}

            {/* Tags — hide on very small screens */}
            {item.tags.length > 0 && !isDone && (
              <div className="xs:flex hidden gap-1">
                {item.tags.slice(0, 2).map((tag) => (
                  <span
                    key={tag}
                    className="bg-accent/10 text-accent rounded-full px-1.5 py-0.5 text-[10px]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {/* Due badge */}
            {item.due && !isDone && (
              <span
                className={cn(
                  'rounded px-1.5 py-0.5 text-[10px] font-medium',
                  isOverdue(item)
                    ? 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400'
                    : isDueToday(item)
                      ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                      : 'bg-bg-tertiary text-fg-muted',
                )}
              >
                {formatDueLabel(item.due)}
              </span>
            )}

            {/* Actions: on hover, or behind a ⋯ where nothing hovers. */}
            {noHover ? (
              <span onClick={(e) => e.stopPropagation()}>
                <IconButton
                  icon={Ellipsis}
                  label={`Options for ${item.title || 'Untitled'}`}
                  onClick={() => setMenuOpen(true)}
                  className="text-fg-tertiary"
                />
              </span>
            ) : (
              <div
                className={cn(
                  'flex gap-0.5 transition-opacity',
                  // What cannot be seen cannot be clicked: a finger on a laptop's screen.
                  hovered ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              >
                <button
                  type="button"
                  onClick={handleEdit}
                  className="text-fg-muted/60 hover:text-fg touch-manipulation rounded-md p-1 transition-colors"
                  aria-label="Edit task"
                >
                  <Pencil className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  className="text-fg-muted/60 hover:text-danger touch-manipulation rounded-md p-1 transition-colors"
                  aria-label="Delete task"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {menuOpen && (
        <Sheet title={item.title || 'Untitled'} showTitle onClose={() => setMenuOpen(false)}>
          <SheetRow
            icon={Pencil}
            label="Edit"
            onClick={() => {
              setMenuOpen(false)
              onEdit(item)
            }}
          />
          <SheetRow
            icon={Trash2}
            label="Delete"
            danger
            onClick={() => {
              setMenuOpen(false)
              void deleteTask(item)
            }}
          />
        </Sheet>
      )}

      {/* Children */}
      {hasChildren &&
        !collapsed &&
        item.children.map((child) => (
          <TaskRow key={child.id} item={child} depth={depth + 1} onEdit={onEdit} />
        ))}
    </>
  )
}
