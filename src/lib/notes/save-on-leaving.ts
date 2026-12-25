import { pendingMarkdownSaves } from '@/lib/notes/pending-saves'
import { toast } from '@/stores/toast'

/** Write what an editor being left has not saved yet, where the next to open or delete it can wait. */
export function saveOnLeaving(path: string, write: () => Promise<void>): void {
  const promise = write()
    .catch((e: unknown) => {
      console.error('Save on leaving failed', e)
      toast.error('Could not save before closing')
    })
    .finally(() => {
      if (pendingMarkdownSaves.get(path) === promise) pendingMarkdownSaves.delete(path)
    })
  pendingMarkdownSaves.set(path, promise)
}
