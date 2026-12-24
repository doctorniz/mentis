import { pickFiles } from '@/lib/browser/pick-files'
import type { FileSystemAdapter } from '@/lib/fs'
import { toast } from '@/stores/toast'

/**
 * Take a photo, or choose one, and save it to the notebook `folder`, or to
 * Thoughts for null. Call it straight from the tap (see `pickFiles`).
 */
export async function addPhoto(
  fs: FileSystemAdapter,
  folder: string | null,
  from: 'camera' | 'library' = 'camera',
): Promise<void> {
  try {
    const [file] = await pickFiles({
      accept: 'image/*',
      capture: from === 'camera' ? 'environment' : undefined,
    })
    if (!file) return
    const { savePhoto } = await import('@/lib/notes/media-notes')
    await savePhoto(fs, folder, file)
  } catch (err) {
    console.error('Adding a photo failed:', err)
    toast.error('Could not add the photo')
  }
}
