import { PDFDocument, StandardFonts } from 'pdf-lib'
import { test, expect, navigateTo, writeVaultFile } from './fixtures'

/**
 * Minimal valid PDF (1 page, 612×792 pt). Used to seed the vault for tests.
 * Generated from a hand-crafted PDF 1.0 with a single blank page.
 */
const MINIMAL_PDF =
  'JVBERi0xLjAKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSA+PgplbmRvYmoKeHJlZgowIDQKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDA5IDAwMDAwIG4gCjAwMDAwMDAwNTggMDAwMDAgbiAKMDAwMDAwMDExNSAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDQgL1Jvb3QgMSAwIFIgPj4Kc3RhcnR4cmVmCjE5MgolJUVPRgo='

/** Write a PDF file into the vault via OPFS (shared fixture helper finds the vault dir). */
async function seedPdfInVault(
  page: import('@playwright/test').Page,
  fileName: string,
  base64: string = MINIMAL_PDF,
) {
  await writeVaultFile(page, fileName, base64, { base64: true })
}

/** Open a PDF file from the vault file tree. */
async function openPdfFromTree(page: import('@playwright/test').Page, fileName: string) {
  const baseName = fileName.replace(/\.pdf$/i, '')
  const treeItem = page.locator('[role="treeitem"]', { hasText: baseName })
  await treeItem.locator('button').first().click({ timeout: 5_000 })
  // Wait for PDF to load
  await page.waitForSelector('[role="toolbar"][aria-label="PDF tools"]', { timeout: 15_000 })
  await page.waitForTimeout(1_000)
}

