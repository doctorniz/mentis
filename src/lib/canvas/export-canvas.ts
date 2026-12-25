import type { CanvasEngine } from '@/lib/canvas/engine'
import type { FileSystemAdapter } from '@/lib/fs/types'
import { downloadBlob } from '@/lib/browser/download-file'
import { isTauri } from '@/lib/fs/platform'
import { uniqueVaultPath } from '@/lib/fs/unique-path'
import { imageToPdf } from '@/lib/pdf/pdf-ops'
import { releaseCanvas } from '@/lib/pdf/canvas-limits'
import { reconcileSoon } from '@/lib/search/build-vault-index'

export type CanvasExportFormat = 'png' | 'pdf'

const MIME: Record<CanvasExportFormat, string> = {
  png: 'image/png',
  pdf: 'application/pdf',
}

/** The whole drawing as a PNG: the visible layers as shown, on the paper. */
async function drawingToPng(engine: CanvasEngine): Promise<Blob> {
  const page = engine.layerManager.extractVisibleLayers()
  try {
    const ctx = page.getContext('2d')
    if (!ctx) throw new Error('No 2D context')
    // The paper goes in behind the layers: a second canvas this size could be
    // more than a phone's web view may hold.
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = engine.background
    ctx.fillRect(0, 0, page.width, page.height)
    const blob = await new Promise<Blob | null>((resolve) => page.toBlob(resolve, MIME.png))
    if (!blob) throw new Error('PNG encode failed')
    return blob
  } finally {
    releaseCanvas(page)
  }
}

/**
 * Exports the drawing at `path`. A browser downloads it; the apps' web views
 * may drop a download without a word, so there it is saved beside the drawing.
 * Returns the new file's vault path, or null after a download.
 */
export async function exportCanvas(
  engine: CanvasEngine,
  vaultFs: FileSystemAdapter,
  path: string,
  format: CanvasExportFormat,
): Promise<string | null> {
  let blob = await drawingToPng(engine)
  if (format === 'pdf') {
    const png = new Uint8Array(await blob.arrayBuffer())
    const pdf = await imageToPdf(png)
    blob = new Blob([pdf as BlobPart], { type: MIME.pdf })
  }

  const target = path.replace(/\.canvas$/i, '') + `.${format}`
  if (!isTauri()) {
    downloadBlob(target.slice(target.lastIndexOf('/') + 1), blob)
    return null
  }
  const free = await uniqueVaultPath(vaultFs, target)
  await vaultFs.writeFile(free, new Uint8Array(await blob.arrayBuffer()))
  window.dispatchEvent(new CustomEvent('ink:vault-changed'))
  reconcileSoon(vaultFs)
  return free
}
