import type { Page } from '@playwright/test'
import {
  test,
  expect,
  enableChat,
  phoneGoTo,
  phoneHome,
  readVaultFile,
  writeVaultFile,
} from './fixtures'

/**
 * Mobile-native flows, run ONLY by the `mobile` Playwright project
 * (Pixel 5 profile: touch, mobile UA, 393×851). Everything here drives
 * the app the way a phone user does — Home's tiles and notebooks, the
 * bottom bar, sheets, taps — no Ctrl shortcuts, no static sidebars.
 * Desktop-viewport responsive checks live in 19-responsive.spec.ts.
 */

const home = (page: Page) => page.getByTestId('phone-home')
const bar = (page: Page) => page.getByTestId('phone-bar')
const header = (page: Page) => page.getByTestId('phone-header')
const list = (page: Page, name: string) => home(page).getByRole('list', { name, exact: true })
const sheet = (page: Page) => page.getByRole('dialog')
const back = (page: Page) => page.getByRole('button', { name: 'Back', exact: true }).tap()
const noteTitle = (page: Page) => page.locator('input[aria-label="Note title"]')

/** Vault files written behind the app's back, there from the next launch. */
async function seed(page: Page, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) await writeVaultFile(page, path, content)
  await page.reload()
  await expect(home(page)).toBeVisible({ timeout: 30_000 })
}

async function openPhoneSettings(page: Page) {
  await phoneHome(page)
  await page.getByRole('button', { name: 'Vault menu' }).tap()
  await sheet(page).getByRole('button', { name: 'Settings' }).tap()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('tab', { name: 'Phone' }).tap()
  return settings
}

