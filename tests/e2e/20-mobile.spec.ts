import type { Locator, Page } from '@playwright/test'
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

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

/** Tap what asks for a photo, and give it one. Resolves to whether it asked for the camera. */
async function givePhoto(page: Page, button: Locator): Promise<boolean> {
  const chooser = page.waitForEvent('filechooser')
  await button.tap()
  const picker = await chooser
  const camera = (await picker.element().getAttribute('capture')) !== null
  await picker.setFiles({ name: 'image.png', mimeType: 'image/png', buffer: PNG })
  return camera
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
      // Thoughts has a bar of its own (20.12).
      await expect(bar(page)).toHaveCount(label === 'Thoughts' ? 1 : 0)
      await back(page)
      await expect(bar(page).getByRole('button', { name: 'New notebook' })).toBeVisible()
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
      'Loose.md': '# Loose\n',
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
      .getByRole('button', { name: /^Loose/ })
      .tap()
    await expect(noteTitle(page)).toHaveValue(/Loose/, { timeout: 15_000 })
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

  test('20.4c A photo note moves with its photo, and is deleted with it', async ({
    vaultPage: page,
  }) => {
    await seed(page, { 'Recipes/Soup.md': '# Soup\n', 'Travel/Lisbon.md': '# Lisbon\n' })
    await list(page, 'Notebooks')
      .getByRole('button', { name: /^Recipes/ })
      .tap()
    await givePhoto(page, bar(page).getByRole('button', { name: 'Photo' }))
    const note = list(page, 'Notes').getByRole('button', { name: /^Photo \d{4}/ })
    await expect(note).toBeVisible({ timeout: 10_000 })
    const options = page.getByRole('button', { name: /^Options for Photo/ })
    const title = (await options.getAttribute('aria-label'))!.replace('Options for ', '')
    const photo = /\]\((Attachments\/.+)\)/.exec(
      await readVaultFile(page, `Recipes/${title}.md`),
    )![1]!
    // Beside the note, in a folder that is not a section.
    expect(await readVaultFile(page, `Recipes/${photo}`)).not.toBe('')
    await expect(list(page, 'Sections')).toHaveCount(0)

    await options.tap()
    await sheet(page).getByRole('button', { name: 'Move', exact: true }).tap()
    await expect(sheet(page).getByRole('button', { name: 'Travel', exact: true })).toBeVisible()
    await expect(sheet(page).getByRole('button', { name: /Attachments/ })).toHaveCount(0)
    await sheet(page).getByRole('button', { name: 'Travel', exact: true }).tap()
    await expect.poll(() => readVaultFile(page, `Travel/${title}.md`)).toContain(`](${photo})`)
    expect(await readVaultFile(page, `Travel/${photo}`)).not.toBe('')
    expect(await readVaultFile(page, `Recipes/${photo}`)).toBe('')

    await phoneHome(page)
    await list(page, 'Notebooks')
      .getByRole('button', { name: /^Travel/ })
      .tap()
    await expect(note).toBeVisible()
    await expect(list(page, 'Sections')).toHaveCount(0)
    await note.tap()
    await expect(page.locator('.tiptap img')).toHaveJSProperty('naturalWidth', 1)
    await back(page)

    await options.tap()
    await sheet(page).getByRole('button', { name: 'Delete' }).tap()
    await expect(sheet(page).getByLabel('Also delete its attachment')).toBeChecked()
    await sheet(page).getByRole('button', { name: 'Delete' }).tap()
    await expect(options).toHaveCount(0)
    await expect.poll(() => readVaultFile(page, `Travel/${photo}`)).toBe('')
    expect(await readVaultFile(page, `Travel/${title}.md`)).toBe('')
  })

  test('20.4d A notebook’s icon is picked, kept through a relaunch and a rename, and cleared', async ({
    vaultPage: page,
  }) => {
    await seed(page, { 'Travel/Lisbon.md': '# Lisbon\n' })
    const card = (name: string) =>
      list(page, 'Notebooks').getByRole('button', { name: new RegExp(`^${name} 1 note`) })
    const pick = async (name: string, icon: string) => {
      await page.getByRole('button', { name: `Options for ${name}` }).tap()
      await sheet(page).getByRole('button', { name: 'Icon', exact: true }).tap()
      await sheet(page).getByRole('button', { name: icon, exact: true }).tap()
      await expect(sheet(page)).toHaveCount(0)
    }
    await expect(card('Travel').locator('svg.lucide-notebook-text')).toBeVisible()
    const box = await card('Travel').locator('svg').boundingBox()

    await pick('Travel', 'plane')
    await expect(card('Travel').locator('svg.lucide-plane')).toBeVisible()
    expect(await card('Travel').locator('svg').boundingBox()).toEqual(box)
    expect(await readVaultFile(page, 'Travel/_config.md')).toBe('---\nicon: plane\n---\n')

    await page.reload()
    await expect(card('Travel').locator('svg.lucide-plane')).toBeVisible({ timeout: 30_000 })

    // The file is the app's own: not a note in the notebook, nor among the recent ones.
    await card('Travel').tap()
    await expect(list(page, 'Notes').getByRole('listitem')).toHaveCount(1)
    await back(page)
    await page.getByRole('tab', { name: 'Recent' }).tap()
    await expect(list(page, 'Recent').getByText('Lisbon')).toBeVisible()
    await expect(list(page, 'Recent').getByText(/_config/)).toHaveCount(0)
    await page.getByRole('tab', { name: 'Notebooks' }).tap()

    await page.getByRole('button', { name: 'Options for Travel' }).tap()
    await sheet(page).getByRole('button', { name: 'Rename' }).tap()
    await sheet(page).getByRole('textbox').fill('Trips')
    await sheet(page).getByRole('textbox').press('Enter')
    await expect(card('Trips').locator('svg.lucide-plane')).toBeVisible()
    expect(await readVaultFile(page, 'Trips/_config.md')).toContain('icon: plane')

    await page.getByRole('button', { name: 'Options for Trips' }).tap()
    await sheet(page).getByRole('button', { name: 'Icon', exact: true }).tap()
    await expect(sheet(page).getByRole('button', { name: 'plane' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await sheet(page).getByRole('button', { name: 'None' }).tap()
    await expect(card('Trips').locator('svg.lucide-notebook-text')).toBeVisible()
    expect(await readVaultFile(page, 'Trips/_config.md')).toBe('')

    // Unfiled is not a folder.
    await writeVaultFile(page, 'Loose.md', '# Loose\n')
    await page.getByRole('button', { name: 'Options for Unfiled' }).tap()
    await expect(sheet(page).getByRole('button', { name: 'New file' })).toBeVisible()
    await expect(sheet(page).getByRole('button', { name: 'Icon', exact: true })).toHaveCount(0)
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

  test('20.12 The bar on Thoughts adds only thoughts', async ({ vaultPage: page }) => {
    await phoneGoTo(page, 'Thoughts')
    await expect(bar(page).getByRole('button')).toHaveCount(4)
    await expect(page.getByRole('button', { name: 'Add image to board' })).toHaveCount(0)

    await bar(page).getByRole('button', { name: 'Photo' }).tap()
    expect(await givePhoto(page, sheet(page).getByRole('button', { name: 'Choose a photo' }))).toBe(
      false,
    )
    await expect(page.locator('[data-highlighted] img')).toBeVisible({ timeout: 10_000 })
    await bar(page).getByRole('button', { name: 'Photo' }).tap()
    await expect(sheet(page).getByRole('button', { name: 'Take a photo' })).toBeVisible()
    await page.keyboard.press('Escape')

    await bar(page).getByRole('button', { name: 'New thought' }).tap()
    await expect(page.locator('.board-editor')).toBeFocused()
    await page.keyboard.type('Repot the fern')
    await header(page).tap()
    await expect(page.getByText('Repot the fern').first()).toBeVisible()

    await bar(page).getByRole('button', { name: 'Voice note' }).tap()
    await expect(page.getByRole('dialog', { name: 'Voice note' })).toBeVisible()
  })

  test('20.13 In a notebook: a photo is a note there, and ⋯ makes every other kind', async ({
    vaultPage: page,
  }) => {
    await seed(page, { 'Recipes/Soup.md': '# Soup\n' })
    await list(page, 'Notebooks')
      .getByRole('button', { name: /^Recipes/ })
      .tap()

    // Five buttons, all on screen on the narrowest phone.
    await page.setViewportSize({ width: 320, height: 640 })
    const buttons = bar(page).getByRole('button')
    await expect(buttons).toHaveCount(5)
    for (const button of await buttons.all()) {
      const box = (await button.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(320)
      expect(box.width).toBeGreaterThanOrEqual(44)
    }

    expect(await givePhoto(page, bar(page).getByRole('button', { name: 'Photo' }))).toBe(true)
    const note = list(page, 'Notes').getByRole('button', { name: /^Photo \d{4}/ })
    await expect(note).toBeVisible({ timeout: 10_000 })
    await note.tap()
    await expect(page.locator('.tiptap img')).toBeVisible({ timeout: 15_000 })
    await expect(header(page)).toContainText('Recipes')
    await back(page)

    await bar(page).getByRole('button', { name: 'New file' }).tap()
    // Photos and recordings have buttons on the bar; thoughts are not kept in notebooks.
    await expect(
      sheet(page).getByRole('button', { name: /^(Thought|Recording|Photo)$/ }),
    ).toHaveCount(0)
    await sheet(page).getByRole('button', { name: 'Mindmap', exact: true }).tap()
    await expect(header(page)).toContainText('Recipes', { timeout: 15_000 })
    await back(page)
    await expect(list(page, 'Notes').getByRole('listitem')).toHaveCount(3)
  })

  test('20.14 New › Recording records in the sheet, with Thoughts not open before', async ({
    vaultPage: page,
  }) => {
    await page.getByRole('button', { name: 'Vault menu' }).tap()
    await sheet(page).getByRole('button', { name: 'New file' }).tap()
    await sheet(page).getByRole('button', { name: 'Recording', exact: true }).tap()
    await expect(page.getByRole('dialog', { name: 'Voice note' })).toBeVisible({ timeout: 15_000 })
    await expect(header(page)).toContainText('Thoughts')
  })

  test('20.15 A new vault has the Tutorials notebook, in order, and its links open', async ({
    vaultPage: page,
  }) => {
    await list(page, 'Notebooks').getByText('Tutorials').tap()
    const notes = list(page, 'Notes').getByRole('listitem')
    await expect(notes).toHaveCount(15)
    await expect(notes.first()).toContainText('01 Start here')
    await expect(notes.last()).toContainText('15 Sync')

    await notes.first().getByText('01 Start here').tap()
    await page.locator('.tiptap').getByText('02 Capture').tap()
    await expect(noteTitle(page)).toHaveValue('02 Capture')
  })

  test.describe('before the vault is indexed', () => {
    test.beforeEach(async ({ context }) => {
      // The index's worker never arrives, as on a phone too slow to have it yet.
      await context.route('**/assets/worker-*.js', () => {})
    })

    test('20.16 A link in a note opens', async ({ vaultPage: page }) => {
      await list(page, 'Notebooks').getByText('Tutorials').tap()
      await list(page, 'Notes').getByText('01 Start here').tap()
      await page.locator('.tiptap').getByText('02 Capture').tap()
      await expect(noteTitle(page)).toHaveValue('02 Capture')
    })
  })
})
