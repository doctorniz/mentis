import { Camera, Paperclip } from 'lucide-react'
import type {
  CaptureContext,
  CaptureDestination,
  ParseResult,
  WriteResult,
} from '@/core/registries/capture'
import { pickFiles } from '@/lib/browser/pick-files'

const none = (input: string): ParseResult => ({ values: {}, matchedSpans: [], residual: input })

/** The desktop capture overlay is its own window: files go in through the main one. */
const inMainWindow = () =>
  typeof location === 'undefined' || !location.pathname.endsWith('/capture.html')

/** Copies the files picked into the vault and opens a lone one. */
async function importPicked(
  { vaultFs }: CaptureContext,
  input: Parameters<typeof pickFiles>[0],
): Promise<WriteResult | null> {
  const files = await pickFiles(input)
  if (!files.length) return null
  const { importFilesIntoVault } = await import('@/lib/notes/new-files')
  return (await importFilesIntoVault(vaultFs, files)) ? {} : null
}

const file: CaptureDestination = {
  id: 'file',
  sigil: '/file',
  aliases: ['/import', '/attach'],
  label: 'File',
  icon: Paperclip,
  hint: 'Add a file from this device',
  immediate: true,
  parseNow: none,
  parse: async (input) => none(input),
  write: async () => null,
  pick: (ctx) => importPicked(ctx, { multiple: true }),
  enabled: inMainWindow,
}

const photo: CaptureDestination = {
  id: 'photo',
  sigil: '/photo',
  aliases: ['/camera', '/picture'],
  label: 'Photo',
  icon: Camera,
  hint: 'Take a photo',
  immediate: true,
  parseNow: none,
  parse: async (input) => none(input),
  write: async () => null,
  pick: (ctx) => importPicked(ctx, { accept: 'image/*', capture: 'environment' }),
  enabled: inMainWindow,
}

export default [file, photo]
