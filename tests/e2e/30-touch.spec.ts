import type { Page } from '@playwright/test'
import { test, expect, phoneGoTo } from './fixtures'

/**
 * Touch: swipes and press-and-hold, on a phone-sized
 * screen (the mobile project). Gestures are real touch events sent through
 * the DevTools protocol, so they reach the app as touch pointers.
 */

type Point = { x: number; y: number }

async function touchDrag(page: Page, from: Point, to: Point, opts: { holdMs?: number } = {}) {
  const cdp = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: Point) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] })
  await send('touchStart', from)
  if (opts.holdMs) await page.waitForTimeout(opts.holdMs)
  const steps = 10
  for (let i = 1; i <= steps; i++) {
    await send('touchMove', {
      x: from.x + ((to.x - from.x) * i) / steps,
      y: from.y + ((to.y - from.y) * i) / steps,
    })
    await page.waitForTimeout(16)
  }
  // Rest before lifting, as a deliberate swipe does. Lifting at full speed
  // is a fling, and a tap during a fling only stops it — Chrome sends no
  // click, so a quick tap on Undo afterwards would do nothing.
  await send('touchMove', to)
  await page.waitForTimeout(150)
  await send('touchEnd')
  await cdp.detach()
}

async function box(page: Page, locator: ReturnType<Page['locator']>) {
  const b = await locator.boundingBox()
  if (!b) throw new Error('not on screen')
  return b
}

async function addTask(page: Page, title: string, tokens = '') {
  await phoneGoTo(page, 'Tasks')
  await page.getByRole('button', { name: 'All tasks', exact: true }).tap()
  const bar = page.getByPlaceholder('Add a task...')
  await bar.fill(title + tokens)
  await bar.press('Enter')
  await expect(page.getByText(title, { exact: true })).toBeVisible({ timeout: 10_000 })
  await bar.blur()
}

