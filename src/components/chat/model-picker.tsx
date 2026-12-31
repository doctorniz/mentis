import { ChevronDown } from 'lucide-react'

import { useVaultSession } from '@/contexts/vault-fs-context'
import { choosePick } from '@/lib/chat/choose-pick'
import { groupPicks, parsePickValue, pickValue } from '@/lib/chat/picks'
import type { ChatSettings } from '@/types/chat'
import { cn } from '@/utils/cn'

interface ModelPickerProps {
  settings: ChatSettings
  disabled?: boolean
  className?: string
}

/** The models chosen in Settings, as a `<select>`'s options, grouped by provider. */
export function PickOptions({ settings }: { settings: ChatSettings }) {
  return groupPicks(settings).map(({ id, label, picks }) => (
    <optgroup key={id} label={label}>
      {picks.map((p) => (
        <option key={p.model} value={pickValue(p)}>
          {p.model}
        </option>
      ))}
    </optgroup>
  ))
}

/** The models chosen in Settings. Choosing one switches chat to it. */
export function ModelPicker({ settings, disabled, className }: ModelPickerProps) {
  const { vaultFs } = useVaultSession()

  if (settings.picks.length === 0) return null
  const value = settings.provider
    ? pickValue({ provider: settings.provider, model: settings.model })
    : ''

  return (
    <div className={cn('relative min-w-0', className)}>
      <select
        aria-label="Model"
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const pick = parsePickValue(e.target.value)
          if (pick) void choosePick(vaultFs, pick)
        }}
        className="text-fg-secondary hover:bg-bg-hover border-border w-full max-w-full appearance-none truncate rounded-lg border bg-transparent py-1.5 pr-7 pl-2 font-sans text-xs outline-none disabled:opacity-40"
      >
        <PickOptions settings={settings} />
      </select>
      <ChevronDown className="text-fg-muted pointer-events-none absolute top-1/2 right-1.5 size-3.5 -translate-y-1/2" />
    </div>
  )
}
