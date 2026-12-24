import type { Page } from '@playwright/test'
import { test, expect, openVaultFile, readVaultFile, writeVaultFile } from './fixtures'

/**
 * A file written from outside its editor while it is open, as sync does. The
 * editor must neither write its older version back nor keep showing it.
 */

async function announce(page: Page, path: string, text: string) {
  await page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent('ink:note-written', { detail })),
    { path, text },
  )
}

/** Write the file and announce it, as sync does after a pull. */
async function syncIn(page: Page, path: string, text: string) {
  await writeVaultFile(page, path, text)
  await announce(page, path, text)
}

const body = (page: Page) => page.locator('.tiptap').first()

async function openAfterReload(page: Page, files: Record<string, string>, open: string) {
  for (const [path, text] of Object.entries(files)) await writeVaultFile(page, path, text)
  await page.reload()
  // Shortcuts work once the tree is up.
  await expect(page.getByRole('tree', { name: 'Vault file tree' })).toBeVisible()
  await openVaultFile(page, open)
}

/** Type at the end of the open note, once it has loaded. */
async function typeAtEnd(page: Page, loaded: string, text: string) {
  await expect(body(page)).toContainText(loaded)
  await body(page).click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(text)
}

test.describe('41 — Files written elsewhere', () => {
  test('41.1 Closing a note that was not edited leaves its file alone', async ({
    vaultPage: page,
  }) => {
    await openAfterReload(page, { 'Trip.md': 'Pack a hat.\n', 'Other.md': 'Other.\n' }, 'Trip.md')
    await expect(body(page)).toContainText('Pack a hat.')

    // Not announced: the editor cannot know.
    await writeVaultFile(page, 'Trip.md', 'Pack a coat.\n')
    await openVaultFile(page, 'Other.md')
    await expect(body(page)).toContainText('Other.')
    await page.waitForTimeout(1500)
    expect(await readVaultFile(page, 'Trip.md')).toBe('Pack a coat.\n')
  })

  test('41.2 An open note shows what sync brought in, and edits add to it', async ({
    vaultPage: page,
  }) => {
    await openAfterReload(page, { 'Trip.md': 'Pack a hat.\n' }, 'Trip.md')
    await expect(body(page)).toContainText('Pack a hat.')

    await syncIn(page, 'Trip.md', 'Pack a coat.\n')
    await typeAtEnd(page, 'Pack a coat.', ' And boots.')
    await expect.poll(() => readVaultFile(page, 'Trip.md')).toContain('Pack a coat. And boots.')
  })

  test('41.3 Unsaved typing is kept, and is saved', async ({ vaultPage: page }) => {
    await openAfterReload(page, { 'Trip.md': 'Pack a hat.\n' }, 'Trip.md')
    await typeAtEnd(page, 'Pack a hat.', ' And gloves.')
    // Sync leaves a file with unsaved typing alone; a late word of it must not show either.
    await announce(page, 'Trip.md', 'Pack a coat.\n')
    await expect(body(page)).toContainText('Pack a hat. And gloves.')
    await expect.poll(() => readVaultFile(page, 'Trip.md')).toContain('Pack a hat. And gloves.')
  })

  test('41.4 Typing just before switching to the source is saved', async ({ vaultPage: page }) => {
    await openAfterReload(page, { 'Trip.md': 'Pack a hat.\n', 'Other.md': 'Other.\n' }, 'Trip.md')
    await typeAtEnd(page, 'Pack a hat.', ' And gloves.')
    await page.getByRole('tab', { name: 'Source (raw markdown)' }).click()
    const source = page.getByRole('textbox', { name: 'Raw markdown source' })
    await expect(source).toContainText('And gloves.')
    await expect.poll(() => readVaultFile(page, 'Trip.md')).toContain('And gloves.')

    // The source follows sync too.
    await syncIn(page, 'Trip.md', 'Pack a coat.\n')
    await expect(source).toContainText('Pack a coat.')
    await openVaultFile(page, 'Other.md')
    await page.waitForTimeout(1000)
    expect(await readVaultFile(page, 'Trip.md')).toBe('Pack a coat.\n')
  })

  test('41.5 A list and a board show what sync brought in, and leave it on closing', async ({
    vaultPage: page,
  }) => {
    const board = (card: string) => `---\nkanban: true\n---\n\n## To do\n\n- [ ] ${card}\n`
    await openAfterReload(
      page,
      { 'Shop.list.md': '- [ ] Milk\n', 'Plan.kan.md': board('Paint'), 'Other.md': 'Other.\n' },
      'Shop.list.md',
    )
    const main = page.getByRole('main')
    const item = main.getByRole('textbox', { name: 'Item', exact: true })
    await expect(item).toHaveValue('Milk')
    await main.getByRole('checkbox').first().click()
    await expect.poll(() => readVaultFile(page, 'Shop.list.md')).toContain('[x] Milk')
    await syncIn(page, 'Shop.list.md', '- [ ] Bread\n')
    await expect(item).toHaveValue('Bread')

    await openVaultFile(page, 'Plan.kan.md')
    await expect(main.getByText('Paint')).toBeVisible()
    await syncIn(page, 'Plan.kan.md', board('Varnish'))
    await expect(main.getByText('Varnish')).toBeVisible()

    await openVaultFile(page, 'Other.md')
    await page.waitForTimeout(1000)
    expect(await readVaultFile(page, 'Shop.list.md')).toBe('- [ ] Bread\n')
    expect(await readVaultFile(page, 'Plan.kan.md')).toBe(board('Varnish'))
  })

  test('41.6 An open image follows sync, but not over unsaved adjustments', async ({
    vaultPage: page,
  }) => {
    const pixel =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='
    await writeVaultFile(page, 'Pic.png', pixel, { base64: true })
    await openVaultFile(page, 'Pic.png')
    const tools = page.getByRole('toolbar', { name: 'Image edit tools' })
    const undo = tools.getByRole('button', { name: 'Reset adjustments' })
    await expect(undo).toBeDisabled()

    const marked = () => tools.evaluate((el) => el.hasAttribute('data-seen'))
    await tools.evaluate((el) => el.setAttribute('data-seen', ''))
    await tools.getByRole('button', { name: 'Rotate 90° clockwise' }).click()
    await expect(undo).toBeEnabled()
    await announce(page, 'Pic.png', '')
    await page.waitForTimeout(500)
    await expect(undo).toBeEnabled()
    expect(await marked()).toBe(true)

    await undo.click()
    await expect(undo).toBeDisabled()
    await announce(page, 'Pic.png', '')
    await expect.poll(marked).toBe(false)
  })
})