test.describe('30 — Touch', () => {
  test('30.2 A sheet closes with a swipe down from its top', async ({ vaultPage: page }) => {
    // Swipe-to-close starts a moment after the shell appears.
    await expect(page.locator('html[data-touch-shell]')).toBeAttached()
    await page.getByRole('button', { name: 'Vault menu' }).tap()
    const menu = page.getByRole('dialog')
    await expect(menu).toBeVisible()
    const b = await box(page, menu)
    await touchDrag(
      page,
      { x: b.x + b.width / 2, y: b.y + 20 },
      { x: b.x + b.width / 2, y: b.y + 260 },
    )
    await expect(menu).toBeHidden()
  })

  test('30.3 Swipe a task right to complete it, left to delete it, and undo', async ({
    vaultPage: page,
  }) => {
    await addTask(page, 'Water the ferns')
    const row = page.getByRole('button', { name: /Water the ferns/ }).first()
    let b = await box(page, row)
    await touchDrag(
      page,
      { x: b.x + 40, y: b.y + b.height / 2 },
      { x: b.x + 260, y: b.y + b.height / 2 },
    )
    // Done tasks leave the list until Show done.
    await expect(row).toBeHidden()
    await page.getByRole('button', { name: /^Show done/ }).tap()
    await expect(row.getByRole('button', { name: 'Mark incomplete' })).toBeVisible()

    // Measure the row's frame: the row itself may still be sliding back from
    // the first swipe, and mid-slide its box reaches off the screen.
    b = await box(page, row.locator('..'))
    await touchDrag(
      page,
      { x: b.x + b.width - 40, y: b.y + b.height / 2 },
      { x: b.x + 20, y: b.y + b.height / 2 },
    )
    await expect(page.getByText('Water the ferns', { exact: true })).toBeHidden()
    await page.getByRole('button', { name: 'Undo' }).tap()
    await expect(page.getByText('Water the ferns', { exact: true })).toBeVisible({
      timeout: 10_000,
    })
  })

  test('30.3b A task row has nothing hidden to tap: its actions are behind a ⋯', async ({
    vaultPage: page,
  }) => {
    await addTask(page, 'Pay the rent', ' #home !1')
    const row = page
      .getByRole('main')
      .getByRole('button', { name: /Pay the rent/ })
      .first()
    const options = row.getByRole('button', { name: /^Options for Pay the rent/ })
    await expect(page.getByRole('button', { name: /^(Edit|Delete) task$/ })).toHaveCount(0)
    await expect(row.getByText('#home')).toBeVisible()

    // Just short of the ⋯, where the buttons used to be: the task opens.
    const b = await box(page, row)
    const o = await box(page, options)
    expect(Math.min(o.width, o.height)).toBeGreaterThanOrEqual(44)
    await page.touchscreen.tap(o.x - 12, b.y + b.height / 2)
    const editor = page.getByRole('dialog', { name: 'Edit Task' })
    await expect(editor).toBeVisible()
    await editor.getByRole('button', { name: 'Cancel' }).tap()
    // The very end is the ⋯.
    await page.touchscreen.tap(b.x + b.width - 20, b.y + b.height / 2)
    const menu = page.getByRole('dialog')
    await expect(menu.getByRole('button', { name: 'Edit' })).toBeVisible()
    await expect(page.getByText('Deleted “Pay the rent')).toHaveCount(0)

    await menu.getByRole('button', { name: 'Delete' }).tap()
    await expect(row).toBeHidden()
    await page.getByRole('button', { name: 'Undo' }).tap()
    await expect(row).toBeVisible()
  })

  test('30.3c A thought is deleted, brought back and moved from its ⋯', async ({
    vaultPage: page,
  }) => {
    await phoneGoTo(page, 'Thoughts')
    await page.getByRole('button', { name: 'New thought' }).tap()
    await expect(page.locator('.board-editor')).toBeFocused()
    await page.keyboard.type('Call the bank')

    // Straight from the editor, with nothing saved yet.
    const options = page.getByRole('button', { name: 'Thought options' })
    const o = await box(page, options)
    expect(Math.min(o.width, o.height)).toBeGreaterThanOrEqual(44)
    await options.tap()
    const menu = page.getByRole('dialog')
    await menu.getByRole('button', { name: 'Delete' }).tap()
    await expect(page.getByText(/board is empty/i)).toBeVisible()
    await page.getByRole('button', { name: 'Undo' }).tap()
    await expect(page.getByText('Call the bank')).toBeVisible()

    await options.tap()
    await menu.getByRole('button', { name: 'Move to Vault' }).tap()
    await expect(page.locator('.tiptap').filter({ hasText: 'Call the bank' })).toBeVisible()
  })

  test('30.4 Swipe between days in the journal', async ({ vaultPage: page }) => {
    await page.getByRole('button', { name: "Today's journal" }).tap()
    const heading = page.getByRole('heading', { level: 1 }).first()
    await expect(heading).toBeVisible({ timeout: 10_000 })
    const first = await heading.textContent()

    const b = await box(page, page.getByRole('tablist').first().or(heading).first())
    const y = b.y + b.height + 120
    await touchDrag(page, { x: 320, y }, { x: 60, y })
    await expect(heading).not.toHaveText(first ?? '')
    await touchDrag(page, { x: 60, y }, { x: 320, y })
    await expect(heading).toHaveText(first ?? '')
  })

  test('30.5 Press and hold a list item, then drag it to reorder', async ({ vaultPage: page }) => {
    await phoneGoTo(page, 'Tasks')
    await page.getByRole('button', { name: 'Lists', exact: true }).first().tap()
    await page.getByLabel('Kind of new list').selectOption({ label: 'Checklist' })
    const name = page.getByLabel('New list name')
    await name.fill('Packing')
    await name.press('Enter')
    const add = page.getByLabel('Add an item')
    for (const t of ['Passport', 'Charger', 'Socks']) {
      await add.fill(t)
      await add.press('Enter')
    }
    await add.blur()
    const items = page.getByLabel('Item', { exact: true })
    await expect(items).toHaveCount(3)

    const first = await box(page, page.locator('li[data-reorder-index="0"]'))
    const last = await box(page, page.locator('li[data-reorder-index="2"]'))
    // Hold on the grip side of the first row, then drag it below the last.
    await touchDrag(
      page,
      { x: first.x + 12, y: first.y + first.height / 2 },
      { x: first.x + 12, y: last.y + last.height - 2 },
      { holdMs: 450 },
    )
    await expect
      .poll(() => items.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)))
      .toEqual(['Charger', 'Socks', 'Passport'])
  })
})

