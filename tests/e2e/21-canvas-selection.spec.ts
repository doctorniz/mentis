import { test, expect, navigateTo } from './fixtures'
import type { Download, Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

/**
 * Canvas selection tool E2E — QA plan section 5.8.
 *
 * Unlike 05-canvas.spec.ts (which can only assert UI state because Pixi
 * renders to WebGL), these tests make PIXEL-LEVEL assertions: the spec
 * sets `window.__mentisTest = {}` before opening a canvas, the canvas
 * editor registers its engine there, and helpers read layer pixels back
 * through `extractLayerCanvas`. This also regression-covers the Pixi
 * extract-frame fix — region-scoped undo restores used to stamp the
 * whole layer shifted by +region origin, which only pixel assertions
 * can catch.
 */

/* ------------------------------------------------------------------ */
/*  Types & helpers                                                    */
/* ------------------------------------------------------------------ */

interface LayerStats {
  px: number
  bbox: { minX: number; minY: number; maxX: number; maxY: number } | null
}

async function createCanvasWithHooks(page: Page) {
  // The hook marker must exist before the canvas editor mounts.
  await page.evaluate(() => {
    ;(window as unknown as { __mentisTest?: object }).__mentisTest = {}
  })
  await page.keyboard.press('Control+n')
  await page.waitForTimeout(400)
  const canvasBtn = page
    .getByRole('button', { name: 'Canvas' })
    .or(page.getByRole('menuitem', { name: 'Canvas' }))
  await canvasBtn.first().click()
  // The editor loads lazily: wait for its engine, not for a loading text that
  // may not have appeared yet.
  await page.waitForFunction(() => (window as any).__mentisTest?.canvasEngine, null, {
    timeout: 30_000,
  })
  await expect(canvasLocator(page)).toBeVisible()
  await expect(page.getByText('Loading canvas…')).toBeHidden({ timeout: 15_000 })
}

function canvasLocator(page: Page) {
  return page.locator('[class*="overflow-hidden"] canvas')
}

/**
 * Count non-transparent pixels + bounding box of the ACTIVE layer.
 * Pass `keys` to press them first in the same page task, so no timer (such as
 * the nudge's commit delay) can fire between the presses and the reading.
 */
async function layerStats(
  page: Page,
  keys: { key: string; shiftKey?: boolean }[] = [],
): Promise<LayerStats> {
  return page.evaluate((keys) => {
    for (const key of keys) {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }),
      )
    }
    const eng = (window as any).__mentisTest?.canvasEngine
    if (!eng?.initialized) throw new Error('canvas engine test hook not registered')
    const layer = eng.layerManager.getActiveLayer()
    const canvas = eng.layerManager.extractLayerCanvas(layer.id)
    const ctx = canvas.getContext('2d')
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let px = 0
    let minX = Infinity
    let minY = Infinity
    let maxX = -1
    let maxY = -1
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 8) {
        px++
        const p = i / 4
        const x = p % canvas.width
        const y = Math.floor(p / canvas.width)
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
    return { px, bbox: px ? { minX, minY, maxX, maxY } : null }
  }, keys)
}

/** Non-transparent pixel count within a rect of the active layer. */
async function regionPx(
  page: Page,
  region: { x: number; y: number; width: number; height: number },
): Promise<number> {
  return page.evaluate((r) => {
    const eng = (window as any).__mentisTest?.canvasEngine
    const layer = eng.layerManager.getActiveLayer()
    const canvas = eng.layerManager.extractLayerCanvas(layer.id, r)
    const ctx = canvas.getContext('2d')
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let n = 0
    for (let i = 3; i < data.length; i += 4) if (data[i] > 8) n++
    return n
  }, region)
}

/**
 * Undo/redo restores are async (PNG decode + RT render), so a fixed
 * post-keypress wait flakes under CI load. Poll until the FULL layer
 * state (count + bbox) settles at the expected value — polling the
 * count alone is a trap: a move-undo translates pixels without changing
 * their count, so a px-only poll passes before the restore lands.
 *
 * Comparison is tolerance-aware: under CI's parallel software-GL load
 * the restore round-trip can drift anti-aliased fringe pixels across
 * the alpha threshold (±1–2 px on a bbox edge, a handful of px in the
 * count). The regressions these tests guard against are orders of
 * magnitude larger (+100 px offsets, whole-stroke count inflation), so
 * a small tolerance loses no signal.
 */
const PX_TOLERANCE = 16
const BBOX_TOLERANCE = 2

async function waitForLayer(page: Page, expected: LayerStats): Promise<void> {
  await expect
    .poll(
      async () => {
        const s = await layerStats(page)
        const pxOk = Math.abs(s.px - expected.px) <= PX_TOLERANCE
        const bboxOk =
          expected.bbox === null || s.bbox === null
            ? expected.bbox === s.bbox
            : Math.abs(s.bbox.minX - expected.bbox.minX) <= BBOX_TOLERANCE &&
              Math.abs(s.bbox.minY - expected.bbox.minY) <= BBOX_TOLERANCE &&
              Math.abs(s.bbox.maxX - expected.bbox.maxX) <= BBOX_TOLERANCE &&
              Math.abs(s.bbox.maxY - expected.bbox.maxY) <= BBOX_TOLERANCE
        // On success return a marker; on mismatch return the observed
        // state so a timeout's error message shows what we last saw.
        return pxOk && bboxOk ? 'match' : JSON.stringify({ got: s, want: expected })
      },
      { timeout: 10_000 },
    )
    .toBe('match')
}

