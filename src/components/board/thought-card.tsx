import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Ellipsis, Loader2, Mic, Sparkles, Trash2 } from 'lucide-react'
import { EditorContent, useEditor } from '@tiptap/react'
import { marked } from 'marked'
import { sanitizeHtml } from '@/lib/sanitize-html'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { stripBoardImageMarkdown } from '@/lib/board'
import {
  getBoardEditorExtensions,
  boardMarkdownToJSON,
  boardJSONToMarkdown,
} from '@/lib/editor/board-extensions'
import { findVaultMedia, folderOfFile, mediaToBlobUrl } from '@/core/render/resolve-images'
import { attachmentsDir } from '@/lib/vault/attachments-dir'
import { AudioPlayer } from '@/components/audio/audio-player'
import { IconButton } from '@/components/shell/phone/icon-button'
import { Sheet, SheetRow } from '@/components/shell/phone/sheet'
import type { FileSystemAdapter } from '@/lib/fs'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/browser/breakpoints'
import { useMediaQuery } from '@/lib/browser/use-media-query'
import { useNoHover } from '@/lib/browser/use-no-hover'
import { useBoardStore } from '@/stores/board'
import { useVaultStore } from '@/stores/vault'
import { THOUGHT_COLORS, type BoardItem, type ThoughtColor } from '@/types/board'
import { cn } from '@/utils/cn'
import { useUiStore } from '@/stores/ui'
import { useEditorStore } from '@/stores/editor'
import { HOME_VIEW } from '@/core/registries'
import { toast } from '@/stores/toast'

const COLOR_CLASSES: Record<ThoughtColor, { bg: string; border: string; dot: string }> = {
  yellow: {
    bg: 'bg-amber-50 dark:bg-amber-900/40',
    border: 'border-amber-200/60 dark:border-amber-800/40',
    dot: 'bg-amber-400',
  },
  blue: {
    bg: 'bg-sky-50 dark:bg-sky-900/40',
    border: 'border-sky-200/60 dark:border-sky-800/40',
    dot: 'bg-sky-400',
  },
  pink: {
    bg: 'bg-pink-50 dark:bg-pink-900/40',
    border: 'border-pink-200/60 dark:border-pink-800/40',
    dot: 'bg-pink-400',
  },
  green: {
    bg: 'bg-emerald-50 dark:bg-emerald-900/40',
    border: 'border-emerald-200/60 dark:border-emerald-800/40',
    dot: 'bg-emerald-400',
  },
  purple: {
    bg: 'bg-violet-50 dark:bg-violet-900/40',
    border: 'border-violet-200/60 dark:border-violet-800/40',
    dot: 'bg-violet-400',
  },
  white: {
    bg: 'bg-white dark:bg-zinc-800',
    border: 'border-zinc-200/60 dark:border-zinc-700/40',
    dot: 'bg-zinc-300 dark:bg-zinc-600',
  },
}

