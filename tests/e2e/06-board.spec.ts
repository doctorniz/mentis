import { test, expect, navigateTo, readVaultFile, writeVaultFile } from './fixtures'

/**
 * Board (quick capture) E2E tests — QA plan section 6.
 *
 * The Board is a masonry-layout notice board at Ctrl+5. Thoughts are
 * markdown files in Thoughts/. They are added from the bar at the bottom;
 * cards support inline Tiptap editing, a color, and audio/image attachments.
 */

/* ------------------------------------------------------------------ */
/*  Helpers                                                           */
/* ------------------------------------------------------------------ */

/** Navigate to Board view and wait for it to stabilize. */
async function openBoard(page: import('@playwright/test').Page) {
  await navigateTo(page, 'board')
  await page.waitForTimeout(600)
  await expect(captureBar(page)).toBeVisible()
}

/** The bar docked at the bottom of Thoughts. */
function captureBar(page: import('@playwright/test').Page) {
  return page.getByRole('main').getByRole('textbox', { name: 'Capture' })
}

/** Capture a thought from the bottom bar. */
async function captureThought(page: import('@playwright/test').Page, text: string) {
  await captureBar(page).fill(text)
  await captureBar(page).press('Enter')
  await expect(captureBar(page)).toHaveValue('')
  await expect(cardByText(page, text)).toBeVisible()
}

/** Capture a thought, open it, and empty its editor. */
async function createThought(page: import('@playwright/test').Page) {
  await captureThought(page, 'New idea')
  await cardByText(page, 'New idea').locator('.board-card-prose').click()
  await expect(boardEditor(page)).toBeFocused()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
}

/** The text of the only file in Thoughts/, or '' until there is one. */
async function onlyThought(page: import('@playwright/test').Page) {
  const names = await vaultFileNames(page, 'Thoughts')
  return names.length === 1 ? readVaultFile(page, `Thoughts/${names[0]}`) : ''
}

/** What a folder of the vault holds. */
async function vaultFileNames(page: import('@playwright/test').Page, folder: string) {
  return page.evaluate(async (folder) => {
    type Dir = FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle> }
    const names: string[] = []
    try {
      const root = await navigator.storage.getDirectory()
      const vaults = (await root.getDirectoryHandle('vaults')) as Dir
      for await (const vault of vaults.values()) {
        const dir = (await (vault as Dir).getDirectoryHandle(folder)) as Dir
        for await (const entry of dir.values()) {
          if (entry.kind === 'file') names.push(entry.name)
        }
      }
    } catch {
      // Not there yet.
    }
    return names
  }, folder)
}

/** Locate a card in the masonry grid by its visible text. */
function cardByText(page: import('@playwright/test').Page, text: string) {
  return page.locator('.break-inside-avoid').filter({ hasText: text })
}

/** The inline Tiptap editor on the active card. */
function boardEditor(page: import('@playwright/test').Page) {
  return page.locator('.ProseMirror.board-editor')
}

/* ================================================================== */
/*  6.1  Thought CRUD                                                 */
/* ================================================================== */