async function selectionState(page: Page) {
  return page.evaluate(() => {
    const eng = (window as any).__mentisTest?.canvasEngine
    return {
      rect: eng.selectionTool.rect,
      isMoving: eng.selectionTool.isMoving,
      undoDepth: eng.undoManager.exportState().past.length,
    }
  })
}

/**
 * Wait until every queued history operation — stroke pushes (PNG encode),
 * fills, undo/redo — has finished. Fixed sleeps flake under CI's parallel
 * software-GL load, where an encode can outlast them. The engine replaces
 * `undoPushChain` on each enqueue, so keep awaiting until it stops changing.
 */
async function settleHistory(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const eng = (window as any).__mentisTest?.canvasEngine
    for (;;) {
      const chain = eng.undoPushChain
      await chain
      if (eng.undoPushChain === chain) return
    }
  })
}

/** Map canvas-space coords to page coords through the live viewport. */
async function canvasToScreen(page: Page, cx: number, cy: number): Promise<[number, number]> {
  const box = await canvasLocator(page).boundingBox()
  if (!box) throw new Error('Canvas not visible')
  const vp = await page.evaluate(
    () =>
      (window as any).__mentisTest.canvasEngine.viewportController.state as {
        x: number
        y: number
        zoom: number
      },
  )
  return [box.x + cx * vp.zoom + vp.x, box.y + cy * vp.zoom + vp.y]
}