function formatRelativeDate(iso: string): string {
  const d = new Date(iso)
  const now = Date.now()
  const diff = now - d.getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** Strip image references from a body before rendering — ImagePreview handles them separately. */
function bodyWithoutImages(body: string): string {
  return body
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function ReadContent({ body }: { body: string }) {
  const displayBody = useMemo(() => bodyWithoutImages(body), [body])
  const html = useMemo(() => {
    try {
      return sanitizeHtml(
        marked.parse(displayBody, { async: false, gfm: true, breaks: true }) as string,
      )
    } catch {
      return ''
    }
  }, [displayBody])

  if (!displayBody) return null

  return (
    <div
      className="board-card-prose text-fg text-sm leading-relaxed"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

/** The last save an editor started: a delete waits for it, so that Undo brings back what was typed. */
let lastSave: Promise<void> = Promise.resolve()

function EditContent({ item, onDone }: { item: BoardItem; onDone: () => void }) {
  const { vaultFs } = useVaultSession()
  const updateItem = useBoardStore((s) => s.updateItem)
  const extensions = useMemo(() => getBoardEditorExtensions(), [])
  const doneRef = useRef(onDone)
  doneRef.current = onDone

  // Strip image references before loading — board extensions have no Image node so generateJSON
  // would silently drop them, permanently deleting the image reference from the file.
  const { stripped, imageLines } = useMemo(() => stripBoardImageMarkdown(item.body), [item.body])
  const initialContent = useMemo(() => boardMarkdownToJSON(stripped), [stripped])

  const editor = useEditor({
    immediatelyRender: false,
    extensions,
    content: initialContent,
    editorProps: {
      attributes: { class: 'ProseMirror board-editor outline-none text-sm leading-relaxed' },
      handleKeyDown: (_view, event) => {
        if (event.key === 'Escape') {
          doneRef.current()
          return true
        }
        return false
      },
    },
  })

  // The editor is made after the first render (immediatelyRender: false), so
  // focus it once it exists: a new thought is ready to type into.
  const focused = useRef(false)
  useEffect(() => {
    if (!editor || focused.current) return
    const id = window.setTimeout(() => {
      if (editor.isDestroyed) return
      focused.current = true
      editor.commands.focus('end', { scrollIntoView: true })
    }, 0)
    return () => window.clearTimeout(id)
  }, [editor])

  const save = useCallback(() => {
    if (!editor || editor.isDestroyed) return
    const markdown = boardJSONToMarkdown(editor.getJSON())

    // Sync image alt text with the new H1 title so the label stays consistent
    const h1 = /^#\s+(.+)$/m.exec(markdown)
    const newTitle = h1 ? h1[1].trim() : null
    const updatedImageLines = imageLines.map((line) =>
      newTitle ? line.replace(/!\[[^\]]*\](\([^)]+\))/, `![${newTitle}]$1`) : line,
    )

    const parts = [markdown, ...updatedImageLines].filter(Boolean)
    lastSave = updateItem(vaultFs, item.path, parts.length ? `\n${parts.join('\n\n')}\n` : '\n')
  }, [editor, vaultFs, item.path, updateItem, imageLines])

  const handleBlur = useCallback(
    (e: React.FocusEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget)) {
        save()
        doneRef.current()
      }
    },
    [save],
  )

  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    return () => {
      saveRef.current()
    }
  }, [])

  return (
    <div onBlur={handleBlur}>
      <EditorContent editor={editor} />
    </div>
  )
}

/** Image card with a blob URL loaded from the vault FS. */
function ImagePreview({
  vaultPath,
  noteDir,
  alt,
}: {
  vaultPath: string
  noteDir: string
  alt: string
}) {
  const { vaultFs } = useVaultSession()
  const assetsDir = useVaultStore((s) => attachmentsDir(s.config))
  const [blobUrl, setBlobUrl] = useState<string | null>(null)

  useEffect(() => {
    let url: string | null = null
    mediaToBlobUrl(vaultFs, vaultPath, noteDir, assetsDir)
      .then((u) => {
        url = u
        setBlobUrl(u)
      })
      .catch(() => {
        /* ignore missing file */
      })
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultPath, noteDir, assetsDir])

  if (!blobUrl) return null

  return (
    <div className="-mx-4 -mt-4 mb-3 overflow-hidden rounded-t-xl">
      {/* Local vault blob URL — not a remote asset next/image can optimize; static export has no image loader anyway. */}
      <img src={blobUrl} alt={alt} className="h-auto w-full object-cover" loading="lazy" />
    </div>
  )
}

/** Extract the first `![alt](path)` from a markdown body — vault-relative paths only. */
function parseImageFromBody(body: string): { alt: string; vaultPath: string } | null {
  const match = /!\[([^\]]*)\]\(([^)]+)\)/.exec(body)
  if (!match) return null
  const [, alt, src] = match
  if (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('blob:'))
    return null
  return { alt, vaultPath: src }
}