test.describe('6.1 Thought CRUD', () => {
  test.beforeEach(async ({ vaultPage: page }) => {
    await openBoard(page)
  })

  test('6.1.1 Create new thought — card appears in masonry layout', async ({ vaultPage: page }) => {
    await createThought(page)

    // The new card should be in edit mode with the Tiptap editor mounted
    const editor = boardEditor(page)
    await expect(editor).toBeVisible({ timeout: 5_000 })

    // Type a title
    await editor.pressSequentially('# Test thought')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)

    // Card should appear in the masonry grid with readable content
    await expect(
      page.locator('.board-card-prose').filter({ hasText: 'Test thought' }),
    ).toBeVisible()
  })

  test('6.1.2 Change color — on the card and in the file', async ({ vaultPage: page }) => {
    await captureThought(page, 'Paint the shed')
    const card = cardByText(page, 'Paint the shed')
    await expect(card).toHaveClass(/bg-amber-50/)

    await card.hover()
    await card.getByRole('button', { name: 'Change color' }).click()
    await expect(card.getByRole('button', { name: 'Yellow' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await card.getByRole('button', { name: 'Blue' }).click()

    await expect(card).toHaveClass(/bg-sky-50/)
    await expect(card.getByRole('group', { name: 'Color' })).toBeHidden()
    await expect.poll(() => onlyThought(page)).toMatch(/^color: blue$/m)
    expect(await onlyThought(page)).toContain('Paint the shed')
  })

  test('6.1.2b Change color while typing — keeps the text', async ({ vaultPage: page }) => {
    await createThought(page)
    await page.keyboard.type('Half a sentence')
    const card = page.locator('.break-inside-avoid')
    await card.getByRole('button', { name: 'Change color' }).click()
    await card.getByRole('button', { name: 'Green' }).click()

    await expect(card).toHaveClass(/bg-emerald-50/)
    await expect(card).toContainText('Half a sentence')
    await expect.poll(() => onlyThought(page)).toMatch(/^color: green$/m)
    expect(await onlyThought(page)).toContain('Half a sentence')
  })

  test('6.1.3 Inline edit title — blur — verify saved', async ({ vaultPage: page }) => {
    // Create a thought
    await createThought(page)
    const editor = boardEditor(page)
    await expect(editor).toBeVisible()

    // Type a title (H1)
    await editor.pressSequentially('# Original title')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)

    // Verify the title appears in read mode
    await expect(
      page.locator('.board-card-prose').filter({ hasText: 'Original title' }),
    ).toBeVisible()

    // Click the card to re-enter edit mode
    const card = cardByText(page, 'Original title')
    await card.click()
    await page.waitForTimeout(400)

    // Modify the title — click INTO the editor first so keyboard input
    // lands there (the card click opens edit mode but may not focus it)
    const editingEditor = boardEditor(page)
    await expect(editingEditor).toBeVisible()
    await editingEditor.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('# Updated title')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)

    await expect(
      page.locator('.board-card-prose').filter({ hasText: 'Updated title' }),
    ).toBeVisible()
  })

  test('6.1.4 Inline edit body', async ({ vaultPage: page }) => {
    await createThought(page)
    const editor = boardEditor(page)
    await expect(editor).toBeVisible()

    // Type a title and body
    await editor.pressSequentially('# My thought')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await editor.pressSequentially('This is the body text.')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)

    const card = cardByText(page, 'My thought')
    await expect(card).toBeVisible()
    await expect(card).toContainText('This is the body text.')
  })

  test('6.1.5 Delete thought — removed from board', async ({ vaultPage: page }) => {
    // Create a thought with identifiable text
    await createThought(page)
    const editor = boardEditor(page)
    await expect(editor).toBeVisible()
    await editor.pressSequentially('# Delete me')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)

    // Hover over the card to reveal action buttons
    const card = cardByText(page, 'Delete me')
    await expect(card).toBeVisible()
    await card.hover()
    await page.waitForTimeout(300)

    // Click delete
    const deleteBtn = card.getByRole('button', { name: 'Delete thought' })
    await expect(deleteBtn).toBeVisible()
    await deleteBtn.click()
    await page.waitForTimeout(600)

    // Card should be removed
    await expect(cardByText(page, 'Delete me')).toBeHidden()

    // The capture bar still offers its own Undo.
    const toast = page.getByRole('status').filter({ hasText: 'Deleted the thought' })
    await toast.getByRole('button', { name: 'Undo' }).click()
    await expect(cardByText(page, 'Delete me')).toBeVisible()
  })

  test('6.1.6 Auto-save on edit — content persists after navigation', async ({
    vaultPage: page,
  }) => {
    await createThought(page)
    const editor = boardEditor(page)
    await expect(editor).toBeVisible()

    await editor.pressSequentially('# Persisted thought')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await editor.pressSequentially('Body that should persist.')
    // Blur saves (not debounced timer)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(800)

    // Navigate away and back to verify persistence
    await navigateTo(page, 'vault')
    await page.waitForTimeout(500)
    await openBoard(page)

    await expect(
      page.locator('.board-card-prose').filter({ hasText: 'Persisted thought' }),
    ).toBeVisible()
    await expect(
      page.locator('.board-card-prose').filter({ hasText: 'Body that should persist.' }),
    ).toBeVisible()
  })
})

/* ================================================================== */
/*  6.2  Image Thoughts                                               */
/* ================================================================== */

