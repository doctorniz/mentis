import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet } from './sheet'

/** Asks for one name. `onSubmit` throws an Error to say why a name will not do. */
export function NameSheet({
  title,
  initial = '',
  confirmLabel,
  onSubmit,
  onClose,
}: {
  title: string
  initial?: string
  confirmLabel: string
  onSubmit: (name: string) => Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  async function submit() {
    if (busy || !name.trim()) return
    setBusy(true)
    setError(null)
    try {
      await onSubmit(name.trim())
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work')
      setBusy(false)
    }
  }

  return (
    <Sheet title={title} showTitle onClose={onClose}>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <input
          ref={inputRef}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError(null)
          }}
          aria-label="Name"
          aria-invalid={error !== null}
          placeholder="Name"
          autoComplete="off"
          className="bg-bg-tertiary placeholder:text-fg-tertiary h-[52px] min-w-0 flex-1 rounded-[26px] px-5 text-base outline-none"
        />
        <Button
          type="submit"
          className="h-[52px] rounded-[26px] px-5"
          disabled={busy || !name.trim()}
        >
          {confirmLabel}
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-danger px-1.5 pt-2 text-sm">
          {error}
        </p>
      )}
    </Sheet>
  )
}
