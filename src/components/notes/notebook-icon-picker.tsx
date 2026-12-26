import { useEffect, useRef, useState } from 'react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { NOTEBOOK_ICONS, readNotebookIcon, writeNotebookIcon } from '@/lib/notes/notebook-config'
import { toast } from '@/stores/toast'
import { cn } from '@/utils/cn'

/** The icons a notebook can have; a tap saves. Loaded with `lazy`, by the sheet or dialog around it. */
export default function NotebookIconPicker({
  folder,
  onClose,
}: {
  folder: string
  onClose: () => void
}) {
  const { vaultFs } = useVaultSession()
  /** Undefined until it is read. */
  const [current, setCurrent] = useState<string | null>()
  const saving = useRef(false)

  useEffect(() => {
    let stale = false
    void readNotebookIcon(vaultFs, folder).then((name) => {
      if (!stale) setCurrent(name)
    })
    return () => {
      stale = true
    }
  }, [vaultFs, folder])

  async function pick(name: string | null) {
    if (saving.current) return
    saving.current = true
    try {
      if (name !== current) await writeNotebookIcon(vaultFs, folder, name)
    } catch (err) {
      console.error('Saving the icon failed:', err)
      toast.error('Could not save the icon')
    }
    onClose()
  }

  const choice = (name: string | null) => ({
    type: 'button' as const,
    'aria-pressed': current === name,
    onClick: () => void pick(name),
  })
  const look = (name: string | null) =>
    current === name ? 'bg-accent text-accent-fg' : 'text-fg-secondary hover:bg-bg-hover'

  return (
    <div className="min-h-0 overflow-y-auto">
      <div className="grid grid-cols-6 gap-1">
        {Object.entries(NOTEBOOK_ICONS).map(([name, Icon]) => (
          <button
            key={name}
            {...choice(name)}
            aria-label={name.replace(/-/g, ' ')}
            className={cn('flex h-12 items-center justify-center rounded-xl', look(name))}
          >
            <Icon className="size-[22px]" strokeWidth={1.8} aria-hidden />
          </button>
        ))}
      </div>
      <button {...choice(null)} className={cn('mt-1 h-12 w-full rounded-xl text-sm', look(null))}>
        None
      </button>
    </div>
  )
}
