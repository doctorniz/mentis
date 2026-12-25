import type { BrushSettings, ViewportState } from '@/types/canvas'
import { DEFAULT_PRESSURE, DEFAULT_TAPER } from '@/lib/canvas/brush-shaping'

export const DEFAULT_CANVAS_WIDTH = 2048
export const DEFAULT_CANVAS_HEIGHT = 2048
export const DEFAULT_BACKGROUND = '#ffffff'

/**
 * Vault-root-relative directory that holds per-canvas pixel folders
 * (one subfolder per `.canvas` file, keyed by stable `assetId`).
 *
 * Lives under `_mentis/` so it is hidden by the vault tree / browser /
 * search — same policy as `_mentis/snapshots/` for PDF backups. Keeping
 * the PNGs out of the user-visible tree avoids confusing sibling folders
 * next to every drawing, and decouples file-rename from pixel storage:
 * the `assetId` is stored inside the `.canvas` JSON, so renaming the
 * file carries the reference along with it without touching the folder.
 */
export const CANVAS_DRAWINGS_DIR = '_mentis/_drawings'

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 10

/**
 * Hard ceiling for auto-expansion of the canvas (per axis, px).
 *
 * The effective cap is `min(MAX_CANVAS_DIMENSION, GPU max texture size)`
 * — WebGL silently produces blank textures beyond the GPU limit, and even
 * within it an 8192² RGBA layer already costs ~268 MB of GPU memory, so
 * growing further is a memory hazard rather than a feature.
 */
export const MAX_CANVAS_DIMENSION = 8192

export const MAX_UNDO_ENTRIES = 30
export const MAX_LAYERS = 12

/**
 * Per-channel colour tolerance for the fill tool. Exact matching (0)
 * leaves an unfilled halo next to any antialiased stroke edge; 24 covers
 * typical soft-brush fringes without bleeding through hard boundaries.
 */
export const FILL_TOLERANCE = 24

export const AUTO_SAVE_DELAY_MS = 3_000

export const DEFAULT_BRUSH: BrushSettings = {
  size: 6,
  opacity: 1,
  hardness: 0.8,
  spacing: 0.15,
  color: '#212529',
  smoothing: 0,
  taper: DEFAULT_TAPER,
  pressure: DEFAULT_PRESSURE,
}

export const DEFAULT_VIEWPORT: ViewportState = { x: 0, y: 0, zoom: 1 }

export const COLOR_SWATCHES = [
  '#212529',
  '#495057',
  '#adb5bd',
  '#ffffff',
  '#e03131',
  '#f08c00',
  '#ffd43b',
  '#40c057',
  '#1c7ed6',
  '#7950f2',
  '#e64980',
  '#20c997',
  '#845ef7',
  '#fd7e14',
  '#ffe066',
  '#69db7c',
  '#339af0',
  '#be4bdb',
  '#ff6b6b',
  '#a9e34b',
]

/** Layer blend modes, in menu order. All but `normal` are drawn by `blend-filter.ts`. */
export const BLEND_MODES = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'luminosity',
  'color',
  'saturation',
] as const

export type BlendMode = (typeof BLEND_MODES)[number]
