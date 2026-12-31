import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { BUTTON_CLS, INPUT_CLS, Toggle } from '@/components/settings/fields'
import { baseUrlError, newProviderId, providerNameError } from '@/lib/chat/custom-providers'
import { notifyChatKeyChanged, setChatKey } from '@/lib/chat/key-store'
import type { ChatProviderInstance, ChatSettings } from '@/types/chat'
import { cn } from '@/utils/cn'

/** A provider's setting: its label beside the control, or above it on a phone. */
export function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
      <span className="text-fg-secondary pt-1.5 text-xs">{label}</span>
      <div className="w-full min-w-0 md:w-64">{children}</div>
    </div>
  )
}

function FieldError({ children }: { children: string | null }) {
  return (
    children && (
      <p role="alert" className="text-danger mt-1 text-[11px] leading-snug">
        {children}
      </p>
    )
  )
}

/**
 * Name, address and key rule of an added provider. A name or address is saved
 * as it is typed, but only while it is a valid one.
 */
export function CustomProviderFields({
  instance,
  added,
  onChange,
  onAddressDone,
}: {
  instance: ChatProviderInstance
  added: readonly ChatProviderInstance[] | undefined
  onChange: (patch: Partial<ChatProviderInstance>) => void
  /** The address is no longer being typed. */
  onAddressDone: () => void
}) {
  const [name, setName] = useState(instance.name)
  const [url, setUrl] = useState(instance.baseUrl)
  // Sync may bring another device's edits.
  useEffect(
    () => setName((typed) => (typed.trim() === instance.name ? typed : instance.name)),
    [instance.name],
  )
  useEffect(
    () => setUrl((typed) => (typed.trim() === instance.baseUrl ? typed : instance.baseUrl)),
    [instance.baseUrl],
  )
  const nameError = providerNameError(name, added, instance.id)
  const urlError = baseUrlError(url)

  return (
    <>
      <FieldRow label="Name">
        <input
          aria-label={`${instance.name} name`}
          aria-invalid={!!nameError}
          value={name}
          onChange={(e) => {
            const next = e.target.value
            setName(next)
            if (!providerNameError(next, added, instance.id)) onChange({ name: next.trim() })
          }}
          className={cn(INPUT_CLS, 'w-full')}
        />
        <FieldError>{nameError}</FieldError>
      </FieldRow>
      <FieldRow label="Base URL">
        <input
          aria-label={`${instance.name} address`}
          aria-invalid={!!urlError}
          value={url}
          onChange={(e) => {
            const next = e.target.value
            setUrl(next)
            if (!baseUrlError(next)) onChange({ baseUrl: next.trim() })
          }}
          onBlur={onAddressDone}
          className={cn(INPUT_CLS, 'w-full')}
          spellCheck={false}
        />
        <FieldError>{urlError}</FieldError>
      </FieldRow>
      <FieldRow label="API key required">
        <Toggle
          label={`${instance.name} API key required`}
          checked={instance.keyRequired}
          onChange={(keyRequired) => onChange({ keyRequired })}
        />
      </FieldRow>
    </>
  )
}

/** The form behind Add provider. The key, if given, is saved on this device before the provider is added. */
export function AddProviderForm({
  chat,
  onAdd,
  onCancel,
}: {
  chat: ChatSettings
  onAdd: (instance: ChatProviderInstance) => void
  onCancel: () => void
}) {
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  // Until it is set by hand, a server without https is taken to be a local one with no key.
  const [required, setRequired] = useState<boolean | null>(null)
  const keyRequired = required ?? !/^http:/i.test(url.trim())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const wrong = providerNameError(name, chat.providers) ?? baseUrlError(url)
    setError(wrong)
    if (wrong || busy) return
    setBusy(true)
    const id = newProviderId()
    try {
      if (key.trim()) {
        await setChatKey(id, { apiKey: key.trim() })
        notifyChatKeyChanged()
      }
      onAdd({ id, name: name.trim(), baseUrl: url.trim(), keyRequired })
    } catch {
      setError('Could not save the key on this device.')
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      noValidate
      aria-label="Add provider"
      className="space-y-3 py-3"
    >
      <p className="text-fg-muted text-xs leading-relaxed">
        Any OpenAI-compatible server. The address is used exactly as typed, so include /v1 if it has
        one. The key stays on this device.
      </p>
      <FieldRow label="Name">
        <input
          autoFocus
          aria-label="Provider name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={cn(INPUT_CLS, 'w-full')}
        />
      </FieldRow>
      <FieldRow label="Base URL">
        <input
          aria-label="Provider address"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com/v1"
          className={cn(INPUT_CLS, 'w-full')}
          inputMode="url"
          autoCapitalize="none"
          spellCheck={false}
        />
      </FieldRow>
      <FieldRow label="API key required">
        <Toggle label="API key required" checked={keyRequired} onChange={setRequired} />
      </FieldRow>
      <FieldRow label="API key">
        <input
          aria-label="Provider API key"
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          className={cn(INPUT_CLS, 'w-full')}
          autoComplete="off"
          spellCheck={false}
        />
      </FieldRow>
      <FieldError>{error}</FieldError>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={BUTTON_CLS}>
          Cancel
        </button>
        <button type="submit" disabled={busy} className={BUTTON_CLS}>
          Add
        </button>
      </div>
    </form>
  )
}
