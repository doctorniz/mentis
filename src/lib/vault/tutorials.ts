import { TUTORIALS_DIR } from '@/lib/vault'

/**
 * The Tutorials notebook a new vault starts with: one numbered note a feature,
 * from the Markdown files in `tutorials/`. Loaded only when a vault is made or
 * synced. The notes hold nothing that differs between vaults, so two new vaults
 * have the same bytes and sync sees no change between them.
 */

const sources = import.meta.glob<string>('./tutorials/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** Each note's text by its path in the vault. A Windows checkout has CRLF; vaults get LF. */
export const TUTORIALS: ReadonlyMap<string, string> = new Map(
  Object.entries(sources).map(([file, text]) => [
    file.replace('./tutorials', TUTORIALS_DIR),
    text.replace(/\r\n/g, '\n'),
  ]),
)

/** Whether `text` is the tutorial at `path` exactly as a new vault wrote it. */
export function isUntouchedTutorial(path: string, text: string): boolean {
  return TUTORIALS.get(path) === text
}