/** Audio player for board audio thoughts. */
function AudioPreview({
  audioPath,
  noteDir,
  duration,
}: {
  audioPath: string
  noteDir: string
  duration: number | null
}) {
  const { vaultFs } = useVaultSession()
  const assetsDir = useVaultStore((s) => attachmentsDir(s.config))
  const [blobUrl, setBlobUrl] = useState<string | null>(null)

  useEffect(() => {
    let url: string | null = null
    mediaToBlobUrl(vaultFs, audioPath, noteDir, assetsDir)
      .then((u) => {
        url = u
        setBlobUrl(u)
      })
      .catch(() => {
        /* ignore missing file */
      })
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioPath, noteDir, assetsDir])

  if (!blobUrl) return null

  return (
    <div className="mb-1" onClick={(e) => e.stopPropagation()}>
      <AudioPlayer src={blobUrl} duration={duration ?? undefined} compact />
    </div>
  )
}

function TranscribeButton({ item }: { item: BoardItem }) {
  const { vaultFs } = useVaultSession()
  const updateItemMeta = useBoardStore((s) => s.updateItemMeta)
  const [transcribing, setTranscribing] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)

  useEffect(() => {
    function handler(e: Event) {
      const detail = (e as CustomEvent).detail as { status: string; progress?: number }
      if (detail.status === 'progress' && detail.progress != null) {
        setProgress(`${Math.round(detail.progress)}%`)
      } else if (detail.status === 'ready') {
        setProgress(null)
      }
    }
    window.addEventListener('ink:whisper-progress', handler)
    return () => window.removeEventListener('ink:whisper-progress', handler)
  }, [])

  const handleTranscribe = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation()
      if (!item.audioPath || transcribing) return
      setTranscribing(true)
      try {
        const found = await findVaultMedia(
          vaultFs,
          item.audioPath,
          folderOfFile(item.path),
          attachmentsDir(useVaultStore.getState().config),
        )
        const audioBytes = await vaultFs.readFile(found ?? item.audioPath)
        const { transcribeAudio } = await import('@/lib/audio/transcribe')
        const { text } = await transcribeAudio(audioBytes)
        if (text) {
          await updateItemMeta(vaultFs, item.path, { transcript: text })
        }
      } catch (err) {
        console.error('Transcription failed:', err)
      } finally {
        setTranscribing(false)
        setProgress(null)
      }
    },
    [vaultFs, item.audioPath, item.path, transcribing, updateItemMeta],
  )

  return (
    <button
      type="button"
      onClick={handleTranscribe}
      disabled={transcribing}
      className="border-border bg-bg text-fg-secondary hover:bg-bg-hover hover:text-fg mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-60"
    >
      {transcribing ? (
        <>
          <Loader2 className="size-3 animate-spin" />
          {progress ? `Downloading model… ${progress}` : 'Transcribing…'}
        </>
      ) : (
        <>
          <Sparkles className="size-3" />
          Transcribe
        </>
      )}
    </button>
  )
}

/** The colours a thought can have. `large`: a finger's size, for the sheet. */
function ColorDots({
  color,
  onPick,
  large = false,
}: {
  color: ThoughtColor
  onPick: (color: ThoughtColor) => void
  large?: boolean
}) {
  return (
    <div
      role="group"
      aria-label="Color"
      className={cn('flex items-center', large && 'justify-between py-1')}
    >
      {THOUGHT_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onPick(c)}
          aria-label={`${c[0]!.toUpperCase()}${c.slice(1)}`}
          aria-pressed={c === color}
          className={cn('flex items-center justify-center', large ? 'size-11' : 'size-[22px]')}
        >
          <span
            className={cn(
              'rounded-full',
              large ? 'size-7' : 'size-3.5',
              COLOR_CLASSES[c].dot,
              c === color && 'ring-2 ring-current',
            )}
          />
        </button>
      ))}
    </div>
  )
}

/** Every save an editor has started, including the one it makes as it closes. */
async function savesDone() {
  for (let save: Promise<void> | null = null; save !== lastSave; ) {
    save = lastSave
    await save
  }
}