test.describe('6.2 Image Thoughts', () => {
  test('6.2.1 Photo in the bottom bar — image thought created', async ({ vaultPage: page }) => {
    await openBoard(page)
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('main').getByRole('button', { name: 'Photo', exact: true }).click()
    const picker = await chooser
    // An image is chosen, not taken: no camera on a tablet either.
    expect(await picker.element().getAttribute('capture')).toBeNull()
    await picker.setFiles({
      name: 'dot.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>'),
    })

    await expect(page.locator('[data-highlighted] img')).toHaveJSProperty('naturalWidth', 8)
    await expect(cardByText(page, 'Photo')).toHaveCount(1)
    expect(await vaultFileNames(page, 'Attachments')).toEqual([expect.stringMatching(/\.svg$/)])
    expect(await onlyThought(page)).toMatch(/!\[Photo [^\]]+\]\(Attachments\/[^)]+\.svg\)/)
  })
})

/* ================================================================== */
/*  6.3  Layout & Edge Cases                                          */
/* ================================================================== */

test.describe('6.3 Layout & Edge Cases', () => {
  test.beforeEach(async ({ vaultPage: page }) => {
    await openBoard(page)
  })

  test.fixme('6.3.1 Many thoughts — masonry reflows correctly', async () => {
    // Performance test: create 20+ thoughts and verify masonry columns
    // form correctly with no overflow. Manual verification recommended
    // for visual correctness and scroll performance.
  })

  test('6.3.2 Empty board — shows empty state', async ({ vaultPage: page }) => {
    // On a fresh vault, the board should be empty
    await expect(page.getByText('Your board is empty.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add a thought' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add image to board' })).toHaveCount(0)
    await expect(captureBar(page)).toBeVisible()
  })

  test('6.3.4 Rapid create/delete — no state desync', async ({ vaultPage: page }) => {
    // Create several thoughts rapidly
    for (let i = 0; i < 3; i++) {
      await createThought(page)
      const editor = boardEditor(page)
      await expect(editor).toBeVisible({ timeout: 3_000 })
      await editor.pressSequentially(`# Rapid ${i + 1}`)
      await page.keyboard.press('Escape')
      await page.waitForTimeout(400)
    }

    // All three should be visible
    for (let i = 0; i < 3; i++) {
      await expect(cardByText(page, `Rapid ${i + 1}`)).toBeVisible()
    }

    // Delete the middle one
    const middleCard = cardByText(page, 'Rapid 2')
    await middleCard.hover()
    await page.waitForTimeout(300)
    await middleCard.getByRole('button', { name: 'Delete thought' }).click()
    await page.waitForTimeout(600)

    // Rapid 2 gone, others remain
    await expect(cardByText(page, 'Rapid 1')).toBeVisible()
    await expect(cardByText(page, 'Rapid 2')).toBeHidden()
    await expect(cardByText(page, 'Rapid 3')).toBeVisible()

    // Navigate away and back — state should be consistent
    await navigateTo(page, 'vault')
    await page.waitForTimeout(500)
    await openBoard(page)

    await expect(cardByText(page, 'Rapid 1')).toBeVisible()
    await expect(cardByText(page, 'Rapid 2')).toBeHidden()
    await expect(cardByText(page, 'Rapid 3')).toBeVisible()
  })
})

test('6.3.5 An image linked from the Thoughts folder shows on its card', async ({
  vaultPage: page,
}) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>'
  await writeVaultFile(page, 'Thoughts/My Files/dot.svg', svg)
  await writeVaultFile(page, 'Thoughts/Dot.md', '# Dot\n\n![A dot](My%20Files/dot.svg)\n')
  await openBoard(page)
  await expect(cardByText(page, 'Dot').getByRole('img', { name: 'A dot' })).toHaveJSProperty(
    'naturalWidth',
    8,
  )
})

/* ================================================================== */
/*  6.4  Move to Vault                                                */
/* ================================================================== */

test.describe('6.4 Move to Vault', () => {
  test('6.4.1 A thought with no heading moves with the text just typed', async ({
    vaultPage: page,
  }) => {
    const note = page.getByRole('treeitem', { name: /01 Start here/ })
    await note.getByRole('button', { name: '01 Start here', exact: true }).click()
    await expect(note).toHaveAttribute('aria-selected', 'true')

    await openBoard(page)
    await expect(note).toHaveAttribute('aria-selected', 'false')

    await createThought(page)
    await boardEditor(page).pressSequentially('Call the bank')
    // Straight from the editor, with nothing saved yet.
    await page.getByRole('button', { name: 'Move to Vault' }).click()

    await expect(page.locator('.tiptap').filter({ hasText: 'Call the bank' })).toBeVisible()
    await expect(page.getByText('Could not move to vault')).toBeHidden()
    await openBoard(page)
    await expect(page.getByText('Your board is empty.')).toBeVisible()
  })
})
