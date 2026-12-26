import {
  Baby,
  Book,
  Briefcase,
  Calendar,
  Camera,
  Car,
  Code,
  Dumbbell,
  FlaskConical,
  Folder,
  GraduationCap,
  HeartPulse,
  House,
  Leaf,
  Lightbulb,
  Map as MapIcon,
  Music,
  Palette,
  PawPrint,
  Plane,
  ShoppingCart,
  Star,
  Utensils,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import type { FileSystemAdapter } from '@/lib/fs'

/**
 * A folder's `_config.md`: YAML frontmatter, of which only `icon` is used so
 * far. The file syncs like any other and is listed nowhere (`isFolderConfig`).
 * Loaded with `import()`, so neither it nor the icons are part of startup.
 */

/** The icons a notebook can have, by Lucide name: what the picker offers and what a file may say. */
export const NOTEBOOK_ICONS: Readonly<Record<string, LucideIcon>> = {
  book: Book,
  briefcase: Briefcase,
  house: House,
  'heart-pulse': HeartPulse,
  wallet: Wallet,
  plane: Plane,
  music: Music,
  code: Code,
  'graduation-cap': GraduationCap,
  'shopping-cart': ShoppingCart,
  dumbbell: Dumbbell,
  leaf: Leaf,
  star: Star,
  lightbulb: Lightbulb,
  calendar: Calendar,
  camera: Camera,
  map: MapIcon,
  utensils: Utensils,
  car: Car,
  baby: Baby,
  'paw-print': PawPrint,
  'flask-conical': FlaskConical,
  palette: Palette,
  folder: Folder,
}

const configPath = (folder: string) => `${folder}/_config.md`

interface FolderConfig {
  keys: Record<string, unknown>
  body: string
}

/** Frontmatter that cannot be read is kept as text, so writing never loses it. */
async function parseConfig(path: string, raw: string): Promise<FolderConfig> {
  // The parser is only needed for a folder that has the file.
  const { parseNote } = await import('@/lib/markdown/parse')
  try {
    const { frontmatter, content } = parseNote(path, raw)
    if (Object.prototype.toString.call(frontmatter) === '[object Object]') {
      return { keys: { ...frontmatter }, body: content }
    }
  } catch {
    // Not YAML.
  }
  return { keys: {}, body: raw }
}

/** The name of a folder's icon, or null when it has none the app knows. */
export async function readNotebookIcon(
  fs: FileSystemAdapter,
  folder: string,
): Promise<string | null> {
  try {
    const path = configPath(folder)
    const { icon } = (await parseConfig(path, await fs.readTextFile(path))).keys
    return typeof icon === 'string' && Object.hasOwn(NOTEBOOK_ICONS, icon) ? icon : null
  } catch {
    return null
  }
}

/** Written beside the file, then put in its place, so a crash leaves one or the other whole. */
async function replaceFile(fs: FileSystemAdapter, path: string, text: string): Promise<void> {
  const temp = `${path}.tmp`
  await fs.writeTextFile(temp, text)
  try {
    try {
      await fs.rename(temp, path)
    } catch {
      await fs.remove(path).catch(() => undefined)
      await fs.rename(temp, path)
    }
  } catch (err) {
    await fs.remove(temp).catch(() => undefined)
    throw err
  }
}

/** Give a folder an icon, or none (null). Everything else in the file is kept; an empty file goes. */
export async function writeNotebookIcon(
  fs: FileSystemAdapter,
  folder: string,
  name: string | null,
): Promise<void> {
  const path = configPath(folder)
  const raw = (await fs.exists(path)) ? await fs.readTextFile(path) : null
  if (raw === null && name === null) return
  const { keys, body } = await parseConfig(path, raw ?? '')
  if (name === null) delete keys.icon
  else keys.icon = name

  if (Object.keys(keys).length > 0) {
    const { default: matter } = await import('gray-matter')
    const text = matter.stringify(body, keys)
    // With no body there is nothing to set apart with a blank line.
    await replaceFile(fs, path, body.trim() ? text : `${text.trimEnd()}\n`)
  } else if (body.trim()) {
    await replaceFile(fs, path, body)
  } else {
    await fs.remove(path)
  }
  window.dispatchEvent(new CustomEvent('ink:vault-changed'))
}