/** Drag in CANVAS-space coordinates (mapped through the viewport). */
async function dragCanvas(page: Page, fx: number, fy: number, tx: number, ty: number) {
  const [sx, sy] = await canvasToScreen(page, fx, fy)
  const [ex, ey] = await canvasToScreen(page, tx, ty)
  await page.mouse.move(sx, sy)
  await page.mouse.down()
  await page.mouse.move((sx + ex) / 2, (sy + ey) / 2, { steps: 4 })
  await page.mouse.move(ex, ey, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(300)
}

/**
 * Marquee (110,110)-(340,340) around the standard test stroke, then move
 * the selection by a small delta. Returns the marquee origin (the rect
 * the selection had before the move) so callers can relate the final
 * selection rect to the pixel shift. Coordinates leave margin so they
 * stay inside the canvas element even at 125% zoom with a panned view.
 */
async function selectionMarqueeAndMove(page: Page): Promise<{ x: number; y: number }> {
  await dragCanvas(page, 110, 110, 340, 340)
  await dragCanvas(page, 225, 225, 280, 260) // move +55/+35 (canvas-space)
  return { x: 110, y: 110 }
}

/* ================================================================== */
/*  5.8  Selection                                                    */
/* ================================================================== */

test.describe('5.8 Selection', () => {
  test.beforeEach(async ({ vaultPage: page }) => {
    // CI draws in software: a drag takes about a second a move there, and the
    // longer tests sit near the default minute.
    test.slow()
    await navigateTo(page, 'vault')
    await createCanvasWithHooks(page)
  })

  test('5.8.1 marquee move translates pixels exactly', async ({ vaultPage: page }) => {
    await page.keyboard.press('b')
    await dragCanvas(page, 150, 150, 300, 300)
    await page.waitForTimeout(400)
    const before = await layerStats(page)
    expect(before.px).toBeGreaterThan(0)

    await page.keyboard.press('m')
    await dragCanvas(page, 100, 100, 350, 350) // marquee around the stroke
    await dragCanvas(page, 225, 225, 300, 300) // move +75/+75
    await page.waitForTimeout(400)

    const after = await layerStats(page)
    expect(after.px).toBe(before.px) // no pixels gained or lost
    expect(after.bbox).toEqual({
      minX: before.bbox!.minX + 75,
      minY: before.bbox!.minY + 75,
      maxX: before.bbox!.maxX + 75,
      maxY: before.bbox!.maxY + 75,
    })
  })

  test('5.8.2 move undo/redo is pixel-exact with other strokes on the layer (region-restore regression)', async ({
    vaultPage: page,
  }) => {
    // A second stroke on the layer is the regression trigger: the old
    // extract-frame bug made a region undo restore the WHOLE layer
    // shifted by +region origin, duplicating unrelated content.
    await page.keyboard.press('b')
    await dragCanvas(page, 120, 120, 250, 250) // stroke A
    await dragCanvas(page, 130, 330, 300, 430) // stroke B
    await page.waitForTimeout(400)
    const original = await layerStats(page)

    await page.keyboard.press('m')
    await dragCanvas(page, 100, 300, 330, 460) // marquee around B only
    await dragCanvas(page, 215, 380, 280, 380) // move B by +65 x
    await page.waitForTimeout(400)
    const moved = await layerStats(page)
    expect(moved.px).toBe(original.px)

    await page.keyboard.press('Control+z')
    // Duplicated content (the old extract-frame bug) would inflate px.
    await waitForLayer(page, original)

    await page.keyboard.press('Control+Shift+z')
    await waitForLayer(page, moved)
  })

  test('5.8.3 Delete erases only the marquee region; undo restores', async ({
    vaultPage: page,
  }) => {
    await page.keyboard.press('b')
    await dragCanvas(page, 150, 150, 300, 300)
    await page.waitForTimeout(400)
    const before = await layerStats(page)

    await page.keyboard.press('m')
    await dragCanvas(page, 100, 100, 350, 225) // top half of the stroke
    await page.keyboard.press('Delete')
    await page.waitForTimeout(500)

    const after = await layerStats(page)
    expect(after.px).toBeGreaterThan(0)
    expect(after.px).toBeLessThan(before.px)
    expect(after.bbox!.minY).toBeGreaterThanOrEqual(225) // cut exactly at the marquee edge

    await page.keyboard.press('Control+z')
    await waitForLayer(page, before)
  })

  test('5.8.4 cut / paste round-trip; paste is immediately movable', async ({
    vaultPage: page,
  }) => {
    await page.keyboard.press('b')
    await dragCanvas(page, 150, 150, 300, 300)
    await page.waitForTimeout(400)
    const original = await layerStats(page)

    await page.keyboard.press('Control+a') // select all (switches to Select)
    await page.keyboard.press('Control+x')
    await page.waitForTimeout(500)
    expect((await layerStats(page)).px).toBe(0)

    await page.keyboard.press('Control+v') // paste lands at source position
    await page.waitForTimeout(500)
    const pasted = await layerStats(page)
    expect(pasted.px).toBe(original.px)
    expect(pasted.bbox).toEqual(original.bbox)

    // The paste is selected — re-marquee and move to prove it's live pixels
    await page.keyboard.press('Escape')
    await dragCanvas(page, 100, 100, 350, 350)
    await dragCanvas(page, 225, 225, 285, 285) // +60/+60
    await page.waitForTimeout(400)
    const moved = await layerStats(page)
    expect(moved.px).toBe(original.px)
    expect(moved.bbox!.minX).toBe(original.bbox!.minX + 60)
  })

  test('5.8.5 Escape mid-move restores pixels and pushes no undo entry', async ({
    vaultPage: page,
  }) => {
    await page.keyboard.press('b')
    await dragCanvas(page, 150, 150, 300, 300)
    await settleHistory(page) // the stroke's own entry must land before the baseline
    const before = await layerStats(page)
    const { undoDepth } = await selectionState(page)

    await page.keyboard.press('m')
    await dragCanvas(page, 100, 100, 350, 350)

    const [gx, gy] = await canvasToScreen(page, 225, 225)
    await page.mouse.move(gx, gy)
    await page.mouse.down()
    await page.mouse.move(gx + 80, gy + 80, { steps: 4 })
    await page.waitForTimeout(200)
    expect((await layerStats(page)).px).toBe(0) // whole stroke is floating
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await settleHistory(page) // a wrongly queued entry would land here and fail below

    const after = await layerStats(page)
    expect(after.px).toBe(before.px)
    expect(after.bbox).toEqual(before.bbox)
    expect((await selectionState(page)).undoDepth).toBe(undoDepth) // no entry for the abort
  })

  test('5.8.6 locked layer: move and delete refused, copy still allowed', async ({
    vaultPage: page,
  }) => {
    await page.keyboard.press('b')
    await dragCanvas(page, 150, 150, 300, 300)
    await page.waitForTimeout(400)
    const original = await layerStats(page)

    await page.keyboard.press('m')
    await dragCanvas(page, 100, 100, 350, 350)
    await page.locator('[title="Lock layer"]').first().click()
    await page.waitForTimeout(200)

    // Copy is read-only — allowed while locked
    await page.keyboard.press('Control+c')

    // Move attempt: must not float; a fresh marquee starts instead
    const [gx, gy] = await canvasToScreen(page, 225, 225)
    await page.mouse.move(gx, gy)
    await page.mouse.down()
    await page.mouse.move(gx + 50, gy + 50, { steps: 3 })
    expect((await selectionState(page)).isMoving).toBe(false)
    await page.mouse.up()
    await page.waitForTimeout(200)

    // Delete: no-op while locked
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Delete')
    await page.waitForTimeout(400)
    expect((await layerStats(page)).px).toBe(original.px)

    // Unlock → delete works → paste restores from the locked-copy
    await page.locator('[title="Unlock layer"]').first().click()
    await page.waitForTimeout(200)
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Delete')
    await page.waitForTimeout(400)
    expect((await layerStats(page)).px).toBe(0)

    await page.keyboard.press('Control+v')
    await page.waitForTimeout(500)
    const pasted = await layerStats(page)
    expect(pasted.px).toBe(original.px)
    expect(pasted.bbox).toEqual(original.bbox)
  })

  test('5.8.7 move under zoom + pan stays pixel-exact', async ({ vaultPage: page }) => {
    await page.keyboard.press('b')
    await dragCanvas(page, 150, 150, 300, 300)
    await page.waitForTimeout(400)
    const before = await layerStats(page)

    // Zoom to 125% and pan the viewport — dragCanvas/canvasToScreen map
    // through the live viewport state, so the same canvas-space script
    // now exercises non-identity transforms.
    await page.getByRole('button', { name: 'Zoom in' }).click()
    await page.waitForTimeout(200)
    await page.keyboard.press('h')
    const box = (await canvasLocator(page).boundingBox())!
    await page.mouse.move(box.x + 300, box.y + 300)
    await page.mouse.down()
    await page.mouse.move(box.x + 380, box.y + 340, { steps: 4 }) // pan +80/+40
    await page.mouse.up()
    await page.waitForTimeout(200)

    await page.keyboard.press('m')
    const marquee = await selectionMarqueeAndMove(page)
    await page.waitForTimeout(400)

    const after = await layerStats(page)
    const { rect } = await selectionState(page)
    expect(after.px).toBe(before.px)
    // Pixels must land exactly where the selection rect says they did —
    // the rect's delta from its marquee origin IS the move.
    expect(after.bbox!.minX - before.bbox!.minX).toBe(rect.x - marquee.x)
    expect(after.bbox!.minY - before.bbox!.minY).toBe(rect.y - marquee.y)
  })

  test('5.8.9 arrow keys nudge the selection; one undo entry per burst', async ({
    vaultPage: page,
  }) => {
    await page.keyboard.press('b')
    await dragCanvas(page, 150, 150, 300, 300)
    await settleHistory(page)
    const before = await layerStats(page)
    const { undoDepth } = await selectionState(page)

    await page.keyboard.press('m')
    await dragCanvas(page, 100, 100, 350, 350)

    // Burst: 3× right (1px each) + 1× Shift+Down (10px)
    const midBurst = await layerStats(page, [
      { key: 'ArrowRight' },
      { key: 'ArrowRight' },
      { key: 'ArrowRight' },
      { key: 'ArrowDown', shiftKey: true },
    ])
    // Mid-burst the pixels are floating (layer shows the hole)…
    expect(midBurst.px).toBe(0)
    // …and the debounced commit lands them after the pause.
    await waitForLayer(page, {
      px: before.px,
      bbox: {
        minX: before.bbox!.minX + 3,
        minY: before.bbox!.minY + 10,
        maxX: before.bbox!.maxX + 3,
        maxY: before.bbox!.maxY + 10,
      },
    })
    await settleHistory(page)
    // The whole burst is ONE undo entry…
    expect((await selectionState(page)).undoDepth).toBe(undoDepth + 1)
    // …and undoing it restores the original pixels exactly.
    await page.keyboard.press('Control+z')
    await waitForLayer(page, before)
  })

  test('5.8.16 changing layers mid-nudge leaves the pixels in their own layer', async ({
    vaultPage: page,
  }) => {
    /** Ink in each layer, bottom first, read without waiting for the nudge to settle. */
    const inkByLayer = () =>
      page.evaluate(() => {
        const lm = (window as any).__mentisTest.canvasEngine.layerManager
        return lm.getAllLayers().map((l: { id: string }) => {
          const canvas = lm.extractLayerCanvas(l.id) as HTMLCanvasElement
          const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
          let ink = 0
          for (let i = 3; i < data.length; i += 4) if (data[i] > 0) ink++
          return ink
        }) as number[]
      })
    /** Nudge and click in one go, well inside the pause that ends a nudge. */
    const nudgeThenClick = (label: string) =>
      page.evaluate((name) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
        const engine = (window as any).__mentisTest.canvasEngine
        const floating = engine.selectionTool.isMoving as boolean
        const button = [...document.querySelectorAll<HTMLElement>('[title], span')].find(
          (el) => el.title === name || el.textContent === name,
        )
        button!.click()
        return floating
      }, label)

    await page.keyboard.press('b')
    await dragCanvas(page, 150, 150, 300, 300)
    await settleHistory(page)
    const [ink] = await inkByLayer()
    await page.getByTitle('Add layer').click()
    await page.getByText('Layer 1', { exact: true }).click()
    await page.keyboard.press('m')
    await dragCanvas(page, 100, 100, 350, 350)
    const { undoDepth } = await selectionState(page)

    // Switching to the empty layer: the ink stays below, one pixel along.
    expect(await nudgeThenClick('Layer 2')).toBe(true)
    expect(await inkByLayer()).toEqual([ink, 0])
    await settleHistory(page)
    expect((await selectionState(page)).undoDepth).toBe(undoDepth + 1)

    // Clearing the layer: undo gives back the clear first, then the nudge.
    await page.getByText('Layer 1', { exact: true }).click()
    const before = await layerStats(page)
    expect(await nudgeThenClick('Clear layer')).toBe(true)
    await expect.poll(inkByLayer).toEqual([0, 0])
    await expect.poll(async () => (await selectionState(page)).undoDepth).toBe(undoDepth + 3)
    await page.keyboard.press('Control+z')
    await waitForLayer(page, {
      px: before.px,
      bbox: { ...before.bbox!, minX: before.bbox!.minX + 1, maxX: before.bbox!.maxX + 1 },
    })
    await page.keyboard.press('Control+z')
    await waitForLayer(page, before)

    // Undo pressed while the clear is still being recorded takes back the clear, not the nudge.
    await settleHistory(page)
    for (const label of ['Clear layer', 'Merge down']) {
      if (label === 'Merge down') await page.getByText('Layer 2', { exact: true }).click()
      const [layers, history] = [await inkByLayer(), await selectionState(page)]
      const floated = await page.evaluate((name) => {
        const engine = (window as any).__mentisTest.canvasEngine
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
        const floating = engine.selectionTool.isMoving as boolean
        document.querySelector<HTMLElement>(`[title="${name}"]`)!.click()
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }),
        )
        return floating
      }, label)
      await settleHistory(page)
      expect(await inkByLayer(), label).toEqual(layers)
      const after = await selectionState(page)
      expect(after.undoDepth, label).toBe(history.undoDepth + (floated ? 1 : 0))
    }
  })

  test('5.8.10 cursor shows move over the selection, crosshair elsewhere', async ({
    vaultPage: page,
  }) => {
    await page.keyboard.press('m')
    await dragCanvas(page, 100, 100, 350, 350)

    const host = canvasLocator(page).locator('..')
    const cursorAt = async (cx: number, cy: number) => {
      const [sx, sy] = await canvasToScreen(page, cx, cy)
      await page.mouse.move(sx, sy)
      return host.evaluate((el) => getComputedStyle(el).cursor)
    }

    await expect.poll(() => cursorAt(225, 225)).toBe('move') // inside the marquee
    await expect.poll(() => cursorAt(420, 60)).toBe('crosshair') // outside it
    await expect.poll(() => cursorAt(225, 225)).toBe('move') // and back
  })

  test('5.8.11 selection persists across tool switch and clips the brush', async ({
    vaultPage: page,
  }) => {
    await page.keyboard.press('m')
    await dragCanvas(page, 100, 100, 250, 250)

    await page.keyboard.press('b')
    // The selection must survive the tool switch — it's the constraint.
    await expect
      .poll(async () => (await selectionState(page)).rect)
      .toEqual({ x: 100, y: 100, width: 150, height: 150 })

    // Stroke crossing the selection boundary: only the inside paints.
    await dragCanvas(page, 150, 150, 350, 350)
    await page.waitForTimeout(400)
    const after = await layerStats(page)
    expect(after.px).toBeGreaterThan(0)
    expect(after.bbox!.maxX).toBeLessThanOrEqual(250)
    expect(after.bbox!.maxY).toBeLessThanOrEqual(250)
    expect(after.bbox!.minX).toBeGreaterThanOrEqual(100)
  })

  test('5.8.12 eraser only erases inside the selection', async ({ vaultPage: page }) => {
    await page.keyboard.press('b')
    await dragCanvas(page, 150, 150, 300, 300)
    await page.waitForTimeout(400)
    const before = await layerStats(page)

    await page.keyboard.press('m')
    await dragCanvas(page, 100, 100, 225, 225) // covers the stroke's top half

    await page.keyboard.press('e')
    for (let i = 0; i < 5; i++) await page.keyboard.press(']') // widen the eraser
    await dragCanvas(page, 150, 150, 300, 300) // erase along the whole stroke
    await page.waitForTimeout(400)

    const after = await layerStats(page)
    // Inside the selection: gone. Outside: untouched. The mask edge has
    // a few px of anti-aliased feather at the boundary (Pixi renders the
    // rect mask through the stencil path, not scissor), so the bbox
    // check allows a small band; the interior check is exact.
    expect(after.px).toBeGreaterThan(0)
    expect(after.px).toBeLessThan(before.px)
    expect(after.bbox!.minX).toBeGreaterThanOrEqual(218)
    expect(after.bbox!.minY).toBeGreaterThanOrEqual(218)
    expect(after.bbox!.maxX).toBe(before.bbox!.maxX)
    // Deep inside the selection the stroke is fully erased.
    expect(await regionPx(page, { x: 140, y: 140, width: 70, height: 70 })).toBe(0)

    // The clipped erase still undoes cleanly.
    await page.keyboard.press('Control+z')
    await waitForLayer(page, before)
  })

  test('5.8.13 fill is bounded by the selection, exactly', async ({ vaultPage: page }) => {
    await page.keyboard.press('m')
    await dragCanvas(page, 120, 140, 320, 290) // 200 × 150 rect

    await page.keyboard.press('g')
    const [fx, fy] = await canvasToScreen(page, 200, 200)
    await page.mouse.click(fx, fy) // inside the selection
    await settleHistory(page)

    const filled = await layerStats(page)
    // Empty canvas + bounded flood = the rect area, to the pixel.
    expect(filled.px).toBe(200 * 150)
    expect(filled.bbox).toEqual({ minX: 120, minY: 140, maxX: 319, maxY: 289 })

    // Clicking OUTSIDE the selection is refused outright.
    const [ox, oy] = await canvasToScreen(page, 400, 400)
    await page.mouse.click(ox, oy)
    await settleHistory(page)
    expect((await layerStats(page)).px).toBe(200 * 150)

    // Region-scoped fill undo restores the empty layer.
    await page.keyboard.press('Control+z')
    await waitForLayer(page, { px: 0, bbox: null })
  })

  test('5.8.8 eyedropper samples the clicked pixel, not (0,0) (regression)', async ({
    vaultPage: page,
  }) => {
    // Paint a dot at a known point, then composite-sample on and off it.
    // The old extract-frame bug made every sample read layer pixel (0,0).
    await page.keyboard.press('b')
    const [dx, dy] = await canvasToScreen(page, 200, 200)
    await page.mouse.click(dx, dy)
    await page.waitForTimeout(400)

    const samples = await page.evaluate(() => {
      const eng = (window as any).__mentisTest.canvasEngine
      return {
        onStroke: eng.layerManager.sampleCompositedPixel(200, 200, eng.background),
        offStroke: eng.layerManager.sampleCompositedPixel(600, 600, eng.background),
      }
    })
    // On the stroke: dark ink. Off it: the white canvas background.
    expect(samples.onStroke.r).toBeLessThan(100)
    expect(samples.offStroke.r).toBe(255)
    expect(samples.offStroke.g).toBe(255)
    expect(samples.offStroke.b).toBe(255)
  })

  test('5.8.14 see-through ink keeps its colour through undo, fill, save and reopen', async ({
    vaultPage: page,
  }) => {
    const ink = () =>
      page.evaluate(() => {
        const layers = (window as any).__mentisTest.canvasEngine.layerManager
        const canvas = layers.extractLayerCanvas(layers.getActiveLayer().id)
        return [...canvas.getContext('2d').getImageData(200, 200, 1, 1).data]
      })
    await page.evaluate(async () => {
      const layers = (window as any).__mentisTest.canvasEngine.layerManager
      const canvas = document.createElement('canvas')
      canvas.width = layers.canvasWidth
      canvas.height = layers.canvasHeight
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = 'rgba(220, 120, 60, 0.5)'
      ctx.fillRect(100, 100, 300, 200)
      const png = await new Promise((resolve) => canvas.toBlob(resolve))
      await layers.restoreLayerFromBlob(layers.getActiveLayer().id, png)
    })
    const expectInk = async () => {
      const [r, g, b, a] = await ink()
      expect(Math.abs(r - 220), `red ${r}`).toBeLessThanOrEqual(3)
      expect(Math.abs(g - 120), `green ${g}`).toBeLessThanOrEqual(3)
      expect(Math.abs(b - 60), `blue ${b}`).toBeLessThanOrEqual(3)
      expect(a).toBe(128)
    }
    await expectInk()

    // A stroke over the ink, undone.
    await page.keyboard.press('b')
    const [x1, y1] = await canvasToScreen(page, 150, 200)
    const [x2, y2] = await canvasToScreen(page, 350, 200)
    await page.mouse.move(x1, y1)
    await page.mouse.down()
    await page.mouse.move(x2, y2, { steps: 8 })
    await page.mouse.up()
    await settleHistory(page)
    expect((await ink())[3]).toBeGreaterThan(200)
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await ink())[3]).toBe(128)
    await expectInk()

    // A fill beside the ink rewrites the whole layer.
    await page.keyboard.press('g')
    const [fx, fy] = await canvasToScreen(page, 200, 500)
    await page.mouse.click(fx, fy)
    await settleHistory(page)
    await expectInk()

    // Saved, and opened again in a new editor.
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(1500)
    await page.evaluate(() => {
      ;(window as any).__mentisTest = {}
    })
    await navigateTo(page, 'board')
    await navigateTo(page, 'vault')
    await page.waitForFunction(() => (window as any).__mentisTest?.canvasEngine)
    await expect(page.getByText('Loading canvas…')).toBeHidden({ timeout: 15_000 })
    await expect.poll(async () => (await ink())[3]).toBe(128)
    await expectInk()
  })

  test('5.8.15 a cancelled or undone erase puts the ink back; the next stroke is clean', async ({
    vaultPage: page,
  }) => {
    /** Remember the active layer, or compare it: the furthest any pixel's colour or alpha is off. */
    const layer = (action: 'keep' | 'compare') =>
      page.evaluate((action) => {
        const w = window as any
        const { layerManager } = w.__mentisTest.canvasEngine
        const canvas = layerManager.extractLayerCanvas(layerManager.activeLayerId)
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
        if (action === 'keep') w.__kept = data
        let worst = 0
        for (let i = 0; i < data.length; i++) {
          worst = Math.max(worst, Math.abs(data[i] - w.__kept[i]))
        }
        return worst
      }, action)
    /** Erase across the ink, leaving the button down. */
    const eraseDown = async () => {
      await page.keyboard.press('e')
      await page.mouse.move(...(await canvasToScreen(page, 225, 100)))
      await page.mouse.down()
      await page.mouse.move(...(await canvasToScreen(page, 225, 300)), { steps: 6 })
      expect(await layer('compare')).toBeGreaterThan(100)
    }

    // Half see-through ink: a round trip that lost its colour would show.
    await page.keyboard.press('b')
    await page.evaluate(async () => {
      const { layerManager } = (window as any).__mentisTest.canvasEngine
      const canvas = document.createElement('canvas')
      canvas.width = 300
      canvas.height = 100
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = 'rgba(220, 120, 60, 0.5)'
      ctx.fillRect(0, 0, 300, 100)
      const png = await new Promise((resolve) => canvas.toBlob(resolve))
      const region = { x: 100, y: 150, width: 300, height: 100 }
      await layerManager.restoreLayerRegionFromBlob(layerManager.activeLayerId, png, region)
    })
    await layer('keep')

    await eraseDown()
    await page.keyboard.press('Escape')
    expect(await layer('compare')).toBe(0)
    await page.mouse.up()

    await eraseDown()
    await page.mouse.up()
    await settleHistory(page)
    await page.keyboard.press('Control+z')
    await expect.poll(() => layer('compare')).toBeLessThanOrEqual(2)

    // The copy kept while erasing must not come back with the next stroke.
    await eraseDown()
    await page.mouse.up()
    await settleHistory(page)
    await page.keyboard.press('b')
    await dragCanvas(page, 120, 350, 320, 350)
    expect(await regionPx(page, { x: 224, y: 160, width: 3, height: 80 })).toBe(0)
  })
})

