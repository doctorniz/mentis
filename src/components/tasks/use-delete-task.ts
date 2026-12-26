import { useCallback } from 'react'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { useTasksStore } from '@/stores/tasks'
import { toast } from '@/stores/toast'
import type { TaskItem } from '@/types/tasks'

/** Delete a task, with an Undo that puts its note back as it was. */
export function useDeleteTask() {
  const { vaultFs } = useVaultSession()
  return useCallback(
    async (item: TaskItem) => {
      const { removeTask, restoreNote } = useTasksStore.getState()
      try {
        const saved = await vaultFs.readTextFile(item.path)
        await removeTask(vaultFs, item)
        toast.withAction(`Deleted “${item.title || 'Untitled'}”`, {
          label: 'Undo',
          run: () => {
            restoreNote(vaultFs, item.path, saved).catch((err: unknown) => {
              console.error('Undo failed:', err)
              toast.error('Could not undo')
            })
          },
        })
      } catch (err) {
        console.error('Deleting the task failed:', err)
        toast.error('Could not delete the task')
      }
    },
    [vaultFs],
  )
}
