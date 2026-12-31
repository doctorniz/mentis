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
  await settings.getByRole('button', { name: 'Appearance' }).tap()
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
      // Thoughts has a bar of its own (20.12); Tasks and the calendar's day share one (20.6b).
      await expect(bar(page)).toHaveCount(label === 'Bookmarks' ? 0 : 1)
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

  test('20.4i Recent, Starred and search show a folder’s icon beside its name', async ({
    vaultPage: page,
  }) => {
    await seed(page, {
      'Travel/_config.md': '---\nicon: plane\n---\n',
      'Travel/Lisbon.md': 'Tiles.\n',
      'Recipes/_config.md': '---\nicon: book\n---\n',
      'Recipes/Baking/_config.md': '---\nicon: plane\n---\n',
      'Recipes/Baking/Focaccia.md': 'Olive oil.\n',
      'Loose.md': 'No notebook.\n',
    })
    const row = (name: string, label: RegExp) =>
      list(page, name).getByRole('button', { name: label })
    await page.getByRole('tab', { name: 'Recent' }).tap()
    const lisbon = row('Recent', /^Lisbon Travel • Today$/)
    const focaccia = row('Recent', /^Focaccia Baking • Today$/)
    const loose = row('Recent', /^Loose Unfiled • Today$/)
    // The file type's icon stays; the notebook's comes with its name.
    await expect(lisbon.locator('svg')).toHaveCount(2)
    await expect(lisbon.locator('svg').nth(1)).toHaveClass(/lucide-plane/)
    // The icon is that of the folder named, not of the one around it.
    await expect(focaccia.locator('svg').nth(1)).toHaveClass(/lucide-plane/)
    await expect(loose.locator('svg')).toHaveCount(1)
    expect((await lisbon.boundingBox())!.height).toBe((await loose.boundingBox())!.height)

    await page.getByRole('button', { name: 'Options for Lisbon' }).tap()
    await sheet(page).getByRole('button', { name: 'Star', exact: true }).tap()
    await page.getByRole('tab', { name: 'Starred' }).tap()
    await expect(row('Starred', /^Lisbon Travel/).locator('svg.lucide-plane')).toBeVisible()

    await page.getByRole('button', { name: 'Search', exact: true }).tap()
    await page.locator('input[aria-label="Search vault"]').fill('lisbon')
    const found = home(page).getByRole('button', { name: /^Lisbon Travel$/ })
    await expect(found.locator('svg.lucide-plane')).toBeVisible({ timeout: 20_000 })
  })

  /** Delete a vault folder behind the app's back, as another program would. */
  const removeVaultFolder = (page: Page, name: string) =>
    page.evaluate(async (name) => {
      const root = await navigator.storage.getDirectory()
      const vaults = await root.getDirectoryHandle('vaults')
      const iter = (vaults as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()
      for await (const vault of iter) {
        if (vault.kind === 'directory')
          await (vault as FileSystemDirectoryHandle).removeEntry(name, { recursive: true })
      }
    }, name)
  const storedPins = (page: Page) =>
    page.evaluate(() =>
      Object.values(JSON.parse(localStorage.getItem('ink-pinned-notebooks') ?? '{}')).flat(),
    )

  test('20.4e A pinned notebook is listed once, above the others, with its icon', async ({
    vaultPage: page,
  }) => {
    await seed(page, {
      'Recipes/Soup.md': '# Soup\n',
      'Travel/Lisbon.md': '# Lisbon\n',
      'Travel/_config.md': '---\nicon: plane\n---\n',
    })
    const card = (section: string, name: string) =>
      list(page, section).getByRole('button', { name: new RegExp(`^${name} \\d+ note`) })
    const option = async (name: string, label: string) => {
      await page.getByRole('button', { name: `Options for ${name}` }).tap()
      await sheet(page).getByRole('button', { name: label, exact: true }).tap()
      await expect(sheet(page)).toHaveCount(0)
    }
    await expect(card('Notebooks', 'Travel')).toBeVisible()
    await expect(home(page).getByRole('heading', { name: 'Pinned' })).toHaveCount(0)

    await option('Travel', 'Pin notebook')
    await expect(card('Pinned', 'Travel').locator('svg.lucide-plane')).toBeVisible()
    await expect(card('Notebooks', 'Recipes')).toBeVisible()
    await expect(card('Notebooks', 'Travel')).toHaveCount(0)

    // On the notebook's own page too. Pins keep the order they were made in.
    await card('Notebooks', 'Recipes').tap()
    await page.getByRole('button', { name: 'Pin notebook', exact: true }).tap()
    await expect(page.getByRole('button', { name: 'Unpin notebook', exact: true })).toBeVisible()
    await back(page)
    const pinned = list(page, 'Pinned').getByRole('listitem')
    await expect(pinned).toHaveText([/^Travel/, /^Recipes/])

    await page.reload()
    await expect(pinned).toHaveText([/^Travel/, /^Recipes/], { timeout: 30_000 })
    await expect(card('Pinned', 'Travel').locator('svg.lucide-plane')).toBeVisible()

    await option('Recipes', 'Unpin notebook')
    await expect(card('Notebooks', 'Recipes')).toBeVisible()
    await expect(pinned).toHaveText([/^Travel/])

    // Unfiled is not a folder.
    await writeVaultFile(page, 'Loose.md', '# Loose\n')
    await page.reload()
    await page.getByRole('button', { name: 'Options for Unfiled' }).tap({ timeout: 30_000 })
    await expect(sheet(page).getByRole('button', { name: 'New file' })).toBeVisible()
    await expect(sheet(page).getByRole('button', { name: 'Pin notebook' })).toHaveCount(0)
  })

  test('20.4f A pin follows a rename, and goes with its folder', async ({ vaultPage: page }) => {
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message))
    await seed(page, { 'Recipes/Soup.md': '# Soup\n', 'Travel/Lisbon.md': '# Lisbon\n' })
    const pinned = list(page, 'Pinned').getByRole('listitem')
    const option = async (name: string, label: string) => {
      await page.getByRole('button', { name: `Options for ${name}` }).tap()
      await sheet(page).getByRole('button', { name: label, exact: true }).tap()
    }
    await option('Travel', 'Pin notebook')
    await option('Recipes', 'Pin notebook')
    await expect(pinned).toHaveText([/^Travel/, /^Recipes/])

    await option('Travel', 'Rename')
    await sheet(page).getByRole('textbox').fill('Trips')
    await sheet(page).getByRole('textbox').press('Enter')
    await expect(pinned).toHaveText([/^Trips/, /^Recipes/])
    expect(await storedPins(page)).toEqual(['Trips', 'Recipes'])

    await option('Trips', 'Delete')
    await sheet(page).getByRole('button', { name: 'Delete' }).tap()
    await expect(pinned).toHaveText([/^Recipes/])
    await expect.poll(() => storedPins(page)).toEqual(['Recipes'])

    // Gone behind the app's back: no empty section is left, and the pin is forgotten.
    await removeVaultFolder(page, 'Recipes')
    await page.reload()
    await expect(list(page, 'Notebooks')).toBeVisible({ timeout: 30_000 })
    await expect(home(page).getByRole('heading', { name: 'Pinned' })).toHaveCount(0)
    await expect.poll(() => storedPins(page)).toEqual([])
    await expect(page.getByRole('status')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('20.4g Settings › Appearance lists the pinned notebooks, and unpins them', async ({
    vaultPage: page,
  }) => {
    await seed(page, { 'Travel/Lisbon.md': '# Lisbon\n' })
    let settings = await openPhoneSettings(page)
    await expect(settings.getByText('No pinned notebooks')).toBeVisible()
    await settings.getByRole('button', { name: 'Close settings' }).tap()

    await page.getByRole('button', { name: 'Options for Travel' }).tap()
    await sheet(page).getByRole('button', { name: 'Pin notebook' }).tap()
    await expect(list(page, 'Pinned')).toBeVisible()
    settings = await openPhoneSettings(page)
    await expect(settings.getByRole('list', { name: 'Pinned notebooks' })).toContainText('Travel')
    await settings.getByRole('button', { name: 'Unpin Travel' }).tap()
    await expect(settings.getByText('No pinned notebooks')).toBeVisible()
    await settings.getByRole('button', { name: 'Close settings' }).tap()
    await expect(list(page, 'Pinned')).toHaveCount(0)
    await expect(
      list(page, 'Notebooks').getByRole('button', { name: /^Travel 1 note/ }),
    ).toBeVisible()
  })

  test('20.4h Only notebooks can be pinned, not their sections', async ({ vaultPage: page }) => {
    await seed(page, { 'Work/Plan.md': '# Plan\n', 'Work/Receipts/Taxi.md': '# Taxi\n' })
    const pinned = list(page, 'Pinned').getByRole('listitem')
    const pinButton = page.getByRole('button', { name: /^(Pin|Unpin) notebook$/ })
    await page.getByRole('button', { name: 'Options for Work' }).tap()
    await sheet(page).getByRole('button', { name: 'Pin notebook', exact: true }).tap()
    await expect(pinned).toHaveText([/^Work/])

    // The section's ⋯, from its notebook's page.
    await list(page, 'Pinned').getByRole('button', { name: /^Work/ }).tap()
    await expect(pinButton).toHaveCount(1)
    await page.getByRole('button', { name: 'Options for Receipts' }).tap()
    await expect(sheet(page).getByRole('button', { name: 'Rename' })).toBeVisible()
    await expect(sheet(page).getByRole('button', { name: /pin notebook/i })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)

    // The section's own page.
    await list(page, 'Sections')
      .getByRole('button', { name: /^Receipts/ })
      .tap()
    await expect(home(page).getByRole('heading', { name: 'Receipts', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Notebook options' })).toBeVisible()
    await expect(pinButton).toHaveCount(0)

    // A section pinned back when it could be is not shown, and its pin is forgotten.
    await page.evaluate(() => {
      const key = 'ink-pinned-notebooks'
      const pins = JSON.parse(localStorage.getItem(key)!) as Record<string, string[]>
      for (const vault of Object.keys(pins)) pins[vault] = ['Work/Receipts', ...pins[vault]!]
      localStorage.setItem(key, JSON.stringify(pins))
    })
    expect(await storedPins(page)).toEqual(['Work/Receipts', 'Work'])
    await page.reload()
    await expect(pinned).toHaveText([/^Work/], { timeout: 30_000 })
    await expect.poll(() => storedPins(page)).toEqual(['Work'])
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
    await expect(dayBtn).toHaveAttribute('aria-pressed', 'true')
    // The header says Calendar and the toolbar the date: neither is repeated.
    await expect(page.getByText('Calendar', { exact: true })).toHaveCount(1)
    // (The desktop sidebar, hidden here, has today's number too.)
    const number = page.getByText(String(new Date().getDate()), { exact: true })
    await expect(number.filter({ visible: true })).toHaveCount(0)
  })

  test('20.6b The bar is on the calendar’s day and all of Tasks, not on week or month', async ({
    vaultPage: page,
  }) => {
    await phoneGoTo(page, 'Calendar')
    const view = (name: string) => page.getByRole('button', { name, exact: true })
    await expect(bar(page).getByRole('button')).toHaveCount(4)
    await view('week').tap()
    await expect(bar(page)).toHaveCount(0)
    await view('month').tap()
    await expect(bar(page)).toHaveCount(0)
    await view('day').tap()
    await expect(bar(page)).toBeVisible()

    await phoneGoTo(page, 'Tasks')
    await expect(bar(page).getByRole('button')).toHaveCount(4)
    await view('Lists').tap()
    await expect(bar(page)).toBeVisible()

    // New note is a note, here as in a notebook.
    await bar(page).getByRole('button', { name: 'New note' }).tap()
    await expect(noteTitle(page)).toHaveValue('Untitled')
    await back(page)
    await expect(header(page)).toContainText('Tasks')
  })

  test('20.6c An event opens in a sheet, whose Delete asks first', async ({ vaultPage: page }) => {
    await phoneGoTo(page, 'Calendar')
    await page.getByRole('button', { name: 'New event' }).tap()
    const editor = page.getByRole('dialog', { name: 'New Event' })
    await editor.getByPlaceholder('Event title').fill('Dentist')
    const screen = page.viewportSize()!
    const box = (await editor.boundingBox())!
    expect(Math.round(box.y + box.height)).toBe(screen.height)
    await editor.getByRole('button', { name: 'Create' }).tap()
    await expect(editor).toBeHidden()

    await page.getByText('Dentist', { exact: true }).tap()
    const edit = page.getByRole('dialog', { name: 'Edit Event' })
    const confirm = page.getByRole('dialog', { name: 'Delete “Dentist”?' })
    await edit.getByRole('button', { name: 'Delete' }).tap()
    await confirm.getByRole('button', { name: 'Cancel' }).tap()
    await expect(confirm).toBeHidden()
    // Saying no goes back to the event, which stays open.
    await edit.getByRole('button', { name: 'Delete' }).tap()
    await confirm.getByRole('button', { name: 'Delete' }).tap()
    await expect(sheet(page)).toHaveCount(0)
    await expect(page.getByText('Dentist', { exact: true })).toHaveCount(0)
  })

  test('20.6d Back closes an open list before it leaves Tasks', async ({ vaultPage: page }) => {
    await phoneGoTo(page, 'Tasks')
    await page.getByRole('button', { name: 'Lists', exact: true }).tap()
    await page.getByLabel('New list name').fill('Packing')
    await page.getByLabel('New list name').press('Enter')
    await expect(page.getByRole('heading', { name: 'Packing' })).toBeVisible()
    await expect(bar(page)).toBeVisible()
    await expect(page.getByRole('button', { name: 'All lists' })).toHaveCount(0)

    await back(page)
    await expect(header(page)).toContainText('Tasks')
    const row = page.getByRole('button', { name: /^Packing/ })
    await row.tap()
    await page.getByRole('button', { name: 'List options' }).tap()
    await sheet(page).getByRole('button', { name: 'Delete' }).tap()
    await page
      .getByRole('dialog', { name: 'Delete Packing?' })
      .getByRole('button', { name: 'Delete' })
      .tap()
    await expect(page.getByText('No lists yet.', { exact: false })).toBeVisible()
    await back(page)
    await expect(home(page)).toBeVisible()
  })

  test('20.6e A full six-week month keeps its chips readable, and scrolls', async ({
    vaultPage: page,
  }) => {
    // August 2026 starts on a Saturday: six weeks.
    await page.clock.setFixedTime(new Date(2026, 7, 12, 9, 0))
    const files: Record<string, string> = {}
    for (const day of ['01', '05', '12', '19', '26', '31']) {
      for (const n of [1, 2, 3]) {
        files[`Calendar/2026-08-${day} E${n}.md`] =
          `---\nuid: ${day}-${n}\nstart: '2026-08-${day}'\nend: '2026-08-${day}'\nallDay: true\ncolor: sky\n---\n\n# E${n}\n`
      }
    }
    files['Tasks/Inbox.md'] = ['01', '05', '12', '19', '26', '31']
      .map((day) => `- [ ] Water plants >2026-08-${day}\n`)
      .join('')
    await seed(page, files)
    await phoneGoTo(page, 'Calendar')
    await page.getByRole('button', { name: 'month', exact: true }).tap()

    const grid = page.getByTestId('month-grid')
    const more = grid.getByText('+1 more')
    await expect(more).toHaveCount(6)
    const chips = grid.getByRole('button', { name: /^E\d$/ })
    await expect(chips).toHaveCount(18)

    // Each is all there: its day does not cut it off, and it is not squashed.
    for (const item of [...(await chips.all()), ...(await more.all())]) {
      const { height, cut } = await item.evaluate((el) => {
        const box = el.getBoundingClientRect()
        const cell = el.closest('div[role="button"]')!.getBoundingClientRect()
        return { height: box.height, cut: box.bottom - cell.bottom }
      })
      expect(height).toBeGreaterThan(12)
      expect(cut).toBeLessThanOrEqual(0)
    }

    // What does not fit is scrolled to, under day names that stay put.
    expect(await grid.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0)
    const names = (await grid.getByText('Sun', { exact: true }).boundingBox())!
    await more.last().scrollIntoViewIfNeeded()
    await expect(more.last()).toBeInViewport({ ratio: 1 })
    expect((await grid.getByText('Sun', { exact: true }).boundingBox())!.y).toBe(names.y)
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
      page
        .getByRole('dialog', { name: 'Settings' })
        .getByRole('heading', { name: 'Models & Providers' }),
    ).toBeVisible()
  })

  test('20.9b Settings fills the screen: a list, a page for each row, and back', async ({
    vaultPage: page,
  }) => {
    const settings = await openPhoneSettings(page)
    const row = (name: string) => settings.getByRole('button', { name, exact: true })
    const box = await settings.boundingBox()
    expect(box).toMatchObject({ x: 0, y: 0, width: page.viewportSize()!.width })
    expect(box!.height).toBe(await page.evaluate(() => window.innerHeight))

    await settings.getByRole('radio', { name: 'Dark' }).tap()
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(settings.getByLabel('Tab view')).toHaveValue('auto')

    await row('Back').tap()
    for (const name of ['Appearance', 'Behaviour', 'Models & Providers', 'Sync']) {
      await row(name).tap()
      await expect(settings.getByRole('heading', { name, exact: true })).toBeVisible()
      // Nothing is wider than the screen.
      const wide = await settings.evaluate((el) => el.scrollWidth - el.clientWidth)
      expect(wide).toBe(0)
      await row('Back').tap()
    }

    // An edit made on a page is saved, and still there when it is opened again.
    await row('Behaviour').tap()
    await settings.getByPlaceholder('My Vault').fill('Phone vault')
    await row('Back').tap()
    await expect.poll(() => readVaultFile(page, '_mentis/config.json')).toContain('Phone vault')
    await row('Behaviour').tap()
    await expect(settings.getByPlaceholder('My Vault')).toHaveValue('Phone vault')
    await page.keyboard.press('Escape')
    await expect(settings).toBeHidden()
  })

  test('20.9c A provider’s settings fit a 390px screen', async ({ vaultPage: page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await enableChat(page)
    await page.keyboard.press('Control+,')
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'Models & Providers' }).tap()
    await settings.getByRole('button', { name: 'Add provider' }).tap()
    await settings.getByLabel('Provider name').fill('A provider with a rather long name')
    await settings.getByLabel('Provider address').fill('http://192.168.1.9:1234/v1')
    await settings.getByRole('button', { name: 'Add', exact: true }).tap()
    await expect(settings.getByRole('button', { name: 'Delete provider' })).toBeVisible()
    await settings.getByRole('button', { name: /^OpenAI/ }).tap()
    for (const field of await settings.locator('input, select, textarea').all()) {
      const box = (await field.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(390)
    }
    const page_ = settings.locator('.overflow-y-auto').first()
    expect(await page_.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  })

  test('20.10 Settings › Appearance picks the three tiles, kept across a relaunch', async ({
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

  test('20.10b Chat, once on, is “Chat” in the vault menu', async ({ vaultPage: page }) => {
    await enableChat(page)
    await phoneHome(page)
    await page.getByRole('button', { name: 'Vault menu' }).tap()
    await expect(sheet(page).getByRole('button', { name: /history/i })).toHaveCount(0)
    await sheet(page).getByRole('button', { name: 'Chat', exact: true }).tap()
    await expect(header(page)).toContainText('Chat')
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
    await expect(page.getByRole('button', { name: 'Add a thought' })).toHaveCount(0)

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

  test('20.12b The bar is on screen without scrolling, in a shell the small viewport’s height', async ({
    vaultPage: page,
  }) => {
    await phoneGoTo(page, 'Thoughts')
    await expect(bar(page)).toBeVisible()
    const box = (await bar(page).boundingBox())!
    const { innerHeight, scrollY, scrollable } = await page.evaluate(() => ({
      innerHeight: window.innerHeight,
      scrollY: window.scrollY,
      scrollable: document.documentElement.scrollHeight > window.innerHeight,
    }))
    expect(scrollY).toBe(0)
    expect(scrollable).toBe(false)
    expect(box.y + box.height).toBeLessThanOrEqual(innerHeight + 0.5)

    // Here nothing covers the page, so 100svh and 100vh are the same number of
    // pixels: what tells them apart is which height the stylesheet ends on.
    const shell = await page.locator('main').evaluate((main) => {
      const root = main.parentElement!
      // An older browser keeps the 100vh before it.
      if (!CSS.supports('height', '100svh')) return null
      const heights: string[] = []
      const walk = (rules: CSSRuleList) => {
        for (const rule of Array.from(rules)) {
          if (rule instanceof CSSStyleRule) {
            if (rule.style.height && root.matches(rule.selectorText))
              heights.push(rule.style.height)
          } else if (rule instanceof CSSLayerBlockRule) walk(rule.cssRules)
        }
      }
      for (const sheet of Array.from(document.styleSheets)) walk(sheet.cssRules)
      const probe = document.createElement('div')
      probe.style.cssText = 'position:fixed;visibility:hidden;height:100svh'
      document.body.append(probe)
      const small = probe.getBoundingClientRect().height
      probe.remove()
      return { heights, height: root.getBoundingClientRect().height, small }
    })
    if (shell) {
      expect(shell.heights).toEqual(['100vh', '100svh'])
      expect(shell.height).toBeCloseTo(shell.small, 0)
    }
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
