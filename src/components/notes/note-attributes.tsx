import { useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import {
  addTags,
  attributeKind,
  dateText,
  displayText,
  fieldNameError,
  fieldValue,
  readTags,
  tagsPatch,
} from '@/lib/markdown/attributes'
import type { NoteFrontmatter } from '@/types/editor'

/** Applies a change to the note's frontmatter; false when it cannot be taken now. */
type Change = (patch: Record<string, unknown>) => boolean

const inputClass =
  'placeholder:text-fg-muted focus-visible:ring-accent min-w-0 rounded bg-transparent outline-none focus-visible:ring-1'

/** Enter pressed as itself, not to accept an input method's suggestion. */
const isEnter = (e: KeyboardEvent) => e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing

/**
 * The note's frontmatter as a table, in the visual editor only: the source
 * shows the same YAML as text. Tags are the frontmatter's; `#tags` in the body
 * are the text's own and are not listed or changed here (search joins the two).
 */
export function NoteAttributes({
  frontmatter,
  editable,
  onChange,
}: {
  frontmatter: NoteFrontmatter
  /** False when the file's YAML could not be read: nothing here may write over it. */
  editable: boolean
  onChange: Change
}) {
  const tags = readTags(frontmatter.tags)
  return (
    <section aria-label="Attributes" className="text-fg-secondary px-10 pt-3 pb-2 text-sm">
      <dl>
        <Row label="Created">{dateText(frontmatter.created)}</Row>
        <Row label="Modified">{dateText(frontmatter.modified)}</Row>
        <Row label="Tags">
          {tags === null ? (
            displayText(frontmatter.tags)
          ) : (
            <Tags tags={tags} editable={editable} onChange={onChange} />
          )}
        </Row>
        {Object.entries(frontmatter).map(([key, value]) => {
          const kind = attributeKind(key, value)
          if (kind !== 'editable' && kind !== 'display') return null
          return (
            <Row key={key} label={key}>
              {kind === 'editable' && editable ? (
                <FieldInput name={key} value={value as string | number} onChange={onChange} />
              ) : (
                displayText(value)
              )}
            </Row>
          )
        })}
      </dl>
      {editable && <AddField frontmatter={frontmatter} onChange={onChange} />}
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-2 py-1">
      <dt className="text-fg-muted w-24 shrink-0 truncate" title={label}>
        {label}
      </dt>
      <dd className="min-w-0 flex-1 break-words">{children}</dd>
    </div>
  )
}

function Tags({
  tags,
  editable,
  onChange,
}: {
  tags: string[]
  editable: boolean
  onChange: Change
}) {
  const [text, setText] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  function commit(typed: string) {
    const next = addTags(tags, typed)
    if (next.length === tags.length || onChange(tagsPatch(next))) setText('')
    else setText(typed)
  }

  return (
    <div className="flex flex-wrap items-center gap-1">
      {tags.map((tag) => (
        <span
          key={tag}
          className="bg-bg-tertiary inline-flex max-w-full items-center rounded px-1.5 py-0.5 text-xs"
        >
          <span className="truncate">{tag}</span>
          {editable && (
            <button
              type="button"
              aria-label={`Remove tag ${tag}`}
              onClick={(e) => {
                const removed = onChange(tagsPatch(tags.filter((t) => t !== tag)))
                // From the keyboard, focus would be lost with the button.
                if (removed && e.detail === 0) inputRef.current?.focus()
              }}
              className="text-fg-muted hover:text-fg focus-visible:ring-accent -my-1 -mr-1 inline-flex size-6 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-1"
            >
              <X className="size-3" aria-hidden />
            </button>
          )}
        </span>
      ))}
      {editable && (
        <input
          ref={inputRef}
          value={text}
          // A comma ends a tag. Read from the text, as phone keyboards name no key.
          onChange={(e) =>
            e.target.value.includes(',') ? commit(e.target.value) : setText(e.target.value)
          }
          onBlur={() => commit(text)}
          onKeyDown={(e) => {
            if (isEnter(e)) {
              e.preventDefault()
              commit(text)
            } else if (e.key === 'Escape' && text) {
              e.preventDefault()
              setText('')
            }
          }}
          aria-label="New tag"
          placeholder="Add tag"
          className={`${inputClass} w-24 flex-1`}
        />
      )}
    </div>
  )
}

/** One text or number field. Clearing it removes the field. */
function FieldInput({
  name,
  value,
  onChange,
}: {
  name: string
  value: string | number
  onChange: Change
}) {
  /** What is typed and not committed; null shows the note's own value. */
  const [draft, setDraft] = useState<string | null>(null)

  function commit() {
    if (draft === null) return
    const next = draft && draft === String(value) ? value : fieldValue(draft, value)
    if (next === value || onChange({ [name]: next })) setDraft(null)
  }

  const props = {
    value: draft ?? String(value),
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: commit,
    onKeyDown: (e: KeyboardEvent) => {
      if (isEnter(e)) {
        e.preventDefault()
        commit()
      } else if (e.key === 'Escape' && draft !== null) {
        e.preventDefault()
        setDraft(null)
      }
    },
    'aria-label': `Value for ${name}`,
    className: `${inputClass} w-full`,
  }
  // An input would drop the line breaks. Shift+Enter adds one.
  return String(value).includes('\n') ? <textarea rows={3} {...props} /> : <input {...props} />
}

function AddField({ frontmatter, onChange }: { frontmatter: NoteFrontmatter; onChange: Change }) {
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const valueRef = useRef<HTMLInputElement>(null)

  /** Adds the field once it has a name and a value; true when it did. */
  function commit(): boolean {
    const key = name.trim()
    const next = fieldValue(value)
    const problem = key || next !== undefined ? fieldNameError(key, frontmatter) : null
    setError(problem)
    if (problem || next === undefined || !onChange({ [key]: next })) return false
    setName('')
    setValue('')
    return true
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (isEnter(e)) {
      e.preventDefault()
      if (commit()) nameRef.current?.focus()
      else if (!value.trim() && !fieldNameError(name.trim(), frontmatter)) valueRef.current?.focus()
    } else if (e.key === 'Escape' && e.currentTarget.value) {
      e.preventDefault()
      if (e.currentTarget === nameRef.current) setName('')
      else setValue('')
      setError(null)
    }
  }

  return (
    <div
      onBlur={(e: FocusEvent<HTMLDivElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget)) commit()
      }}
    >
      <div className="flex gap-2 py-1">
        <input
          ref={nameRef}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError(null)
          }}
          onKeyDown={onKeyDown}
          aria-label="Field name"
          aria-invalid={error !== null}
          aria-describedby={error ? 'note-attributes-error' : undefined}
          placeholder="Add field"
          autoCapitalize="none"
          className={`${inputClass} w-24 shrink-0`}
        />
        <input
          ref={valueRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label="Field value"
          placeholder="Value"
          className={`${inputClass} flex-1`}
        />
      </div>
      {error && (
        <p id="note-attributes-error" role="alert" className="text-danger text-xs">
          {error}
        </p>
      )}
    </div>
  )
}
