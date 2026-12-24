import { fileTypes } from '@/core/registries'
import type { FileSystemAdapter } from '@/lib/fs'
import { createFileOfType } from '@/lib/notes/new-files'
import { toast } from '@/stores/toast'

/** Open a new canvas in the notebook `folder`, or in the default folder for null. */
export async function newDrawing(fs: FileSystemAdapter, folder: string | null): Promise<void> {
  try {
    const canvas = fileTypes.get('canvas')
    if (canvas) await createFileOfType(fs, canvas, folder ?? undefined)
  } catch (err) {
    console.error('New canvas failed:', err)
    toast.error('Could not create the canvas')
  }
}