/* ================================================================== */
/*  5.9  Export                                                       */
/* ================================================================== */

test.describe('5.9 Export', () => {
  test.beforeEach(async ({ vaultPage: page }) => {
    test.slow()
    await navigateTo(page, 'vault')
    await createCanvasWithHooks(page)
  })

  async function exportAs(page: Page, format: 'PNG' | 'PDF'): Promise<Download> {
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export', exact: true }).click()
    await page.getByRole('menuitem', { name: format }).click()
    return download
  }

  test('5.9.1 PNG holds the paper and the visible layers as shown', async ({ vaultPage: page }) => {
    // One stroke a layer: solid, half see-through, hidden.
    await page.keyboard.press('b')
    await dragCanvas(page, 120, 150, 320, 150)
    await page.getByTitle('Add layer').click()
    await dragCanvas(page, 120, 250, 320, 250)
    await page.getByTitle('Add layer').click()
    await dragCanvas(page, 120, 350, 320, 350)
    await settleHistory(page)
    await page.evaluate(() => {
      const layers = (window as any).__mentisTest.canvasEngine.layerManager
      const [, half, hidden] = layers.getAllLayers()
      layers.setLayerOpacity(half.id, 0.5)
      layers.setLayerVisibility(hidden.id, false)
    })

    const download = await exportAs(page, 'PNG')
    expect(download.suggestedFilename()).toMatch(/^[^.]+\.png$/)
    const base64 = (await readFile(await download.path())).toString('base64')
    const seen = await page.evaluate(async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      /** The darkest red across the stroke expected at height `y`. */
      const darkest = (y: number) => {
        const px = ctx.getImageData(220, y - 8, 1, 16).data
        return Math.min(...px.filter((_, i) => i % 4 === 0))
      }
      return {
        size: [image.width, image.height],
        corner: [...ctx.getImageData(0, 0, 1, 1).data],
        solid: darkest(150),
        half: darkest(250),
        hidden: darkest(350),
      }
    }, base64)

    expect(seen.size).toEqual([2048, 2048])
    expect(seen.corner).toEqual([255, 255, 255, 255])
    // The ink is #212529 (red 33); at half opacity on white, about 144.
    expect(seen.solid).toBeLessThan(60)
    expect(seen.half).toBeGreaterThan(125)
    expect(seen.half).toBeLessThan(165)
    expect(seen.hidden).toBe(255)
  })

  test('5.9.2 PDF downloads', async ({ vaultPage: page }) => {
    await page.keyboard.press('b')
    await dragCanvas(page, 150, 200, 300, 200)
    const download = await exportAs(page, 'PDF')
    expect(download.suggestedFilename()).toMatch(/^[^.]+\.pdf$/)
    const pdf = await readFile(await download.path())
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  })
})