/* ------------------------------------------------------------------ */
/*  Pen: tilt and palm rejection on the canvas                         */
/* ------------------------------------------------------------------ */

async function openCanvas(page: Page) {
  // The engine registers itself on this hook so tests can read pixels.
  await page.evaluate(() => {
    ;(window as unknown as { __mentisTest?: object }).__mentisTest = {}
  })
  await page.keyboard.press('Control+n')
  await page.getByRole('dialog').getByRole('button', { name: 'Canvas', exact: true }).tap()
  await expect(page.getByText('Loading canvas…')).toBeHidden({ timeout: 15_000 })
  await page.waitForTimeout(800)
}

/** Painted pixels on the active layer, and how wide the painted area is. */
async function layerInk(page: Page): Promise<{ px: number; width: number }> {
  return page.evaluate(() => {
    const eng = (window as any).__mentisTest?.canvasEngine
    const layer = eng.layerManager.getActiveLayer()
    const canvas = eng.layerManager.extractLayerCanvas(layer.id)
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    let px = 0
    let minX = Infinity
    let maxX = -1
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 8) {
        px++
        const x = (i / 4) % canvas.width
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
      }
    }
    return { px, width: px ? maxX - minX + 1 : 0 }
  })
}

/**
 * A pen stroke straight down from `from`, with the given tilt; `halfway` runs
 * while the pen is still down.
 */
async function penStroke(
  page: Page,
  from: Point,
  length: number,
  tiltX = 0,
  halfway?: () => Promise<void>,
) {
  const cdp = await page.context().newCDPSession(page)
  const pen = { pointerType: 'pen' as const, force: 0.8, tiltX, tiltY: 0 }
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: from.x,
    y: from.y,
    button: 'left',
    buttons: 1,
    clickCount: 1,
    ...pen,
  })
  for (let i = 1; i <= 12; i++) {
    if (i === 6) await halfway?.()
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: from.x,
      y: from.y + (length * i) / 12,
      button: 'left',
      buttons: 1,
      ...pen,
    })
  }
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: from.x,
    y: from.y + length,
    button: 'left',
    buttons: 0,
    clickCount: 1,
    ...pen,
  })
  await cdp.detach()
  await page.waitForTimeout(300)
}

/** Fingers that stay on the screen: `down` with every point touching, then `up`. */
async function touches(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  return {
    down: (points: Point[]) =>
      cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: points.map((p, id) => ({ ...p, id })),
      }),
    up: async () => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await cdp.detach()
    },
  }
}

