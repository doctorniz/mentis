import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exportCanvas } from '@/lib/canvas/export-canvas'
import type { CanvasEngine } from '@/lib/canvas/engine'
import type { FileSystemAdapter } from '@/lib/fs/types'

const { downloadBlob, reconcileSoon } = vi.hoisted(() => ({
  downloadBlob: vi.fn(),
  reconcileSoon: vi.fn(),
}))
vi.mock('@/lib/browser/download-file', () => ({ downloadBlob }))
vi.mock('@/lib/search/build-vault-index', () => ({ reconcileSoon }))
vi.mock('@/lib/pdf/pdf-ops', () => ({
  imageToPdf: async (png: Uint8Array) => new Uint8Array([...png, 9]),
}))

const PNG = new Uint8Array([1, 2, 3])
let encoded: Blob | null

const engine = {
  background: '#ffffff',
  layerManager: {
    extractVisibleLayers: () => ({
      getContext: () => ({ fillRect() {} }),
      toBlob: (done: (b: Blob | null) => void) => done(encoded),
    }),
  },
} as unknown as CanvasEngine

function vault(existing: string[] = []) {
  const files = new Map<string, Uint8Array>(existing.map((p) => [p, new Uint8Array()]))
  const fs = {
    exists: async (p: string) => files.has(p),
    writeFile: async (p: string, data: Uint8Array) => void files.set(p, data),
  } as unknown as FileSystemAdapter
  return { files, fs }
}

describe('exportCanvas', () => {
  beforeEach(() => {
    downloadBlob.mockClear()
    reconcileSoon.mockClear()
    encoded = new Blob([PNG])
    vi.stubGlobal('window', { dispatchEvent: vi.fn() })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('downloads in a browser and leaves the vault alone', async () => {
    const { files, fs } = vault()
    expect(await exportCanvas(engine, fs, 'Art/Tree v1.2.canvas', 'png')).toBeNull()
    expect(downloadBlob).toHaveBeenCalledWith('Tree v1.2.png', encoded)
    expect(files.size).toBe(0)
    expect(reconcileSoon).not.toHaveBeenCalled()
  })

  it('saves beside the drawing in the apps, never over another file', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {}, dispatchEvent: vi.fn() })
    const { files, fs } = vault(['Art/Tree.pdf'])
    expect(await exportCanvas(engine, fs, 'Art/Tree.canvas', 'pdf')).toBe('Art/Tree 2.pdf')
    expect(files.get('Art/Tree 2.pdf')).toEqual(new Uint8Array([1, 2, 3, 9]))
    expect(files.get('Art/Tree.pdf')).toEqual(new Uint8Array())
    expect(window.dispatchEvent).toHaveBeenCalledOnce()
    expect(reconcileSoon).toHaveBeenCalledWith(fs)
    expect(downloadBlob).not.toHaveBeenCalled()
  })

  it('fails, writing nothing, when the picture cannot be made', async () => {
    encoded = null
    const { files, fs } = vault()
    await expect(exportCanvas(engine, fs, 'Tree.canvas', 'png')).rejects.toThrow()
    expect(downloadBlob).not.toHaveBeenCalled()
    expect(files.size).toBe(0)
  })
})
