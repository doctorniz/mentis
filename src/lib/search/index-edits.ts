/**
 * Which paths the index was told about while a reconcile runs. A reconcile
 * works from a listing taken at its start: for a file saved, created, moved or
 * deleted since, the listing is out of date and the index already is not, so
 * the reconcile leaves those paths alone.
 */
const running = new Set<Set<string>>()

export function noteIndexEdits(paths: readonly string[]): void {
  for (const edits of running) for (const path of paths) edits.add(path)
}

/** Collect the paths from now until `stop`. */
export function watchIndexEdits(): { edited: ReadonlySet<string>; stop: () => void } {
  const edited = new Set<string>()
  running.add(edited)
  return { edited, stop: () => running.delete(edited) }
}