test.describe('30 — Pen', () => {
  test('30.6 A tilted pen shades a wider line than an upright one', async ({ vaultPage: page }) => {
    await openCanvas(page)
    const b = await box(page, page.locator('[class*="overflow-hidden"] canvas').first())
    await penStroke(page, { x: b.x + b.width * 0.3, y: b.y + 40 }, 120)
    const upright = await layerInk(page)
    expect(upright.px).toBeGreaterThan(0)

    await page.keyboard.press('Control+z')
    await expect.poll(() => layerInk(page).then((s) => s.px)).toBe(0)
    await penStroke(page, { x: b.x + b.width * 0.3, y: b.y + 40 }, 120, 60)
    const tilted = await layerInk(page)
    expect(tilted.width).toBeGreaterThan(upright.width * 2)
  })

  test('30.8 Before any pen, a finger draws', async ({ vaultPage: page }) => {
    await openCanvas(page)
    const b = await box(page, page.locator('[class*="overflow-hidden"] canvas').first())
    await touchDrag(
      page,
      { x: b.x + b.width * 0.6, y: b.y + 60 },
      { x: b.x + b.width * 0.6, y: b.y + 200 },
    )
    await expect.poll(() => layerInk(page).then((s) => s.px)).toBeGreaterThan(0)
  })

  test('30.7 Once a pen is used, a finger pans instead of drawing', async ({ vaultPage: page }) => {
    await openCanvas(page)
    const b = await box(page, page.locator('[class*="overflow-hidden"] canvas').first())
    await penStroke(page, { x: b.x + b.width * 0.3, y: b.y + 40 }, 80)
    const afterPen = await layerInk(page)
    expect(afterPen.px).toBeGreaterThan(0)

    await touchDrag(
      page,
      { x: b.x + b.width * 0.6, y: b.y + 60 },
      { x: b.x + b.width * 0.6, y: b.y + 200 },
    )
    expect((await layerInk(page)).px).toBe(afterPen.px)
  })

  test('30.9 A palm that lands while the pen erases changes nothing', async ({
    vaultPage: page,
  }) => {
    await openCanvas(page)
    const b = await box(page, page.locator('[class*="overflow-hidden"] canvas').first())
    const top = { x: b.x + b.width * 0.3, y: b.y + 40 }
    await penStroke(page, top, 160)
    const drawn = await layerInk(page)
    expect(drawn.px).toBeGreaterThan(0)

    await page.keyboard.press('e')
    const palm = await touches(page)
    await penStroke(page, top, 160, 0, async () => {
      await palm.down([{ x: b.x + b.width * 0.6, y: b.y + 150 }])
      await palm.down([
        { x: b.x + b.width * 0.6, y: b.y + 150 },
        { x: b.x + b.width * 0.7, y: b.y + 170 },
      ])
    })
    await palm.up()
    expect((await layerInk(page)).px).toBe(0)

    // One undo brings back all of it, from before the palm as well as after.
    await page.keyboard.press('Control+z')
    await expect.poll(() => layerInk(page).then((s) => s.px)).toBe(drawn.px)
  })

  test('30.10 The pen draws while a palm rests on the screen', async ({ vaultPage: page }) => {
    await openCanvas(page)
    const b = await box(page, page.locator('[class*="overflow-hidden"] canvas').first())
    const top = { x: b.x + b.width * 0.3, y: b.y + 40 }
    await penStroke(page, top, 120)
    const drawn = await layerInk(page)
    await page.keyboard.press('Control+z')
    await expect.poll(() => layerInk(page).then((s) => s.px)).toBe(0)

    const palm = await touches(page)
    await palm.down([{ x: b.x + b.width * 0.6, y: b.y + 150 }])
    await penStroke(page, top, 120)
    await palm.up()
    expect((await layerInk(page)).px).toBe(drawn.px)
  })

  test("30.11 The pen's eraser end erases as wide as the eraser", async ({ vaultPage: page }) => {
    await openCanvas(page)
    const b = await box(page, page.locator('[class*="overflow-hidden"] canvas').first())
    const middle = { x: b.x + b.width * 0.4, y: b.y + 40 }
    await page.keyboard.press('g')
    await page.mouse.click(middle.x, middle.y)
    await expect.poll(() => layerInk(page).then((s) => s.px)).toBeGreaterThan(0)
    const filled = await layerInk(page)

    await page.keyboard.press('e')
    await penStroke(page, middle, 80)
    const byEraser = await layerInk(page)
    expect(byEraser.px).toBeLessThan(filled.px)
    await page.keyboard.press('Control+z')
    await expect.poll(() => layerInk(page).then((s) => s.px)).toBe(filled.px)

    // DevTools cannot send the eraser's button, so it is added on the way in.
    await page.keyboard.press('b')
    await page.evaluate(() =>
      window.addEventListener(
        'pointerdown',
        (e) => Object.defineProperty(e, 'buttons', { value: 32 }),
        { capture: true, once: true },
      ),
    )
    await penStroke(page, middle, 80)
    expect((await layerInk(page)).px).toBe(byEraser.px)
  })
})
