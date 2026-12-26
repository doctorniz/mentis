import { encodeMediaSrc, mediaSrc, noteAttachmentsDir } from '@/core/render/resolve-images'
import type { FileSystemAdapter } from '@/lib/fs'
import { saveAsset, saveRecording } from '@/lib/notes/assets'
import { join, openVaultFile } from '@/lib/notes/file-actions'
import { allocateUniqueFilePath } from '@/lib/notes/new-note'
import { reindexFilePath } from '@/lib/search/build-vault-index'
import { useBoardStore } from '@/stores/board'
import { toast } from '@/stores/toast'
import { useUiStore } from '@/stores/ui'
import { useVaultStore } from '@/stores/vault'

/**
 * Photos and voice notes from the phone's bottom bar. Each is a note: in the
 * notebook on screen (`folder`, '' for the vault's root), or without one
 * (null), or if it is gone by then, a thought. Both say where it went, and throw if it was not saved.
 */

const attachmentsFor = (folder: string) =>
  noteAttachmentsDir(folder, useVaultStore.getState().config)

const pad = (n: number) => String(n).padStart(2, '0')

/** "Photo 2026-12-25 14.30": a title that is a file name on every system. */
export function mediaNoteTitle(kind: string, now = new Date()): string {
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  return `${kind} ${day} ${pad(now.getHours())}.${pad(now.getMinutes())}`
}

/** The notebook may have been renamed or deleted while the camera or recorder was open. */
async function stillThere(fs: FileSystemAdapter, folder: string | null): Promise<string | null> {
  return folder && !(await fs.exists(folder)) ? null : folder
}

async function writeNote(
  fs: FileSystemAdapter,
  folder: string,
  title: string,
  meta: Record<string, string | number>,
  body: string,
): Promise<string> {
  const path = await allocateUniqueFilePath(fs, join(folder, `${title}.md`))
  // JSON strings are YAML strings: a path with a colon or a quote stays one value.
  const lines = Object.entries({ title, created: new Date().toISOString(), ...meta }).map(
    ([key, value]) => `${key}: ${JSON.stringify(value)}`,
  )
  await fs.writeTextFile(path, ['---', ...lines, '---', '', body].join('\n'))
  await reindexFilePath(fs, path)
  return path
}

function announce(message: string, open: () => void) {
  window.dispatchEvent(new CustomEvent('ink:vault-changed'))
  toast.withAction(message, { label: 'Open', run: open })
}

/** On Thoughts the new one is pointed out where it is; elsewhere the toast opens it there. */
function announceThought(what: string, path: string) {
  const show = () => useBoardStore.getState().setHighlight(path)
  if (useUiStore.getState().activeView === 'board') {
    window.dispatchEvent(new CustomEvent('ink:vault-changed'))
    return show()
  }
  announce(`${what} saved to Thoughts`, () => {
    show()
    useUiStore.getState().setActiveView('board')
  })
}

export async function savePhoto(
  fs: FileSystemAdapter,
  folder: string | null,
  file: File,
): Promise<void> {
  const notebook = await stillThere(fs, folder)
  // A thought's image goes where a root note's does.
  const noteDir = notebook ?? ''
  const image = await saveAsset(
    fs,
    file.name,
    new Uint8Array(await file.arrayBuffer()),
    attachmentsFor(noteDir),
  )
  const title = mediaNoteTitle('Photo')
  const body = `![${title}](${encodeMediaSrc(mediaSrc(noteDir, image))})`
  if (notebook === null) {
    const item = await useBoardStore.getState().captureThought(fs, `# ${title}\n\n${body}`)
    return announceThought('Photo', item.path)
  }
  const path = await writeNote(fs, notebook, title, {}, `${body}\n`)
  announce('Photo saved', () => void openVaultFile(fs, path))
}

export async function saveVoiceNote(
  fs: FileSystemAdapter,
  folder: string | null,
  bytes: Uint8Array,
  durationMs: number,
  mimeType: string,
): Promise<void> {
  const notebook = await stillThere(fs, folder)
  if (notebook === null) {
    const item = await useBoardStore
      .getState()
      .addAudioThought(fs, bytes, durationMs, undefined, mimeType)
    return announceThought('Voice note', item.path)
  }
  const recording = await saveRecording(fs, bytes, mimeType, attachmentsFor(notebook))
  const path = await writeNote(
    fs,
    notebook,
    mediaNoteTitle('Voice note'),
    {
      type: 'audio',
      audioPath: mediaSrc(notebook, recording),
      audioDuration: Math.round(durationMs / 1000),
    },
    '',
  )
  announce('Voice note saved', () => void openVaultFile(fs, path))
}
