import { pendingCanvasSaves } from '@/lib/canvas/pending-saves'
import { pendingMarkdownSaves } from '@/lib/notes/pending-saves'
import { useCanvasStore } from '@/stores/canvas'
import { useEditorStore } from '@/stores/editor'
import { usePdfStore } from '@/stores/pdf'

/** Paths of open images with adjustments that have not been saved. */
export const adjustedImages = new Set<string>()

/** Whether an open editor holds edits to the file at `path` that it has not written yet. */
export function hasUnsavedEdits(path: string): boolean {
  if (pendingMarkdownSaves.has(path) || adjustedImages.has(path)) return true
  // A drawing just closed, still writing its layers.
  if (pendingCanvasSaves.has(path)) return true
  const { tabs, activeTabId } = useEditorStore.getState()
  if (tabs.some((t) => t.path === path && t.isDirty)) return true
  const pdf = usePdfStore.getState()
  if (pdf.document?.path === path && pdf.hasUnsavedChanges) return true
  // Only the active tab's editor is mounted, and the canvas store is that drawing's.
  return (
    useCanvasStore.getState().hasUnsavedChanges &&
    tabs.some((t) => t.id === activeTabId && t.path === path)
  )
}