/** Delete a thought and its recording, with an Undo that puts both back. */
async function deleteThought(fs: FileSystemAdapter, item: BoardItem) {
  try {
    await lastSave
    const files = [item.path, ...(item.audioPath ? [item.audioPath] : [])]
    const saved = await Promise.all(
      files.map(async (path) => ({ path, bytes: await fs.readFile(path).catch(() => null) })),
    )
    await useBoardStore.getState().removeItem(fs, item.path)
    toast.withAction('Deleted the thought', {
      label: 'Undo',
      run: () => {
        void (async () => {
          for (const { path, bytes } of saved) {
            if (bytes && !(await fs.exists(path))) await fs.writeFile(path, bytes)
          }
          await useBoardStore.getState().loadBoard(fs)
        })().catch((err: unknown) => {
          console.error('Undo failed:', err)
          toast.error('Could not undo')
        })
      },
    })
  } catch (err) {
    console.error('Deleting the thought failed:', err)
    toast.error('Could not delete the thought')
  }
}

export function ThoughtCard({ item }: { item: BoardItem }) {
  const { vaultFs } = useVaultSession()
  const activeItemPath = useBoardStore((s) => s.activeItemPath)
  const setActiveItem = useBoardStore((s) => s.setActiveItem)
  const moveToVault = useBoardStore((s) => s.moveToVault)
  const updateItemMeta = useBoardStore((s) => s.updateItemMeta)
  const isEditing = activeItemPath === item.path
  const highlighted = useBoardStore((s) => s.highlightPath === item.path)
  const cardRef = useRef<HTMLDivElement>(null)
  const [hovered, setHovered] = useState(false)
  const phone = useMediaQuery(MOBILE_NAV_MEDIA_QUERY)
  const noHover = useNoHover()
  const [menuOpen, setMenuOpen] = useState(false)
  const [coloring, setColoring] = useState(false)

  // Just added from elsewhere: bring it into view and mark it for a moment.
  useEffect(() => {
    if (!highlighted) return
    cardRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    const t = window.setTimeout(() => useBoardStore.getState().setHighlight(null), 2500)
    return () => window.clearTimeout(t)
  }, [highlighted])
  const colors = COLOR_CLASSES[item.color] ?? COLOR_CLASSES.yellow

  const noteDir = folderOfFile(item.path)
  const imageInfo = useMemo(() => parseImageFromBody(item.body), [item.body])

  /** The editor still has focus: leave it now, so what was typed is saved first. */
  const endEdit = () => {
    if (cardRef.current?.contains(document.activeElement)) {
      ;(document.activeElement as HTMLElement).blur()
    }
  }

  const remove = () => {
    endEdit()
    void deleteThought(vaultFs, item)
  }

  const move = () => {
    endEdit()
    void (async () => {
      const newPath = await moveToVault(vaultFs, item.path)
      if (newPath) {
        useEditorStore.getState().setPendingVaultOpenPath(newPath)
        useUiStore.getState().setVaultMode('tree')
        useUiStore.getState().setActiveView(HOME_VIEW)
      } else {
        toast.error('Could not move to vault')
      }
    })()
  }

  const recolor = (color: ThoughtColor) => {
    endEdit()
    setColoring(false)
    // A save writes the whole file: only after it, or one would undo the other.
    void savesDone().then(() => updateItemMeta(vaultFs, item.path, { color }))
  }

  const isEmpty = !item.body.trim() && !item.title

  return (
    <>
      <div
        ref={cardRef}
        data-highlighted={highlighted || undefined}
        className={cn(
          'group relative mb-3 break-inside-avoid overflow-hidden transition-all duration-200',
          colors.bg,
          // On a phone, flat as Home's cards.
          phone ? 'rounded-3xl' : ['rounded-xl border', colors.border],
          isEditing
            ? ['ring-accent/30 ring-1', !phone && 'shadow-md']
            : !phone && 'shadow-sm hover:-translate-y-0.5 hover:shadow-md',
          highlighted && ['ring-accent ring-2', !phone && 'shadow-md'],
        )}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => {
          setHovered(false)
          setColoring(false)
        }}
        onClick={() => {
          if (!isEditing) setActiveItem(item.path)
        }}
      >
        {/* Image always visible — even in edit mode — so it cannot be lost */}
        {imageInfo && (
          <ImagePreview vaultPath={imageInfo.vaultPath} noteDir={noteDir} alt={imageInfo.alt} />
        )}

        <div className="p-4">
          {/* Audio player for audio thoughts */}
          {item.type === 'audio' && item.audioPath && (
            <div className="mb-2">
              <div className="mb-1.5 flex items-center gap-1.5">
                <Mic className="text-fg-muted size-3" />
                <span className="text-fg-muted text-[10px] font-medium tracking-wider uppercase">
                  Voice Note
                </span>
              </div>
              <AudioPreview
                audioPath={item.audioPath}
                noteDir={noteDir}
                duration={item.audioDuration}
              />
            </div>
          )}

          {/* Transcript for audio thoughts */}
          {item.type === 'audio' && item.transcript && (
            <div className="bg-fg/[0.03] mb-2 rounded-lg px-2.5 py-2">
              <p className="text-fg-secondary text-xs leading-relaxed">{item.transcript}</p>
            </div>
          )}

          {/* Transcribe button for audio thoughts without transcript */}
          {item.type === 'audio' && item.audioPath && !item.transcript && (
            <TranscribeButton item={item} />
          )}

          {isEditing ? (
            <EditContent item={item} onDone={() => setActiveItem(null)} />
          ) : (
            <div className={cn('cursor-pointer', isEmpty && !item.audioPath && 'min-h-[3rem]')}>
              <ReadContent body={item.body} />
              {isEmpty && !item.audioPath && (
                <p className="text-fg-tertiary text-sm italic">Empty thought</p>
              )}
            </div>
          )}

          <div className="mt-2 flex items-center justify-between">
            <span className="text-fg-tertiary text-[10px] select-none">
              {formatRelativeDate(item.modified)}
            </span>
            {/* Pressing one must not end the edit yet: the card would resize under the pointer. */}
            {noHover ? (
              <span
                className="-my-1 -mr-1"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => e.stopPropagation()}
              >
                <IconButton
                  icon={Ellipsis}
                  label="Thought options"
                  onClick={() => {
                    endEdit()
                    setMenuOpen(true)
                  }}
                  className="text-fg-tertiary"
                />
              </span>
            ) : hovered || isEditing ? (
              <div
                className="flex items-center gap-0.5"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => e.stopPropagation()}
              >
                {coloring && <ColorDots color={item.color} onPick={recolor} />}
                <button
                  type="button"
                  onClick={() => setColoring((on) => !on)}
                  className="text-fg-tertiary hover:text-accent hover:bg-accent/10 rounded-md p-1 transition-colors"
                  aria-label="Change color"
                  aria-expanded={coloring}
                  title="Change color"
                >
                  <span className={cn('block size-3.5 rounded-full', colors.dot)} />
                </button>
                <button
                  type="button"
                  onClick={move}
                  className="text-fg-tertiary hover:text-accent hover:bg-accent/10 rounded-md p-1 transition-colors"
                  aria-label="Move to Vault"
                  title="Move to Vault"
                >
                  <ArrowUpRight className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={remove}
                  className="text-fg-tertiary hover:text-danger hover:bg-danger/10 rounded-md p-1 transition-colors"
                  aria-label="Delete thought"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {menuOpen && (
        <Sheet title={item.title || 'Thought'} showTitle onClose={() => setMenuOpen(false)}>
          <ColorDots
            large
            color={item.color}
            onPick={(color) => {
              setMenuOpen(false)
              recolor(color)
            }}
          />
          <SheetRow
            icon={ArrowUpRight}
            label="Move to Vault"
            onClick={() => {
              setMenuOpen(false)
              move()
            }}
          />
          <SheetRow
            icon={Trash2}
            label="Delete"
            danger
            onClick={() => {
              setMenuOpen(false)
              remove()
            }}
          />
        </Sheet>
      )}
    </>
  )
}
