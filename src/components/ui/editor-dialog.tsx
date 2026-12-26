import type { ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Loader2, Trash2, X } from 'lucide-react'
import { Sheet } from '@/components/shell/phone/sheet'
import { Button } from '@/components/ui/button'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/browser/breakpoints'
import { useMediaQuery } from '@/lib/browser/use-media-query'
import { cn } from '@/utils/cn'

/** Edits one thing (an event, a task): a dialog, or on a phone a sheet. Ctrl/⌘+Enter saves. */
export function EditorDialog({
  open,
  onOpenChange,
  title,
  focusFirst,
  saveLabel,
  saving,
  canSave = true,
  onSave,
  onDelete,
  wide = false,
  children,
}: {
  wide?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** Start in the first field. Off where that would raise the keyboard over what was opened to read. */
  focusFirst: boolean
  saveLabel: string
  saving: boolean
  canSave?: boolean
  onSave: () => void
  /** Asks first; no button without it. */
  onDelete?: () => void
  children: ReactNode
}) {
  const phone = useMediaQuery(MOBILE_NAV_MEDIA_QUERY)

  const content = {
    onOpenAutoFocus: (e: Event) => {
      if (focusFirst) return
      e.preventDefault()
      ;(e.currentTarget as HTMLElement | null)?.focus()
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      // Not one pressed in a dialog opened from here, which reaches this too.
      if (!e.currentTarget.contains(e.target as Node)) return
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        onSave()
      }
    },
  }

  const size = phone ? 'lg' : 'sm'
  const footer = (
    <div
      className={cn(
        'flex shrink-0 items-center justify-between',
        phone ? 'pt-3' : 'border-border border-t px-5 py-3',
      )}
    >
      {onDelete ? (
        <button
          type="button"
          onClick={onDelete}
          className={cn(
            'text-danger hover:bg-danger/10 focus-visible:ring-danger/35 flex items-center gap-1.5 rounded-md font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none',
            phone ? 'h-11 px-3 text-sm' : 'border-danger/30 border px-2.5 py-1.5 text-xs',
          )}
        >
          <Trash2 className="size-3.5 shrink-0" />
          Delete
        </button>
      ) : (
        <span />
      )}
      <div className="flex gap-2">
        <Button variant="ghost" size={size} onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button size={size} onClick={onSave} disabled={saving || !canSave}>
          {saving && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
          {saveLabel}
        </Button>
      </div>
    </div>
  )

  if (phone) {
    if (!open) return null
    return (
      <Sheet title={title} showTitle onClose={() => onOpenChange(false)} {...content}>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-1.5">{children}</div>
        {footer}
      </Sheet>
    )
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby={undefined}
          {...content}
          className={cn(
            'bg-bg border-border fixed top-1/2 left-1/2 z-50 flex max-h-[min(90dvh,44rem)] w-full -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border shadow-xl outline-none',
            wide ? 'max-w-lg' : 'max-w-md',
          )}
        >
          <div className="border-border flex shrink-0 items-center justify-between border-b pl-5">
            <Dialog.Title className="text-fg text-sm font-semibold">{title}</Dialog.Title>
            <Dialog.Close
              aria-label="Close"
              className="text-fg-muted hover:text-fg flex size-11 items-center justify-center"
            >
              <X className="size-4" />
            </Dialog.Close>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">{children}</div>
          {footer}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