test.describe('20 — Mobile (Pixel 5)', () => {
  test('20.1 Tiles and the vault menu reach every page, and back returns Home', async ({
    vaultPage: page,
  }) => {
    await expect(home(page)).toBeVisible()
    const pages: { label: string; probe: () => Promise<void> }[] = [
      {
        label: 'Calendar',
        probe: () => expect(page.getByRole('button', { name: 'day', exact: true })).toBeVisible(),
      },
      {
        label: 'Tasks',
        probe: () =>
          expect(page.getByRole('button', { name: 'All tasks', exact: true })).toBeVisible(),
      },
      {
        label: 'Thoughts',
        probe: () => expect(page.getByText(/board is empty/i)).toBeVisible(),
      },
      {
        label: 'Bookmarks',
        probe: () => expect(page.getByRole('button', { name: 'Open categories' })).toBeVisible(),
      },
    ]
    for (const { label, probe } of pages) {
      await phoneGoTo(page, label)
      await probe()
      await expect(header(page)).toContainText(label)
      await expect(bar(page)).toHaveCount(0)
      await back(page)
      await expect(bar(page)).toBeVisible()
    }

    await page.getByRole('button', { name: "Today's journal" }).tap()
    await expect(header(page)).toContainText('Journal')
  })

  test('20.2 New notebook, then a note in it', async ({ vaultPage: page }) => {
    await bar(page).getByRole('button', { name: 'New notebook' }).tap()
    await sheet(page).getByRole('textbox').fill('Garden')
    await sheet(page).getByRole('button', { name: 'Create' }).tap()
    await expect(home(page).getByRole('heading', { name: 'Garden' })).toBeVisible()
    await expect(home(page).getByText('No notes yet')).toBeVisible()

    await bar(page).getByRole('button', { name: 'New note' }).tap()
    await expect(page.locator('.tiptap').first()).toBeVisible({ timeout: 15_000 })
    await expect(header(page)).toContainText('Garden')

    // Back from the note is its notebook, then Home, where it counts.
    await back(page)
    await expect(list(page, 'Notes').getByRole('listitem')).toHaveCount(1)
    await back(page)
    await expect(
      list(page, 'Notebooks').getByRole('button', { name: /^Garden 1 note/ }),
    ).toBeVisible()
  })

  test('20.3 Folders are notebooks, their folders sections, root files Unfiled', async ({
    vaultPage: page,
  }) => {
    await seed(page, {
      'Recipes/Soup.md': '# Soup\n\nLentils.\n',
      'Recipes/Baking/Focaccia.md': '# Focaccia\n',
    })
    const notebooks = list(page, 'Notebooks')
    await expect(notebooks.getByRole('button', { name: /^Recipes 2 notes/ })).toBeVisible()
    // The app's own folders and those with a page are not notebooks.
    await expect(notebooks.getByText(/^(_|Thoughts|Calendar|Tasks|Journal)/)).toHaveCount(0)

    await notebooks.getByRole('button', { name: /^Recipes/ }).tap()
    await expect(list(page, 'Sections').getByRole('button', { name: /^Baking/ })).toBeVisible()
    await list(page, 'Notes').getByRole('button', { name: /^Soup/ }).tap()
    await expect(page.locator('.tiptap').first()).toContainText('Lentils', { timeout: 15_000 })
    await expect(header(page)).toContainText('Recipes')

    await phoneHome(page)
    await notebooks.getByRole('button', { name: /^Unfiled/ }).tap()
    await list(page, 'Notes')
      .getByRole('button', { name: /^Welcome/ })
      .tap()
    await expect(noteTitle(page)).toHaveValue(/Welcome/, { timeout: 15_000 })
  })

  test('20.4 Rename, star, move and delete from a note’s options', async ({ vaultPage: page }) => {
    await seed(page, { 'Recipes/Soup.md': '# Soup\n', 'Travel/Lisbon.md': '# Lisbon\n' })
    await list(page, 'Notebooks')
      .getByRole('button', { name: /^Recipes/ })
      .tap()
    const options = (name: string) => page.getByRole('button', { name: `Options for ${name}` })

    await options('Soup').tap()
    await sheet(page).getByRole('button', { name: 'Rename' }).tap()
    await sheet(page).getByRole('textbox').fill('Stew')
    await sheet(page).getByRole('textbox').press('Enter')
    await expect(options('Stew')).toBeVisible()
    await expect(options('Soup')).toHaveCount(0)

    await options('Stew').tap()
    await sheet(page).getByRole('button', { name: 'Star', exact: true }).tap()

    await options('Stew').tap()
    await sheet(page).getByRole('button', { name: 'Move', exact: true }).tap()
    await sheet(page).getByRole('button', { name: 'Travel', exact: true }).tap()
    await expect(home(page).getByText('No notes yet')).toBeVisible()

    await phoneHome(page)
    await page.getByRole('tab', { name: 'Starred' }).tap()
    await expect(list(page, 'Starred').getByRole('button', { name: /^Stew Travel/ })).toBeVisible()

    await options('Stew').tap()
    await sheet(page).getByRole('button', { name: 'Delete' }).tap()
    await expect(options('Stew')).toHaveCount(0)
  })

  test('20.4b A renamed notebook keeps its stars, its notes and the links to them', async ({
    vaultPage: page,
  }) => {
    await seed(page, {
      'Recipes/Soup.md': '# Soup\n\nCardamom pods.\n',
      'Travel/Lisbon.md': '# Lisbon\n\nSee [[Recipes/Soup]].\n',
    })
    const options = (name: string) => page.getByRole('button', { name: `Options for ${name}` })
    await list(page, 'Notebooks')
      .getByRole('button', { name: /^Recipes/ })
      .tap()
    await options('Soup').tap()
    await sheet(page).getByRole('button', { name: 'Star', exact: true }).tap()

    await page.getByRole('button', { name: 'Notebook options' }).tap()
    await sheet(page).getByRole('button', { name: 'Rename' }).tap()
    await sheet(page).getByRole('textbox').fill('Cooking')
    await sheet(page).getByRole('textbox').press('Enter')
    await expect(page.getByRole('heading', { name: 'Cooking' })).toBeVisible()
    await expect(options('Soup')).toBeVisible()

    await phoneHome(page)
    await expect(
      list(page, 'Notebooks').getByRole('button', { name: /^Cooking 1 note/ }),
    ).toBeVisible({ timeout: 15_000 })
    await page.getByRole('tab', { name: 'Starred' }).tap()
    await expect(list(page, 'Starred').getByRole('button', { name: /^Soup Cooking/ })).toBeVisible()
    await expect
      .poll(() => readVaultFile(page, 'Travel/Lisbon.md'), { timeout: 15_000 })
      .toContain('[[Cooking/Soup]]')

    // Folders with a page of their own are no place to move a note to.
    await options('Soup').tap()
    await sheet(page).getByRole('button', { name: 'Move', exact: true }).tap()
    await expect(sheet(page).getByRole('button', { name: 'Travel', exact: true })).toBeVisible()
    await expect(sheet(page).getByRole('button', { name: /^(Calendar|Thoughts)/ })).toHaveCount(0)
  })

  test('20.5 Bookmark categories drawer works with touch', async ({ vaultPage: page }) => {
    await phoneGoTo(page, 'Bookmarks')

    await page.getByRole('button', { name: 'Open categories' }).tap()
    const drawer = page.getByRole('dialog')
    await expect(drawer).toBeVisible()
    await drawer.getByRole('button', { name: 'All Bookmarks' }).tap()
    await expect(drawer).toBeHidden()
  })

  test('20.6 Calendar defaults to day view on a phone', async ({ vaultPage: page }) => {
    await phoneGoTo(page, 'Calendar')

    const dayBtn = page.getByRole('button', { name: 'day', exact: true })
    await expect(dayBtn).toBeVisible()
    expect((await dayBtn.getAttribute('class')) ?? '').toContain('bg-accent')
  })

  test('20.7 Pinch gesture zooms the canvas', async ({ vaultPage: page }) => {
    await page.getByRole('button', { name: 'Vault menu' }).tap()
    await sheet(page).getByRole('button', { name: 'New file' }).tap()
    await sheet(page).getByRole('button', { name: 'Canvas', exact: true }).tap()
    await expect(page.getByText('Loading canvas…')).toBeHidden({ timeout: 15_000 })
    await page.waitForTimeout(800)

    const readout = page.getByRole('button', { name: 'Reset zoom to 100%' })
    await expect(readout).toHaveText('100%')

    // Synthesize a real two-finger pinch-out over the drawing surface
    const surface = page.locator('canvas').first()
    const box = await surface.boundingBox()
    if (!box) throw new Error('Canvas not visible')
    const client = await page.context().newCDPSession(page)
    await client.send('Input.synthesizePinchGesture', {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      scaleFactor: 2,
      relativeSpeed: 400,
    })
    await page.waitForTimeout(500)

    const zoomed = parseInt((await readout.textContent()) ?? '100', 10)
    expect(zoomed).toBeGreaterThan(100)
  })

  test('20.8 Mentis saves a thought, and a note into the open notebook', async ({
    vaultPage: page,
  }) => {
    await seed(page, { 'Recipes/Soup.md': '# Soup\n' })
    const mentis = bar(page).getByRole('button', { name: 'Mentis' })
    await mentis.tap()
    const input = sheet(page).getByRole('textbox', { name: 'Capture' })
    await expect(input).toBeFocused()
    await input.fill('Ring the plumber')
    await sheet(page).getByRole('button', { name: 'Save to Thought' }).tap()
    await expect(sheet(page)).toBeHidden()
    await phoneGoTo(page, 'Thoughts')
    await expect(page.getByText('Ring the plumber').first()).toBeVisible({ timeout: 10_000 })

    await phoneHome(page)
    await list(page, 'Notebooks')
      .getByRole('button', { name: /^Recipes/ })
      .tap()
    await mentis.tap()
    await sheet(page).getByRole('radio', { name: 'Note' }).tap()
    await input.fill('Pancakes')
    await sheet(page).getByRole('button', { name: 'Save to Note' }).tap()
    // A note is confirmed first, with the notebook on screen filled in.
    await page
      .getByRole('dialog', { name: 'Note', exact: true })
      .getByRole('button', { name: 'Save', exact: true })
      .tap()
    await expect(noteTitle(page)).toHaveValue('Pancakes', { timeout: 15_000 })
    await expect(header(page)).toContainText('Recipes')
  })

  test('20.9 Ask is greyed out with no AI provider, and says where to set one up', async ({
    vaultPage: page,
  }) => {
    const openAsk = async () => {
      await phoneHome(page)
      await bar(page).getByRole('button', { name: 'Mentis' }).tap()
      return sheet(page).getByRole('radio', { name: 'Ask', exact: true })
    }
    let ask = await openAsk()
    await expect(ask).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('Escape')

    // Chat on but no provider: still nothing to ask.
    await enableChat(page)
    ask = await openAsk()
    await expect(ask).toHaveAttribute('aria-disabled', 'true')
    await ask.tap({ force: true })
    await expect(ask).toHaveAttribute('aria-checked', 'false')
    await sheet(page).getByRole('button', { name: 'Set up AI in Settings to ask' }).tap()
    await expect(
      page.getByRole('dialog', { name: 'Settings' }).getByRole('tab', { name: 'AI' }),
    ).toHaveAttribute('aria-selected', 'true')
  })

  test('20.10 Settings › Phone picks the three tiles, kept across a relaunch', async ({
    vaultPage: page,
  }) => {
    const tile = (name: string) =>
      page.getByRole('navigation', { name: 'Pinned' }).getByText(name, { exact: true })
    const settings = await openPhoneSettings(page)
    // Chat is off, so it cannot be pinned; three chosen, so the rest wait.
    await expect(settings.getByRole('checkbox', { name: 'Chat' })).toHaveCount(0)
    await expect(settings.getByRole('checkbox', { name: 'Bookmarks' })).toBeDisabled()
    await settings.getByRole('checkbox', { name: 'Tasks' }).tap()
    await settings.getByRole('checkbox', { name: 'Bookmarks' }).tap()
    await settings.getByRole('button', { name: 'Close settings' }).tap()

    await expect(tile('Tasks')).toHaveCount(0)
    await expect(tile('Bookmarks')).toBeVisible()
    await page.reload()
    await expect(tile('Bookmarks')).toBeVisible({ timeout: 30_000 })
    await expect(tile('Tasks')).toHaveCount(0)

    // What is not pinned is in the vault menu.
    await page.getByRole('button', { name: 'Vault menu' }).tap()
    await expect(sheet(page).getByRole('button', { name: 'Bookmarks' })).toHaveCount(0)
    await sheet(page).getByRole('button', { name: 'Tasks', exact: true }).tap()
    await expect(header(page)).toContainText('Tasks')
  })

  test('20.11 Search opens over Home, and a result opens the file', async ({ vaultPage: page }) => {
    await seed(page, { 'Recipes/Soup.md': '# Soup\n\nCardamom pods.\n' })
    await page.getByRole('button', { name: 'Search', exact: true }).tap()
    const box = page.locator('input[aria-label="Search vault"]')
    await expect(box).toBeVisible()
    await expect(async () => {
      await box.fill('')
      await box.fill('cardamom')
      await expect(page.getByText('Soup').first()).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 20_000 })
    await page.getByText('Soup').first().tap()
    await expect(page.locator('.tiptap').first()).toContainText('Cardamom', { timeout: 15_000 })
    await back(page)
    await expect(bar(page)).toBeVisible()
  })
})
