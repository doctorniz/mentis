/**
 * A file was rewritten from outside its editor (sync brought a newer version, a
 * task was ticked in the Tasks view, a reminder's Done). An open editor with
 * nothing unsaved reloads it.
 */
export const NOTE_WRITTEN_EVENT = 'ink:note-written'

export interface NoteWritten {
  path: string
  /** What was written, when the writer has it: an editor then need not read the file. */
  text?: string
}

export function announceNoteWritten(path: string, text?: string): void {
  const detail: NoteWritten = { path, text }
  window.dispatchEvent(new CustomEvent(NOTE_WRITTEN_EVENT, { detail }))
}
