/**
 * Dropbox ignores case in names and may report a folder's in another one, so its
 * `todo.md` can be `Todo.md` here. Sync knows each file by its name here.
 */

/** The names inside a folder of the vault; '' is the vault itself. */
type ListFolder = (folder: string) => Promise<string[]>

/** Whether Dropbox takes two paths for the same file. */
export const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * Spells a path the way it is spelled here, part by part. A part with no match keeps
 * the spelling it came with, and later paths follow it.
 */
export function localNames(list: ListFolder): (path: string) => Promise<string> {
  const folders = new Map<string, Promise<Map<string, string[]>>>()
  const namesIn = (folder: string) => {
    let names = folders.get(folder)
    if (!names) {
      names = list(folder)
        .catch(() => [])
        .then((all) => {
          const byName = new Map<string, string[]>()
          for (const name of all) {
            const key = name.toLowerCase()
            byName.set(key, [...(byName.get(key) ?? []), name])
          }
          return byName
        })
      folders.set(folder, names)
    }
    return names
  }
  return async (path) => {
    let at = ''
    for (const part of path.split('/')) {
      const names = await namesIn(at)
      const found = names.get(part.toLowerCase())
      if (!found) names.set(part.toLowerCase(), [part])
      const name = !found || found.includes(part) ? part : found[0]
      at = at ? `${at}/${name}` : name
    }
    return at
  }
}

/** `ListFolder` for a vault holding just these files. */
export function foldersOf(files: Iterable<string>): ListFolder {
  const folders = new Map<string, Set<string>>()
  for (const file of files) {
    let at = ''
    for (const part of file.split('/')) {
      const names = folders.get(at) ?? new Set()
      folders.set(at, names.add(part))
      at = at ? `${at}/${part}` : part
    }
  }
  return async (folder) => [...(folders.get(folder) ?? [])]
}
