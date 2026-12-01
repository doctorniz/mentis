import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { selectOnFocus } from '@/lib/browser/select-on-focus'
import { fileTypes } from '@/core/registries'

/** The name without its type's whole suffix (`plan.kan.md` → `plan`), else without its last extension. */
function stemOf(path: string): string {
  const name = path.split('/').pop() ?? path
  const suffix = fileTypes.matchedSuffix(path)
  if (suffix && name.length > suffix.length) return name.slice(0, name.length - suffix.length)
  return name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name
}

export function InlineFileTitle({
  path,
  autoFocus = false,
  onFocused,
  onRename,
}: {
  path: string
  autoFocus?: boolean
  onFocused?: () => void
  onRename: (oldPath: string, newName: string) => void
}) {
  const stem = stemOf(path)
  const [value, setValue] = useState(stem)
  const pathRef = useRef(path)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    pathRef.current = path
    setValue(stemOf(path))
  }, [path])

  useEffect(() => {
    if (!autoFocus) return
    const t = window.setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
      onFocused?.()
    }, 120)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus])

  function commit() {
    const trimmed = value.trim()
    if (!trimmed) {
      setValue(stem)
      return
    }
    if (trimmed !== stem) onRename(pathRef.current, trimmed)
  }

  return (
    <input
      ref={inputRef}
      type="text"
      value={value}
      onChange={(e: ChangeEvent<HTMLInputElement>) =>
        setValue(e.target.value.replace(/[/\\:*?"<>|]/g, ''))
      }
      onBlur={(e) => {
        selectOnFocus.onBlur(e)
        commit()
      }}
      onFocus={selectOnFocus.onFocus}
      onMouseUp={selectOnFocus.onMouseUp}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          ;(e.target as HTMLInputElement).blur()
        }
        if (e.key === 'Escape') {
          setValue(stem)
          ;(e.target as HTMLInputElement).blur()
        }
      }}
      aria-label="File title"
      className="text-fg placeholder:text-fg-muted min-w-0 flex-1 border-none bg-transparent text-lg leading-tight font-bold tracking-tight outline-none"
      placeholder="Untitled"
    />
  )
}
