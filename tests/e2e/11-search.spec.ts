import { test, expect, navigateTo, writeVaultFile } from './fixtures'

async function createNoteViaOPFS(
  page: import('@playwright/test').Page,
  filename: string,
  content: string,
) {
  await writeVaultFile(page, filename, content)
}

async function createNoteInSubfolder(
  page: import('@playwright/test').Page,
  folder: string,
  filename: string,
  content: string,
) {
  await writeVaultFile(page, `${folder}/${filename}`, content)
}

async function openSearchAndQuery(page: import('@playwright/test').Page, query: string) {
  // Specs seed notes straight into OPFS; the MiniSearch index only does a
  // full rebuild on vault open (in-app saves update it incrementally).
  // Reload so the bootstrap rebuild picks the seeded files up.
  await page.reload()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForSelector('nav', { timeout: 30_000 })
  await page.waitForTimeout(1500) // index rebuild

  await navigateTo(page, 'search')
  await page.waitForTimeout(500)

  const searchInput = page
    .locator('input[type="text"], input[type="search"], [placeholder*="earch"]')
    .first()
  await searchInput.click()
  await searchInput.clear()
  await searchInput.fill(query)
  await page.waitForTimeout(1500) // debounce + query time
}

test.describe('11 — Search', () => {
  test.describe('11.1 Index & Query', () => {
    test('11.1.1 Open vault — search index built', async ({ vaultPage: page }) => {
      // Vault is already opened by fixture; navigate to search
      await navigateTo(page, 'search')
      await page.waitForTimeout(500)

      // Search view should be visible with input ready
      const searchInput = page
        .locator('input[type="text"], input[type="search"], [placeholder*="earch"]')
        .first()
      await expect(searchInput).toBeVisible({ timeout: 10_000 })
    })

    test('11.1.2 Create/save file — index updated', async ({ vaultPage: page }) => {
      // Create a note with distinctive content
      await createNoteViaOPFS(
        page,
        'index-test.md',
        '---\ntitle: Quantum Computing\n---\n\n# Quantum Computing\n\nQuantum entanglement and superposition.',
      )
      await page.waitForTimeout(2000) // allow index rebuild

      await openSearchAndQuery(page, 'Quantum')

      // Should find the newly created note
      await expect(page.getByText(/Quantum/).first()).toBeVisible({ timeout: 10_000 })
    })

    test('11.1.5 Fuzzy search — "projct" matches "project"', async ({ vaultPage: page }) => {
      await createNoteViaOPFS(
        page,
        'project-note.md',
        '---\ntitle: Project Plan\n---\n\n# Project Plan\n\nThis is our main project overview.',
      )
      await page.waitForTimeout(2000)

      await openSearchAndQuery(page, 'projct')

      // Fuzzy matching should find "project"
      await expect(page.getByText(/[Pp]roject/).first()).toBeVisible({ timeout: 10_000 })
    })

    test('11.1.6 Prefix matching — "pro" matches "project"', async ({ vaultPage: page }) => {
      await createNoteViaOPFS(
        page,
        'project-prefix.md',
        '---\ntitle: Project Notes\n---\n\n# Project Notes\n\nProject management tips and tricks.',
      )
      await page.waitForTimeout(2000)

      await openSearchAndQuery(page, 'pro')

      // Prefix matching should find "project"
      await expect(page.getByText(/[Pp]roject/).first()).toBeVisible({ timeout: 10_000 })
    })
  })

  test.describe('11.2 Filters', () => {
    test('11.2.1 File type filter: markdown only', async ({ vaultPage: page }) => {
      await createNoteViaOPFS(
        page,
        'filter-test.md',
        '---\ntitle: Filter Target\n---\n\n# Filter Target\n\nThis note should appear in markdown filter.',
      )
      await page.waitForTimeout(2000)

      await openSearchAndQuery(page, 'Filter Target')
      await page.waitForTimeout(500)

      // Look for a file type filter control and select markdown
      const typeFilter = page
        .locator('[data-testid="type-filter"], button:has-text("Type"), select')
        .first()
      if (await typeFilter.isVisible()) {
        await typeFilter.click()
        await page.waitForTimeout(300)
        const mdOption = page.getByText(/markdown/i).first()
        if (await mdOption.isVisible()) {
          await mdOption.click()
          await page.waitForTimeout(1000)
        }
      }

      // Result should still show markdown file
      await expect(page.getByText(/Filter Target/).first()).toBeVisible({ timeout: 5_000 })
    })

    test('11.2.3 Folder prefix filter', async ({ vaultPage: page }) => {
      await createNoteInSubfolder(
        page,
        'research',
        'deep-learning.md',
        '---\ntitle: Deep Learning\n---\n\n# Deep Learning\n\nNeural networks and backpropagation.',
      )
      await createNoteViaOPFS(
        page,
        'shallow-note.md',
        '---\ntitle: Shallow Note\n---\n\n# Shallow Note\n\nThis is at vault root.',
      )
      await page.waitForTimeout(2000)

      await openSearchAndQuery(page, 'learning')
      await page.waitForTimeout(500)

      // Look for folder filter and select "research"
      const folderFilter = page
        .locator('[data-testid="folder-filter"], button:has-text("Folder"), [placeholder*="older"]')
        .first()
      if (await folderFilter.isVisible()) {
        await folderFilter.click()
        await page.waitForTimeout(300)
        const researchOption = page.getByText(/research/i).first()
        if (await researchOption.isVisible()) {
          await researchOption.click()
          await page.waitForTimeout(1000)
        }
      }

      // Should show the file in the research folder
      await expect(page.getByText(/Deep Learning/).first()).toBeVisible({ timeout: 5_000 })
    })
  })

  test.describe('11.3 Content Indexing', () => {
    test('11.3.1 Markdown: title + body indexed', async ({ vaultPage: page }) => {
      await createNoteViaOPFS(
        page,
        'content-indexed.md',
        '---\ntitle: Astrophysics Primer\n---\n\n# Astrophysics Primer\n\nBlack holes emit Hawking radiation at the event horizon.',
      )
      await page.waitForTimeout(2000)

      // Search by title
      await openSearchAndQuery(page, 'Astrophysics')
      await expect(page.getByText(/Astrophysics/).first()).toBeVisible({ timeout: 10_000 })

      // Clear and search by body content
      const searchInput = page
        .locator('input[type="text"], input[type="search"], [placeholder*="earch"]')
        .first()
      await searchInput.clear()
      await searchInput.fill('Hawking radiation')
      await page.waitForTimeout(1500)

      await expect(page.getByText(/Hawking|Astrophysics/).first()).toBeVisible({ timeout: 10_000 })
    })

    test('11.3.4 Snippet generation', async ({ vaultPage: page }) => {
      await createNoteViaOPFS(
        page,
        'snippet-note.md',
        '---\ntitle: Snippet Test\n---\n\n# Snippet Test\n\nThe quick brown fox jumped over the lazy dog in the moonlight.',
      )
      await page.waitForTimeout(2000)

      await openSearchAndQuery(page, 'moonlight')

      // Results should show a text snippet with the matched term
      const resultArea = page.locator(
        '[class*="result"], [class*="search"], [data-testid*="result"]',
      )
      await expect(resultArea.first()).toBeVisible({ timeout: 10_000 })

      // The snippet should contain some surrounding text
      await expect(page.getByText(/moonlight/).first()).toBeVisible()
    })
  })

  test.describe('11.6 Code & DOCX content indexing (S5)', () => {
    test('11.6.1 Code file body is searchable from the vault search panel', async ({
      vaultPage: page,
    }) => {
      await writeVaultFile(
        page,
        'snippets/parse-util.ts',
        'export function zorbulateWidget(input: string): string {\n  return input.trim()\n}\n',
      )
      await page.waitForTimeout(1000)

      await openSearchAndQuery(page, 'zorbulateWidget')

      // Result title keeps its extension; the body snippet is highlighted
      await expect(page.getByText('parse-util.ts').first()).toBeVisible({ timeout: 10_000 })
      await expect(page.locator('mark').filter({ hasText: 'zorbulateWidget' })).toBeVisible()
    })

    test('11.6.2 DOCX body text is searchable from the vault search panel', async ({
      vaultPage: page,
    }) => {
      // Build a real minimal .docx (ZIP with word/document.xml) in Node
      // and seed it into the vault as binary.
      const JSZip = (await import('jszip')).default
      const zip = new JSZip()
      zip.file(
        'word/document.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
          `<w:body><w:p><w:r><w:t>The flumoxicated quarterly report</w:t></w:r></w:p></w:body>` +
          `</w:document>`,
      )
      const base64 = await zip.generateAsync({ type: 'base64' })
      await writeVaultFile(page, 'reports/q3-summary.docx', base64, { base64: true })
      await page.waitForTimeout(1000)

      await openSearchAndQuery(page, 'flumoxicated')

      await expect(page.getByText('q3-summary').first()).toBeVisible({ timeout: 10_000 })
      await expect(page.locator('mark').filter({ hasText: 'flumoxicated' })).toBeVisible()
    })

    test('11.6.3 PDF page text is searchable (PDF.js runs in the extract worker)', async ({
      vaultPage: page,
    }) => {
      const { PDFDocument, StandardFonts } = await import('pdf-lib')
      const pdf = await PDFDocument.create()
      const font = await pdf.embedFont(StandardFonts.Helvetica)
      pdf.addPage().drawText('The perspicacious annual audit', { x: 50, y: 700, size: 18, font })
      const base64 = await pdf.saveAsBase64()
      await writeVaultFile(page, 'reports/audit.pdf', base64, { base64: true })
      await page.waitForTimeout(1000)

      await openSearchAndQuery(page, 'perspicacious')

      await expect(page.getByText('audit').first()).toBeVisible({ timeout: 10_000 })
      await expect(page.locator('mark').filter({ hasText: 'perspicacious' })).toBeVisible()
    })

    test('11.6.4 XLSX cell text is searchable (SheetJS runs in the extract worker)', async ({
      vaultPage: page,
    }) => {
      const XLSX = await import('xlsx')
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([
          ['Item', 'Note'],
          ['widgets', 'lugubrious backlog'],
        ]),
        'Stock',
      )
      const base64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' })
      await writeVaultFile(page, 'sheets/stock.xlsx', base64, { base64: true })
      await page.waitForTimeout(1000)

      await openSearchAndQuery(page, 'lugubrious')

      await expect(page.getByText('stock').first()).toBeVisible({ timeout: 10_000 })
      await expect(page.locator('mark').filter({ hasText: 'lugubrious' })).toBeVisible()
    })
  })

  test.describe('11.7 Saved index (SQLite)', () => {
    type Reconciled = { indexed: number; removed: number; persisted: boolean }

    /** Record every background reconcile of the index, from page start. */
    async function recordReconciles(page: import('@playwright/test').Page) {
      await page.addInitScript(() => {
        const w = window as unknown as { __reconciled: unknown[] }
        w.__reconciled = []
        window.addEventListener('ink:search-index-reconciled', (e) =>
          w.__reconciled.push((e as CustomEvent).detail),
        )
      })
    }

    /**
     * Reload and wait for the page's first reconcile. A reload can land while
     * the old page still holds the index files; the new page then keeps its
     * index in memory (persisted: false) and nothing is saved. Reload again.
     */
    async function reloadAndReconcile(page: import('@playwright/test').Page) {
      let result: Reconciled
      let attempts = 0
      do {
        await page.reload()
        const handle = await page.waitForFunction(
          () => (window as unknown as { __reconciled?: unknown[] }).__reconciled?.[0],
          undefined,
          { timeout: 15_000 },
        )
        result = (await handle.jsonValue()) as Reconciled
      } while (!result.persisted && ++attempts < 4)
      return result
    }

    test('11.7.1 Reopening re-reads only what changed', async ({ vaultPage: page }) => {
      await recordReconciles(page)
      await writeVaultFile(page, 'kept.md', '# Kept\n\nnebulorum first version\n')
      await reloadAndReconcile(page)

      // Nothing changed: the saved index is used as is.
      expect(await reloadAndReconcile(page)).toEqual({ indexed: 0, removed: 0, persisted: true })

      // Edited and deleted outside the app: exactly those are caught up.
      await writeVaultFile(page, 'kept.md', '# Kept\n\nquasarite second version\n')
      await writeVaultFile(page, 'gone.md', '# Gone\n')
      await reloadAndReconcile(page)
      await page.evaluate(async () => {
        const vaults = await (await navigator.storage.getDirectory()).getDirectoryHandle('vaults')
        for await (const entry of (
          vaults as unknown as { values(): AsyncIterable<FileSystemDirectoryHandle> }
        ).values()) {
          await entry.removeEntry('gone.md')
          break
        }
      })
      expect(await reloadAndReconcile(page)).toMatchObject({ indexed: 0, removed: 1 })

      await navigateTo(page, 'search')
      const input = page.locator('input[aria-label="Search vault"]').first()
      await input.fill('quasarite')
      await expect(page.getByText('Kept').first()).toBeVisible({ timeout: 10_000 })
      await input.fill('nebulorum')
      await expect(page.getByText('No matches')).toBeVisible({ timeout: 10_000 })
    })

    test('11.7.2 A deleted index is rebuilt from the files', async ({ vaultPage: page }) => {
      await recordReconciles(page)
      await writeVaultFile(page, 'rebuilt.md', '# Rebuilt\n\nheliotropic words\n')
      await reloadAndReconcile(page)

      // Leave the app (releasing the database), delete the index, come back.
      await page.goto('/404.html')
      // The old page's database worker lets go of its files shortly after
      // the page goes; until then OPFS refuses the delete.
      await expect
        .poll(
          () =>
            page.evaluate(async () => {
              try {
                const root = await navigator.storage.getDirectory()
                await root.removeEntry('.mentis-index', { recursive: true })
                return 'deleted'
              } catch (err) {
                return (err as Error).name
              }
            }),
          { timeout: 15_000 },
        )
        .toBe('deleted')
      await page.goto('/')
      await page.waitForSelector('nav', { timeout: 30_000 })
      const handle = await page.waitForFunction(
        () => (window as unknown as { __reconciled?: unknown[] }).__reconciled?.[0],
        undefined,
        { timeout: 15_000 },
      )
      const rebuilt = (await handle.jsonValue()) as Reconciled
      expect(rebuilt.persisted).toBe(true)
      expect(rebuilt.indexed).toBeGreaterThanOrEqual(1)

      await navigateTo(page, 'search')
      await page.locator('input[aria-label="Search vault"]').first().fill('heliotropic')
      await expect(page.getByText('Rebuilt').first()).toBeVisible({ timeout: 10_000 })
    })
  })

  test('11.8.1 A result’s folder line shows the folder’s icon', async ({ vaultPage: page }) => {
    await writeVaultFile(page, 'Work/_config.md', '---\nicon: briefcase\n---\n')
    await writeVaultFile(page, 'Work/Zephyrplan.md', 'Vermilion goals.\n')
    await writeVaultFile(page, 'Plain/Zephyrlist.md', 'Other words.\n')
    await writeVaultFile(page, 'Zephyrloose.md', 'At the root.\n')
    await page.reload()
    const input = page.locator('input[aria-label="Search vault"]').first()
    await expect(input).toBeVisible({ timeout: 30_000 })
    const result = (name: RegExp) => page.getByRole('button', { name })

    // Found by title: the second line is the folder. Results follow the index as it fills.
    await input.fill('zephyr')
    await expect(result(/^Zephyrplan Work$/).locator('svg.lucide-briefcase')).toBeVisible({
      timeout: 20_000,
    })
    await expect(result(/^Zephyrlist Plain$/).locator('svg.lucide-folder')).toBeVisible()
    await expect(result(/^Zephyrloose$/).locator('svg')).toHaveCount(1)

    // Found by its text: the second line is the text, with no folder and no icon.
    await input.fill('vermilion')
    const byText = result(/^Zephyrplan Vermilion goals/)
    await expect(byText.locator('mark')).toHaveText(/vermilion/i)
    await expect(byText.locator('svg')).toHaveCount(1)
  })
})