/* ================================================================== */
/*  5.10  Blend modes                                                  */
/* ================================================================== */

test.describe('5.10 Blend modes', () => {
  /**
   * Two layers: four coloured bars (the last half see-through), and across
   * them, running on over bare paper, a solid and a half see-through band.
   * `points` covers every combination.
   */
  async function paintTwoLayers(page: Page) {
    await page.evaluate(async () => {
      const hooks = (window as any).__mentisTest
      const layers = hooks.canvasEngine.layerManager
      const paint = async (rects: [string, number, number, number, number][]) => {
        const canvas = document.createElement('canvas')
        canvas.width = layers.canvasWidth
        canvas.height = layers.canvasHeight
        const ctx = canvas.getContext('2d')!
        for (const [color, ...rect] of rects) {
          ctx.fillStyle = color
          ctx.fillRect(...rect)
        }
        const png = await new Promise((resolve) => canvas.toBlob(resolve))
        await layers.restoreLayerFromBlob(layers.getActiveLayer().id, png)
        return canvas
      }
      hooks.below = await paint([
        ['rgb(200, 60, 40)', 100, 100, 60, 200],
        ['rgb(40, 90, 160)', 160, 100, 60, 200],
        ['rgb(230, 220, 90)', 220, 100, 60, 200],
        ['rgba(60, 160, 90, 0.5)', 280, 100, 60, 200],
      ])
      layers.addLayer()
      hooks.above = await paint([
        ['rgb(90, 170, 210)', 100, 120, 300, 60],
        ['rgba(220, 120, 60, 0.5)', 100, 200, 300, 60],
      ])
      hooks.points = [150, 230].flatMap((y) => [130, 190, 250, 310, 370].map((x) => [x, y]))
      /** The browser's own blending of the two layers, on `paper` if given. */
      hooks.expected = (
        mode: GlobalCompositeOperation | 'normal',
        opacity: number,
        paper?: string,
      ) => {
        const group = document.createElement('canvas')
        group.width = 400
        group.height = 300
        const ctx = group.getContext('2d')!
        ctx.drawImage(hooks.below, 0, 0)
        ctx.globalAlpha = opacity
        ctx.globalCompositeOperation = mode === 'normal' ? 'source-over' : mode
        ctx.drawImage(hooks.above, 0, 0)
        if (paper) {
          ctx.globalAlpha = 1
          ctx.globalCompositeOperation = 'destination-over'
          ctx.fillStyle = paper
          ctx.fillRect(0, 0, 400, 300)
        }
        return ctx
      }
      /** The largest difference in any channel between two reads of the points. */
      hooks.worst = (a: (x: number, y: number) => number[], b: typeof a) =>
        Math.max(
          ...hooks.points.flatMap(([x, y]: [number, number]) => {
            const other = b(x, y)
            return [...a(x, y)].map((value, i) => Math.abs(value - other[i]))
          }),
        )
    })
  }

  test.beforeEach(async ({ vaultPage: page }) => {
    test.slow()
    await navigateTo(page, 'vault')
    await createCanvasWithHooks(page)
    await paintTwoLayers(page)
  })

  test('5.10.1 Every mode blends as the browser does, and merges the same', async ({
    vaultPage: page,
  }) => {
    const modes = await page
      .locator('select', { has: page.locator('option[value="multiply"]') })
      .locator('option')
      .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value))
    expect(modes).toHaveLength(15)

    const off = await page.evaluate((modes) => {
      const hooks = (window as any).__mentisTest
      const layers = hooks.canvasEngine.layerManager
      const read = (ctx: CanvasRenderingContext2D) => (x: number, y: number) => [
        ...ctx.getImageData(x, y, 1, 1).data,
      ]
      const above = layers.getActiveLayer()
      const result: Record<string, number[]> = {}
      for (const mode of modes) {
        for (const opacity of [1, 0.6]) {
          layers.setLayerBlendMode(above.id, mode)
          layers.setLayerOpacity(above.id, opacity)
          const expected = read(hooks.expected(mode, opacity))
          const shown = read(layers.extractVisibleLayers().getContext('2d'))
          const onPaper = read(hooks.expected(mode, opacity, '#ffffff'))
          result[`${mode} ${opacity}`] = [
            hooks.worst(expected, shown),
            hooks.worst((x: number, y: number) => {
              const { r, g, b } = layers.sampleCompositedPixel(x, y, '#ffffff')
              return [r, g, b]
            }, onPaper),
          ]
        }
      }
      return result
    }, modes)
    for (const [mode, worst] of Object.entries(off)) {
      expect(Math.max(...worst), `${mode}: ${worst}`).toBeLessThanOrEqual(4)
    }

    const merged = await page.evaluate(() => {
      const hooks = (window as any).__mentisTest
      const layers = hooks.canvasEngine.layerManager
      const above = layers.getActiveLayer()
      layers.setLayerBlendMode(above.id, 'difference')
      layers.setLayerOpacity(above.id, 0.6)
      const target = layers.mergeLayerDown(above.id)
      const ctx = layers.extractLayerCanvas(target).getContext('2d')
      const expected = hooks.expected('difference', 0.6)
      return hooks.worst(
        (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data],
        (x: number, y: number) => [...expected.getImageData(x, y, 1, 1).data],
      )
    })
    expect(merged).toBeLessThanOrEqual(4)
  })

  test('5.10.2 The screen shows the blend', async ({ vaultPage: page }) => {
    for (const mode of ['normal', 'multiply', 'overlay', 'luminosity', 'normal']) {
      await page.evaluate((mode) => {
        const layers = (window as any).__mentisTest.canvasEngine.layerManager
        layers.setLayerBlendMode(layers.getActiveLayer().id, mode)
      }, mode)
      await page.waitForTimeout(200)
      const shot = (await canvasLocator(page).screenshot()).toString('base64')
      const worst = await page.evaluate(
        async ({ shot, mode }) => {
          const hooks = (window as any).__mentisTest
          const image = new Image()
          image.src = `data:image/png;base64,${shot}`
          await image.decode()
          const canvas = document.createElement('canvas')
          canvas.width = image.width
          canvas.height = image.height
          const ctx = canvas.getContext('2d')!
          ctx.drawImage(image, 0, 0)
          const { x: left, y: top, scale } = hooks.canvasEngine.viewport
          const expected = hooks.expected(mode, 1, '#ffffff')
          return hooks.worst(
            (x: number, y: number) => [
              ...ctx.getImageData(left + x * scale.x, top + y * scale.y, 1, 1).data,
            ],
            (x: number, y: number) => [...expected.getImageData(x, y, 1, 1).data],
          )
        },
        { shot, mode },
      )
      expect(worst, mode).toBeLessThanOrEqual(4)
    }
  })

  /** What is on screen at canvas-space points, one RGB each. */
  async function onScreen(page: Page, points: [number, number][]): Promise<number[][]> {
    await page.waitForTimeout(200)
    const shot = (await canvasLocator(page).screenshot()).toString('base64')
    return page.evaluate(
      async ({ shot, points }) => {
        const image = new Image()
        image.src = `data:image/png;base64,${shot}`
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(image, 0, 0)
        const { x: left, y: top, scale } = (window as any).__mentisTest.canvasEngine.viewport
        return points.map(([x, y]) => [
          ...ctx.getImageData(left + x * scale.x, top + y * scale.y, 1, 1).data.slice(0, 3),
        ])
      },
      { shot, points },
    )
  }

  function worstOf(a: number[][], b: number[][]): number {
    return Math.max(...a.flatMap((px, i) => px.map((value, c) => Math.abs(value - b[i][c]))))
  }

  test('5.10.3 A stroke and a moving selection look the same before and after', async ({
    vaultPage: page,
  }) => {
    const looks: [string, number][] = [
      ['difference', 0.6],
      ['normal', 0.6],
    ]
    // Down each bar: over the solid band, the see-through one and neither.
    const lines = [130, 190, 250]
    const points = lines.flatMap((x) =>
      [90, 130, 150, 170, 190, 215, 235, 290].map((y): [number, number] => [x, y]),
    )
    /** Draw down line `x`, and compare the screen before and after pen-up. */
    async function strokeDown(x: number, name: string) {
      await page.keyboard.press('b')
      const before = await onScreen(page, points)
      await page.mouse.move(...(await canvasToScreen(page, x, 50)))
      await page.mouse.down()
      await page.mouse.move(...(await canvasToScreen(page, x, 350)), { steps: 8 })
      const live = await onScreen(page, points)
      await page.mouse.up()
      const done = await onScreen(page, points)
      expect(worstOf(before, live), `${name} shows`).toBeGreaterThan(20)
      expect(worstOf(live, done), name).toBeLessThanOrEqual(4)
    }

    for (const [i, [mode, opacity]] of looks.entries()) {
      const name = `${mode} ${opacity}`
      await page.evaluate(
        async ({ mode, opacity }) => {
          const { canvasEngine, above } = (window as any).__mentisTest
          const layers = canvasEngine.layerManager
          const { id } = layers.getActiveLayer()
          const png = await new Promise((resolve) => above.toBlob(resolve))
          await layers.restoreLayerFromBlob(id, png)
          layers.setLayerBlendMode(id, mode)
          layers.setLayerOpacity(id, opacity)
        },
        { mode, opacity },
      )
      await strokeDown(lines[i], `${name}: stroke`)

      await page.keyboard.press('m')
      await dragCanvas(page, 90, 110, 380, 270)
      await page.mouse.move(...(await canvasToScreen(page, 200, 190)))
      await page.mouse.down()
      await page.mouse.move(...(await canvasToScreen(page, 220, 195)), { steps: 4 })
      const moving = await onScreen(page, points)
      expect((await selectionState(page)).isMoving, name).toBe(true)
      await page.mouse.up()
      expect(worstOf(moving, await onScreen(page, points)), `${name}: move`).toBeLessThanOrEqual(4)

      await strokeDown(lines[(i + 1) % 3], `${name}: stroke inside the selection`)
      await page.keyboard.press('m')
      await page.keyboard.press('Escape')
    }
  })
})
