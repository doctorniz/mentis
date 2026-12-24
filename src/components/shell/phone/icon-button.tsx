import type { LucideIcon } from 'lucide-react'
import { cn } from '@/utils/cn'

/** A round 44px icon button, the smallest comfortable to tap. */
export function IconButton({
  icon: Icon,
  label,
  onClick,
  className,
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        'text-fg active:bg-bg-tertiary flex size-11 shrink-0 items-center justify-center rounded-full',
        className,
      )}
    >
      <Icon className="size-[22px]" strokeWidth={1.8} aria-hidden />
    </button>
  )
}
