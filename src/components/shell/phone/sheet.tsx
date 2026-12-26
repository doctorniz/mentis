import type { ComponentProps, ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import type { LucideIcon } from 'lucide-react'
import { FolderIcon } from '@/components/notes/folder-icon'
import { cn } from '@/utils/cn'

/** A sheet from the bottom of the phone. A swipe down from its top closes it (touch-shell). */
export function Sheet({
  title,
  showTitle = false,
  onClose,
  children,
  ...content
}: {
  title: string
  showTitle?: boolean
  onClose: () => void
  children: ReactNode
} & Pick<ComponentProps<typeof Dialog.Content>, 'onOpenAutoFocus' | 'onKeyDown'>) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[240] bg-black/40" />
        <Dialog.Content
          aria-describedby={undefined}
          {...content}
          className="bg-bg-secondary text-fg fixed inset-x-0 bottom-0 z-[241] mx-auto flex max-h-[85dvh] max-w-lg flex-col rounded-t-[28px] px-4 pt-[18px] pb-[calc(1.5rem+env(safe-area-inset-bottom))] outline-none"
        >
          <Dialog.Title
            className={showTitle ? 'text-fg-tertiary truncate px-1.5 pb-2 text-[13px]' : 'sr-only'}
          >
            {title}
          </Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** One line of a sheet's menu. */
export function SheetRow({
  icon: Icon,
  folder,
  label,
  onClick,
  danger = false,
  iconClass,
}: {
  icon: LucideIcon
  /** A notebook or section, which may have an icon of its own. */
  folder?: string
  label: string
  onClick: () => void
  danger?: boolean
  iconClass?: string
}) {
  const glyph = {
    className: cn('size-[22px] shrink-0', iconClass ?? (!danger && 'text-fg-tertiary')),
    strokeWidth: 1.8,
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'active:bg-bg-hover flex min-h-12 w-full shrink-0 items-center gap-4 rounded-xl px-1.5 text-left text-[15.5px]',
        danger && 'text-danger',
      )}
    >
      {folder ? (
        <FolderIcon folder={folder} icon={Icon} {...glyph} />
      ) : (
        <Icon {...glyph} aria-hidden />
      )}
      <span className="truncate">{label}</span>
    </button>
  )
}