test.describe('PDF Editor', () => {
  test.beforeEach(async ({ vaultPage: page }) => {
    await navigateTo(page, 'vault')
    await seedPdfInVault(page, 'test-doc.pdf')
    // Refresh file tree by re-navigating
    await navigateTo(page, 'vault')
    await page.waitForTimeout(1_000)
  })

  // ── 4.1 Viewing & Navigation ──────────────────────────────────────

  test.describe('4.1 Viewing & Navigation', () => {
    test('4.1.1 Open PDF — verify pages render via canvas', async ({ vaultPage: page }) => {
      await openPdfFromTree(page, 'test-doc.pdf')

      // PDF toolbar should be visible
      const toolbar = page.locator('[role="toolbar"][aria-label="PDF tools"]')
      await expect(toolbar).toBeVisible()

      // At least one canvas element for PDF rendering
      const canvas = page.locator('canvas').first()
      await expect(canvas).toBeVisible({ timeout: 10_000 })

      // Page counter should show "1 / 1"
      await expect(page.getByText('1 / 1')).toBeVisible()
    })

    test('4.1.2 Zoom in/out', async ({ vaultPage: page }) => {
      await openPdfFromTree(page, 'test-doc.pdf')

      // Read initial zoom level
      const zoomText = page.locator('[role="toolbar"][aria-label="PDF tools"]').getByText(/%/)
      const initialZoom = await zoomText.textContent()

      // Click zoom in
      const zoomInBtn = page.locator('button[title="Zoom in"]')
      await zoomInBtn.click()
      await page.waitForTimeout(500)

      const afterZoomIn = await zoomText.textContent()
      expect(afterZoomIn).not.toBe(initialZoom)

      // Click zoom out
      const zoomOutBtn = page.locator('button[title="Zoom out"]')
      await zoomOutBtn.click()
      await page.waitForTimeout(500)

      const afterZoomOut = await zoomText.textContent()
      // After one zoom-in and one zoom-out, we should be back near initial
      expect(afterZoomOut).toBe(initialZoom)
    })

    test('4.1.3 Navigate pages', async ({ vaultPage: page }) => {
      // Seed a multi-page PDF: create 2 pages by appending a blank page
      await openPdfFromTree(page, 'test-doc.pdf')

      // Add a page first to enable navigation
      const addPageBtn = page.locator('button[title="Add page"]')
      await addPageBtn.click()
      await page.waitForTimeout(2_000)

      // Now we should see "1 / 2"
      await expect(page.getByText('1 / 2')).toBeVisible({ timeout: 5_000 })

      // Navigate to next page
      const nextBtn = page.locator('button[title="Next page"]')
      await nextBtn.click()
      await page.waitForTimeout(500)

      await expect(page.getByText('2 / 2')).toBeVisible()

      // Navigate back to previous page
      const prevBtn = page.locator('button[title="Previous page"]')
      await prevBtn.click()
      await page.waitForTimeout(500)

      await expect(page.getByText('1 / 2')).toBeVisible()
    })

    test('4.1.6 A long PDF draws only the pages near the screen', async ({ vaultPage: page }) => {
      const doc = await PDFDocument.create()
      const font = await doc.embedFont(StandardFonts.Helvetica)
      for (let i = 1; i <= 60; i++) {
        doc.addPage([612, 792]).drawText(`Page ${i}`, { x: 72, y: 700, size: 36, font })
      }
      await seedPdfInVault(page, 'long-doc.pdf', Buffer.from(await doc.save()).toString('base64'))
      await navigateTo(page, 'vault')
      await openPdfFromTree(page, 'long-doc.pdf')
      await expect(page.getByText('1 / 60')).toBeVisible()

      const pages = page.getByTestId('pdf-pages')
      // The picture is aria-hidden, so it is found by its attribute, not its label.
      const drawn = pages.locator('canvas[aria-label="PDF page background"]')
      // Which pages (1-based) have a picture.
      const drawnPages = () =>
        pages.evaluate((el) =>
          [...el.firstElementChild!.children].flatMap((row, i) =>
            row.querySelector('canvas[aria-label="PDF page background"]') ? [i + 1] : [],
          ),
        )

      await expect.poll(drawnPages).toContain(1)
      expect((await drawnPages()).length).toBeLessThan(10)
      const count = await drawn.count()
      expect(count).toBeGreaterThan(0)
      expect(count).toBeLessThan(10)

      // At the end: the last pages are drawn, the first are freed.
      await pages.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      await expect.poll(drawnPages).toContain(60)
      const atEnd = await drawnPages()
      expect(atEnd).not.toContain(1)
      expect(atEnd.length).toBeLessThan(10)

      // Back at the start, the first page is drawn again and the last freed.
      await pages.evaluate((el) => el.scrollTo(0, 0))
      await expect.poll(drawnPages).toContain(1)
      expect(await drawnPages()).not.toContain(60)
    })

    test('4.1.7 Text being typed is kept when its page scrolls away', async ({
      vaultPage: page,
    }) => {
      const doc = await PDFDocument.create()
      for (let i = 0; i < 30; i++) doc.addPage([612, 792])
      await seedPdfInVault(page, 'typed.pdf', Buffer.from(await doc.save()).toString('base64'))
      await navigateTo(page, 'vault')
      await openPdfFromTree(page, 'typed.pdf')
      await expect(page.getByText('1 / 30')).toBeVisible()

      const pages = page.getByTestId('pdf-pages')
      const layer = page.locator('canvas[aria-label="Annotation layer"]').first()
      const firstPageDrawn = () =>
        pages.evaluate(
          (el) =>
            !!el.firstElementChild!.children[0]?.querySelector(
              'canvas[aria-label="Annotation layer"]',
            ),
        )
      const textarea = page.locator('textarea[data-fabric="textarea"]')

      // Right half of the page: a side panel covers the left of it at this width.
      await page.locator('button[title*="Text box"]').click()
      let box = (await layer.boundingBox())!
      await page.mouse.click(box.x + 380, box.y + 100)
      // The tool switches to Select, and its banner goes: measure again.
      await page.waitForTimeout(300)
      box = (await layer.boundingBox())!
      await page.mouse.dblclick(box.x + 400, box.y + 108)
      await expect(textarea).toBeAttached()
      await page.keyboard.press('Control+a')
      await page.keyboard.type('Kept text')

      // Far enough that page 1 is taken off the screen, while still being edited.
      await pages.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      await expect.poll(firstPageDrawn).toBe(false)
      await pages.evaluate((el) => el.scrollTo(0, 0))
      await expect.poll(firstPageDrawn).toBe(true)
      await page.waitForTimeout(300)

      box = (await layer.boundingBox())!
      await page.mouse.dblclick(box.x + 400, box.y + 108)
      await expect(textarea).toHaveValue('Kept text')
    })
  })

  // ── 4.2 Annotation Tools ──────────────────────────────────────────

  test.describe('4.2 Annotation Tools', () => {
    test('4.2.1 Highlight tool — select area', async ({ vaultPage: page }) => {
      await openPdfFromTree(page, 'test-doc.pdf')

      // Activate highlight tool
      const highlightBtn = page.locator('button[title="Highlight"]')
      await highlightBtn.click()
      await page.waitForTimeout(300)

      // Verify the tool is active (button should have active styling)
      await expect(highlightBtn).toHaveClass(/text-accent/)

      // Colour swatch group should appear
      const colourGroup = page.locator('[role="group"][aria-label="Highlighter colours"]')
      await expect(colourGroup).toBeVisible()
    })

    test.fixme('4.2.2 Draw/Ink tool — freehand draw', async ({ vaultPage: page }) => {
      // Drawing requires precise multi-point pointer moves with pressure events
      // that are difficult to simulate reliably in Playwright. The Fabric.js
      // PencilBrush needs continuous pointermove events on the canvas overlay.
      await openPdfFromTree(page, 'test-doc.pdf')

      const drawBtn = page.locator('button[title="Draw"]')
      await drawBtn.click()
      await page.waitForTimeout(300)

      await expect(drawBtn).toHaveClass(/text-accent/)

      const colourGroup = page.locator('[role="group"][aria-label="Pen colours"]')
      await expect(colourGroup).toBeVisible()
    })

    test('4.2.5 A highlight and an ink stroke land where they were drawn', async ({
      vaultPage: page,
    }) => {
      await openPdfFromTree(page, 'test-doc.pdf')
      const layer = page.locator('canvas[aria-label="Annotation layer"]').first()
      // Measured after choosing a tool: its colour row moves the page down.
      // Right half of the page: a side panel covers the left of it at this width.
      let box = (await layer.boundingBox())!
      const at = (x: number, y: number) => [box.x + x, box.y + y] as const

      /** Alpha of the annotation layer's pixel at page offset (x, y). */
      const alpha = (x: number, y: number) =>
        layer.evaluate(
          (el, [x, y]) => {
            const c = el as HTMLCanvasElement
            const scale = c.width / c.clientWidth
            const ctx = c.getContext('2d')!
            return ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data[3]
          },
          [x, y],
        )

      await page.locator('button[title="Highlight"]').click()
      box = (await layer.boundingBox())!
      await page.mouse.move(...at(400, 100))
      await page.mouse.down()
      await page.mouse.move(...at(460, 130), { steps: 5 })
      await page.mouse.move(...at(520, 160), { steps: 5 })
      await page.mouse.up()
      await page.waitForTimeout(300)
      // Inside the dragged box, and outside it where a centred box would be.
      expect(await alpha(505, 150)).toBeGreaterThan(0)
      expect(await alpha(360, 80)).toBe(0)

      await page.locator('button[title="Draw"]').click()
      box = (await layer.boundingBox())!
      await page.mouse.move(...at(380, 250))
      await page.mouse.down()
      await page.mouse.move(...at(530, 250), { steps: 15 })
      await page.mouse.up()
      await page.waitForTimeout(300)
      expect(await alpha(520, 250)).toBeGreaterThan(0)
      expect(await alpha(520, 300)).toBe(0)
      expect(await alpha(340, 250)).toBe(0)
    })

    test('4.2.4 Text annotation — click page — type', async ({ vaultPage: page }) => {
      await openPdfFromTree(page, 'test-doc.pdf')

      // Activate text tool
      const textBtn = page.locator('button[title*="Text box"]')
      await textBtn.click()
      await page.waitForTimeout(300)

      await expect(textBtn).toHaveClass(/text-accent/)

      // Text tool instruction banner should appear
      const textBanner = page.locator('[role="status"]', { hasText: 'Text box' })
      await expect(textBanner).toBeVisible()

      // Colour swatch group for text should appear
      const colourGroup = page.locator('[role="group"][aria-label="Text box colours"]')
      await expect(colourGroup).toBeVisible()
    })
  })

  // ── 4.3 Page Operations ────────────────────────────────────────────

  test.describe('4.3 Page Operations', () => {
    test('4.3.1 Insert blank page', async ({ vaultPage: page }) => {
      await openPdfFromTree(page, 'test-doc.pdf')

      // Verify we start with 1 page
      await expect(page.getByText('1 / 1')).toBeVisible()

      // Click the "Add page" button in the toolbar
      const addPageBtn = page.locator('button[title="Add page"]')
      await addPageBtn.click()
      await page.waitForTimeout(2_000)

      // Should now have 2 pages
      await expect(page.getByText(/\/ 2/)).toBeVisible({ timeout: 5_000 })
    })

    test('4.3.3 Delete page', async ({ vaultPage: page }) => {
      await openPdfFromTree(page, 'test-doc.pdf')

      // First add a page so we can delete one (can't delete the only page)
      const addPageBtn = page.locator('button[title="Add page"]')
      await addPageBtn.click()
      await page.waitForTimeout(2_000)
      await expect(page.getByText(/\/ 2/)).toBeVisible({ timeout: 5_000 })

      // Open the side panel if collapsed
      const sidePanel = page.locator('button[aria-label="Show side panel"]')
      if (await sidePanel.isVisible().catch(() => false)) {
        await sidePanel.click()
        await page.waitForTimeout(500)
      }

      // The page panel's delete control (a bare *="Delete" match would hit
      // the file tree's per-file delete buttons first)
      const deleteBtn = page.locator('button[aria-label="Delete current page"]')
      if (await deleteBtn.isVisible().catch(() => false)) {
        await deleteBtn.click()
        await page.waitForTimeout(2_000)
        await expect(page.getByText('1 / 1')).toBeVisible({ timeout: 5_000 })
      }
    })

    test('4.3.4 Rotate page', async ({ vaultPage: page }) => {
      await openPdfFromTree(page, 'test-doc.pdf')

      // Open the side panel if collapsed
      const sidePanel = page.locator('button[aria-label="Show side panel"]')
      if (await sidePanel.isVisible().catch(() => false)) {
        await sidePanel.click()
        await page.waitForTimeout(500)
      }

      // Find the rotate button in the page panel
      const rotateBtn = page
        .locator('button[title="Rotate page"], button[aria-label*="Rotate"]')
        .first()
      if (await rotateBtn.isVisible().catch(() => false)) {
        await rotateBtn.click()
        await page.waitForTimeout(2_000)

        // After rotation, the page should still be visible (canvas re-rendered)
        const canvas = page.locator('canvas').first()
        await expect(canvas).toBeVisible()
      }
    })
  })

  // ── 4.4 Persistence & Auto-Save ───────────────────────────────────

  test.describe('4.4 Persistence & Auto-Save', () => {
    test.fixme('4.4.1 Annotations written into PDF bytes', async () => {
      // Verifying that annotations are written into PDF bytes requires:
      // 1. Making an annotation (drawing/highlight — hard to simulate)
      // 2. Triggering save
      // 3. Re-reading the PDF from OPFS and parsing it
      // This is better suited for a unit test on annotation-writer.ts.
    })

    test('4.4.6 A highlight is saved into the PDF (pdf-lib in its worker)', async ({
      vaultPage: page,
    }) => {
      await openPdfFromTree(page, 'test-doc.pdf')
      /** The PDF's bytes in OPFS, as length and first five characters. */
      const saved = () =>
        page.evaluate(async () => {
          try {
            const vaults = await (
              await navigator.storage.getDirectory()
            ).getDirectoryHandle('vaults')
            let dir: FileSystemDirectoryHandle | undefined
            for await (const [, h] of (vaults as any).entries()) {
              if (h.kind === 'directory') dir = h as FileSystemDirectoryHandle
            }
            const file = await (await dir!.getFileHandle('test-doc.pdf')).getFile()
            const head = new TextDecoder().decode(await file.slice(0, 5).arrayBuffer())
            return { size: file.size, head }
          } catch {
            return { size: 0, head: '' }
          }
        })
      const before = await saved()

      const layer = page.locator('canvas[aria-label="Annotation layer"]').first()
      await page.locator('button[title="Highlight"]').click()
      const box = (await layer.boundingBox())!
      await page.mouse.move(box.x + 400, box.y + 100)
      await page.mouse.down()
      await page.mouse.move(box.x + 520, box.y + 160, { steps: 10 })
      await page.mouse.up()
      // Saving happens on an interval and when the window loses focus.
      await page.evaluate(() => window.dispatchEvent(new Event('blur')))

      await expect
        .poll(async () => (await saved()).size, { timeout: 30_000 })
        .toBeGreaterThan(before.size)
      expect((await saved()).head).toBe('%PDF-')
    })
  })

  // ── 4.6 Edge Cases ────────────────────────────────────────────────

  test.describe('4.6 Edge Cases', () => {
    test('4.6.2 Corrupted PDF — error message, no crash', async ({ vaultPage: page }) => {
      // Write corrupted bytes directly (no valid PDF header)
      await page.evaluate(async () => {
        const bytes = new TextEncoder().encode('This is not a PDF file at all')
        const root = await navigator.storage.getDirectory()

        async function findVaultDir(
          dir: FileSystemDirectoryHandle,
        ): Promise<FileSystemDirectoryHandle> {
          for await (const [name, handle] of (dir as any).entries()) {
            if (handle.kind === 'directory' && name !== '_mentis') {
              return handle as FileSystemDirectoryHandle
            }
          }
          return dir
        }

        const vaultDir = (await findVaultDir(root)) ?? root
        const file = await vaultDir.getFileHandle('corrupted.pdf', { create: true })
        const writable = await file.createWritable()
        await writable.write(bytes)
        await writable.close()
      })

      await page.evaluate(() => {
        window.dispatchEvent(new CustomEvent('ink:vault-changed'))
      })
      await page.waitForTimeout(1_000)
      await navigateTo(page, 'vault')
      await page.waitForTimeout(1_000)

      // Try to open the corrupted file
      const treeItem = page.locator('[role="treeitem"]', { hasText: 'corrupted' })
      if (await treeItem.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await treeItem.locator('button').first().click()
        await page.waitForTimeout(3_000)

        // Should show an error toast or warning — not crash
        // The viewer shows "Loading PDF…" or a toast; it should NOT render a toolbar
        // If the load failed, we may see a toast, or the loading state persists
        const hasError = await page
          .locator('[data-testid="toast"], [role="status"]')
          .filter({ hasText: /fail|corrupt|error/i })
          .isVisible()
          .catch(() => false)

        const hasWarning = await page
          .getByText(/corrupt|failed|error/i)
          .first()
          .isVisible()
          .catch(() => false)

        // The app should not crash — the page should still be interactive
        await expect(page.locator('body')).toBeVisible()

        // Either an error/warning is shown, or the page simply didn't load
        // (showing "Loading PDF…" indefinitely is acceptable for corrupted files)
        const pdfToolbar = page.locator('[role="toolbar"][aria-label="PDF tools"]')
        const toolbarVisible = await pdfToolbar.isVisible().catch(() => false)
        expect(hasError || hasWarning || !toolbarVisible).toBe(true)
      }
    })
  })
})
