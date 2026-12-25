import { useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { ChevronDown, FileDown, FileText, Image as ImageIcon } from 'lucide-react'
import type { CanvasExportFormat } from '@/lib/canvas/export-canvas'

const ITEM_CLASS =
  'data-[highlighted]:bg-bg-hover flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium outline-none'

/** The drawing's export button: a PNG or a PDF of the whole page. */
export function CanvasExportMenu({
  onExport,
}: {
  onExport: (format: CanvasExportFormat) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)

  async function run(format: CanvasExportFormat) {
    setBusy(true)
    try {
      await onExport(format)
    } finally {
      setBusy(false)
    }
  }

  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          disabled={busy}
          title="Export"
          aria-label="Export"
          className="text-fg-muted hover:text-fg hover:bg-bg-hover ml-auto inline-flex size-8 shrink-0 items-center justify-center gap-0.5 rounded-md transition-colors disabled:opacity-50"
        >
          <FileDown className="size-4" aria-hidden />
          <ChevronDown className="size-3 opacity-70" aria-hidden />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          sideOffset={6}
          align="end"
          className="border-border-strong bg-bg z-50 min-w-[140px] rounded-lg border p-1 shadow-lg"
        >
          <DropdownMenu.Item className={ITEM_CLASS} onSelect={() => void run('png')}>
            <ImageIcon className="size-4 shrink-0 opacity-80" aria-hidden />
            PNG
          </DropdownMenu.Item>
          <DropdownMenu.Item className={ITEM_CLASS} onSelect={() => void run('pdf')}>
            <FileText className="size-4 shrink-0 opacity-80" aria-hidden />
            PDF
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
