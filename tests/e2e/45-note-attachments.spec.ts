import { test, expect, navigateTo, openVaultFile, readVaultFile, writeVaultFile } from './fixtures'

/**
 * A note's pictures, videos and recordings are kept in `Attachments/` beside it,
 * which the tree leaves out, and go where it goes: moving it moves them (or
 * copies one another note uses), and deleting it offers to delete the ones
 * nothing else uses. From Files and the sidebar's tree; the phone's ⋯ is in
 * 20-mobile.spec.ts.
 */

type Page = import('@playwright/test').Page

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

/** Names in a vault folder, read straight from OPFS; null when it does not exist. */
async function listVaultDir(page: Page, relPath: string): Promise<string[] | null> {
  return page.evaluate(async (relPath) => {
    const root = await navigator.storage.getDirectory()
    const vaults = await root.getDirectoryHandle('vaults')
    const iter = (vaults as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()
    let dir: FileSystemDirectoryHandle | null = null
    for await (const e of iter) if (e.kind === 'directory') dir = e as FileSystemDirectoryHandle
    try {
      for (const part of relPath.split('/')) dir = await dir!.getDirectoryHandle(part)
    } catch {
      return null
    }
    const names: string[] = []
    const entries = (dir as unknown as { keys(): AsyncIterable<string> }).keys()
    for await (const name of entries) names.push(name)
    return names.sort()
  }, relPath)
}

/** Files written behind the app's back, indexed when the vault opens again. */
async function seed(page: Page, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    await writeVaultFile(page, path, content, { base64: path.endsWith('.png') })
  }
  await page.reload()
  await page.waitForSelector('[data-testid="main-sidebar"]:visible, nav:visible', {
    timeout: 30_000,
  })
}

const card = (page: Page, path: string) => page.locator(`[data-fb-path="${path}"]`)
const dialog = (page: Page) => page.getByRole('dialog')

async function openFilesAt(page: Page, folder: string) {
  await navigateTo(page, 'files')
  await card(page, folder).dblclick()
}

async function moveInFiles(page: Page, path: string, folder: string) {
  await card(page, path).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move…' }).click()
  await dialog(page).getByText(folder, { exact: true }).click()
  await dialog(page).getByRole('button', { name: 'Move here' }).click()
}

const image = (page: Page, name: string) =>
  page.locator('.tiptap').first().getByRole('img', { name })

test.describe('45 — A note’s attachments', () => {
  test('45.1 Files: a photo moves with its note, and one another note uses is copied', async ({
    vaultPage: page,
  }) => {
    await seed(page, {
      'Home/Trip.md': '![own](Attachments/my%20own.png)\n\n![both](Home/Attachments/both.png)\n',
      'Home/Other.md': '![both](Attachments/both.png)\n',
      'Home/Attachments/my own.png': PNG,
      'Home/Attachments/both.png': PNG,
      'Work/Plan.md': 'Plan\n',
    })
    await openFilesAt(page, 'Home')
    await moveInFiles(page, 'Home/Trip.md', 'Work')

    await expect
      .poll(() => readVaultFile(page, 'Work/Trip.md'))
      .toBe('![own](Attachments/my%20own.png)\n\n![both](Attachments/both.png)\n')
    expect(await listVaultDir(page, 'Work/Attachments')).toEqual(['both.png', 'my own.png'])
    expect(await listVaultDir(page, 'Home/Attachments')).toEqual(['both.png'])
    await expect(card(page, 'Home/Trip.md')).toHaveCount(0)

    await openVaultFile(page, 'Work/Trip.md')
    await expect(image(page, 'own')).toHaveJSProperty('naturalWidth', 1)
    await expect(image(page, 'both')).toHaveJSProperty('naturalWidth', 1)
    await openVaultFile(page, 'Home/Other.md')
    await expect(image(page, 'both')).toHaveJSProperty('naturalWidth', 1)
  })

  test('45.2 The tree: a note open in the editor is dragged to another folder', async ({
    vaultPage: page,
  }) => {
    await seed(page, {
      'Home/Trip.md': '![photo](Attachments/a.png)\n\nBefore\n',
      'Attachments/a.png': PNG,
      'Work/Plan.md': 'Plan\n',
      'Work/Attachments/a.png': 'another picture',
    })
    await openVaultFile(page, 'Home/Trip.md')
    await expect(image(page, 'photo')).toHaveJSProperty('naturalWidth', 1)
    const before = (await image(page, 'photo').getAttribute('src'))!

    const tree = page.getByRole('tree', { name: 'Vault file tree' })
    await tree
      .getByRole('button', { name: 'Trip', exact: true })
      .dragTo(tree.getByRole('button', { name: 'Expand Work' }).first())

    await expect
      .poll(() => readVaultFile(page, 'Work/Trip.md'))
      .toBe('![photo](Attachments/a%202.png)\n\nBefore\n')
    expect(await listVaultDir(page, 'Work/Attachments')).toEqual(['a 2.png', 'a.png'])
    expect(await listVaultDir(page, 'Attachments')).toEqual([])
    // The editor followed: it shows the picture from its new place, and saves there.
    await expect(image(page, 'photo')).not.toHaveAttribute('src', before)
    await expect(image(page, 'photo')).toHaveJSProperty('naturalWidth', 1)
    await page.locator('.tiptap').first().getByText('Before').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' and after')
    await expect
      .poll(() => readVaultFile(page, 'Work/Trip.md'))
      .toContain('![photo](Attachments/a%202.png)\n\nBefore and after')
    expect(await listVaultDir(page, 'Home')).toEqual([])
  })

  test('45.3 Deleting offers the attachments only that note uses', async ({ vaultPage: page }) => {
    await seed(page, {
      'Home/A.md': '![](Attachments/a.png)\n\n![](Attachments/both.png)\n',
      'Home/B.md': '![](Attachments/both.png)\n\n![](Attachments/b.png)\n',
      'Home/Plain.md': 'No pictures\n',
      'Home/Attachments/a.png': PNG,
      'Home/Attachments/b.png': PNG,
      'Home/Attachments/both.png': PNG,
    })
    await openFilesAt(page, 'Home')
    const askToDelete = async (path: string) => {
      await card(page, path).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Delete' }).click()
      await expect(dialog(page).getByRole('button', { name: 'Delete' })).toBeEnabled()
    }
    const also = dialog(page).getByRole('checkbox', { name: /^Also delete/ })

    await askToDelete('Home/Plain.md')
    await expect(also).toHaveCount(0)
    await dialog(page).getByRole('button', { name: 'Cancel' }).click()

    // Taken along: only the one no other note uses.
    await askToDelete('Home/A.md')
    await expect(dialog(page).getByLabel('Also delete its attachment')).toBeChecked()
    await dialog(page).getByRole('button', { name: 'Delete' }).click()
    await expect.poll(() => listVaultDir(page, 'Home/Attachments')).toEqual(['b.png', 'both.png'])
    expect(await listVaultDir(page, 'Home')).toEqual(['Attachments', 'B.md', 'Plain.md'])

    // Declined, from the tree: both stay.
    const tree = page.getByRole('tree', { name: 'Vault file tree' })
    await tree.getByRole('button', { name: 'Expand Home' }).first().click()
    const row = tree.getByRole('treeitem').filter({ hasText: /^B$/ })
    await row.hover()
    await row.getByRole('button', { name: /^Delete / }).click()
    await page.getByLabel('Also delete its 2 attachments').uncheck()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(() => listVaultDir(page, 'Home')).toEqual(['Attachments', 'Plain.md'])
    expect(await listVaultDir(page, 'Home/Attachments')).toEqual(['b.png', 'both.png'])
  })

  test('45.4 Renaming: a note keeps its pictures, and links follow a picture or its folder', async ({
    vaultPage: page,
  }) => {
    await seed(page, {
      'Home/Trip.md': '![photo](Attachments/a.png)\n',
      'Home/Attachments/a.png': PNG,
      'Diary.md': '![photo](Home/Attachments/a.png)\n',
    })
    await openVaultFile(page, 'Home/Trip.md')
    const title = page.locator('input[aria-label="Note title"]')
    await title.fill('Lisbon')
    await title.press('Enter')
    await expect
      .poll(() => readVaultFile(page, 'Home/Lisbon.md'))
      .toContain('![photo](Attachments/a.png)')
    await expect(image(page, 'photo')).toHaveJSProperty('naturalWidth', 1)

    // The folder, in the tree.
    const tree = page.getByRole('tree', { name: 'Vault file tree' })
    await tree
      .getByRole('button', { name: /^(Expand|Collapse) Home$/ })
      .first()
      .hover()
    await page.getByRole('button', { name: 'Rename Home' }).click()
    const box = tree.getByRole('textbox', { name: 'New folder name' })
    await box.fill('My trips')
    await box.press('Enter')
    await expect
      .poll(() => readVaultFile(page, 'Diary.md'), { timeout: 15_000 })
      .toBe('![photo](My%20trips/Attachments/a.png)\n')
    expect(await readVaultFile(page, 'My trips/Lisbon.md')).toContain('![photo](Attachments/a.png)')

    // The picture itself, in Files.
    await openFilesAt(page, 'My trips')
    await card(page, 'My trips/Attachments').dblclick()
    await card(page, 'My trips/Attachments/a.png').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    const name = page.locator('[data-fb-rename]')
    await name.fill('beach')
    await name.press('Enter')
    await expect
      .poll(() => readVaultFile(page, 'Diary.md'), { timeout: 15_000 })
      .toBe('![photo](My%20trips/Attachments/beach.png)\n')
    await expect
      .poll(() => readVaultFile(page, 'My trips/Lisbon.md'))
      .toContain('![photo](Attachments/beach.png)')
    await openVaultFile(page, 'Diary.md')
    await expect(image(page, 'photo')).toHaveJSProperty('naturalWidth', 1)
  })

  test('45.5 A picture pasted in a notebook’s note is kept beside it', async ({
    vaultPage: page,
  }) => {
    await seed(page, { 'Work/Trip.md': 'Before\n' })
    await openVaultFile(page, 'Work/Trip.md')
    const editor = page.locator('.tiptap').first()
    await expect(editor).toContainText('Before')
    await editor.click()
    await editor.evaluate((el, png) => {
      const clipboardData = new DataTransfer()
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0))
      clipboardData.items.add(new File([bytes], 'photo.png', { type: 'image/png' }))
      el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      )
    }, PNG)
    await expect(image(page, 'photo.png')).toHaveJSProperty('naturalWidth', 1)
    await expect
      .poll(() => readVaultFile(page, 'Work/Trip.md'))
      .toMatch(/!\[photo\.png\]\(Attachments\/photo-\w+\.png\)/)
    const [photo, ...rest] = (await listVaultDir(page, 'Work/Attachments'))!
    expect(rest).toEqual([])
    expect(await readVaultFile(page, 'Work/Trip.md')).toContain(`](Attachments/${photo})`)
    expect((await listVaultDir(page, 'Attachments')) ?? []).toEqual([])

    await seed(page, {})
    await openVaultFile(page, 'Work/Trip.md')
    await expect(image(page, 'photo.png')).toHaveJSProperty('naturalWidth', 1)

    // The tree does not list the folder; Files does.
    const tree = page.getByRole('tree', { name: 'Vault file tree' })
    await expect(tree.getByRole('button', { name: 'Trip', exact: true })).toBeVisible()
    await expect(tree.getByRole('button', { name: /Attachments$/ })).toHaveCount(0)
    await openFilesAt(page, 'Work')
    await card(page, 'Work/Attachments').dblclick()
    await expect(card(page, `Work/Attachments/${photo}`)).toBeVisible()
  })

  test('45.6 The / menu: an image and a video say where they go, and go there', async ({
    vaultPage: page,
  }) => {
    await seed(page, { 'Work/Trip.md': 'Before\n' })
    await openVaultFile(page, 'Work/Trip.md')
    const editor = page.locator('.tiptap').first()
    const insert = async (what: string, file: { name: string; mimeType: string }) => {
      await editor.click()
      await page.keyboard.press('Control+End')
      await page.keyboard.press('Enter')
      await page.keyboard.type(`/${what}`)
      await page
        .getByRole('listbox', { name: 'Slash commands' })
        .locator('button', { hasText: new RegExp(`^${what}`, 'i') })
        .first()
        .click()
      await expect(dialog(page).getByText('Work/Attachments', { exact: true })).toBeVisible()
      await dialog(page)
        .locator('input[type="file"]')
        .setInputFiles({ ...file, buffer: Buffer.from(PNG, 'base64') })
      await expect(dialog(page)).toHaveCount(0)
    }

    await insert('image', { name: 'map.png', mimeType: 'image/png' })
    await expect(image(page, 'map.png')).toHaveJSProperty('naturalWidth', 1)
    await expect
      .poll(() => readVaultFile(page, 'Work/Trip.md'))
      .toMatch(/!\[map\.png\]\(Attachments\/map-\w+\.png\)/)

    await insert('video', { name: 'clip.mp4', mimeType: 'video/mp4' })
    await expect(editor.locator('video')).toHaveAttribute('src', /^blob:/)
    await expect
      .poll(() => readVaultFile(page, 'Work/Trip.md'))
      .toMatch(/!\[\[Attachments\/clip-\w+\.mp4\]\]/)
    expect(await listVaultDir(page, 'Work/Attachments')).toEqual([
      expect.stringMatching(/^clip-/),
      expect.stringMatching(/^map-/),
    ])
  })

  test('45.7 An Attachments folder with a note in it is in the tree like any other', async ({
    vaultPage: page,
  }) => {
    await seed(page, {
      'Work/Plan.md': 'Plan\n',
      'Work/Attachments/a.png': PNG,
      'Home/Trip.md': 'Trip\n',
      'Home/Attachments/a.png': PNG,
      'Home/Attachments/Idea.md': 'An idea\n',
    })
    const tree = page.getByRole('tree', { name: 'Vault file tree' })
    await tree.getByRole('button', { name: 'Expand Work' }).click()
    await expect(tree.getByRole('button', { name: 'Plan', exact: true })).toBeVisible()
    await tree.getByRole('button', { name: 'Expand Home' }).click()
    await expect(tree.getByRole('button', { name: 'Trip', exact: true })).toBeVisible()
    const attachments = tree.getByRole('button', { name: 'Expand Attachments' })
    await expect(attachments).toHaveCount(1)
    await attachments.click()
    await tree.getByRole('button', { name: 'Idea', exact: true }).click()
    await expect(page.locator('.tiptap').first()).toContainText('An idea')
  })

  test('45.8 Files: a folder deleted with its note open does not come back', async ({
    vaultPage: page,
  }) => {
    await seed(page, {
      'Work/Plan.md': 'Plan\n',
      'Work/Attachments/a.png': PNG,
      'Old/Note.md': 'Old\n',
      'Keep/Safe.md': 'Safe\n',
    })
    // Tabs show once there are two.
    await openVaultFile(page, 'Keep/Safe.md')
    await openVaultFile(page, 'Work/Plan.md')
    const tab = page.getByRole('tab').filter({ hasText: 'Plan' })
    await expect(tab).toHaveCount(1)
    await page.locator('.tiptap').first().getByText('Plan').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' typed last')

    await navigateTo(page, 'files')
    await card(page, 'Work').click()
    await card(page, 'Old').click({ modifiers: ['Control'] })
    await expect(page.getByText('2 selected')).toBeVisible()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(dialog(page).getByText('Delete 2 items?')).toBeVisible()
    // What is in a folder goes with it; nothing outside it is offered.
    await expect(dialog(page).getByRole('button', { name: 'Delete' })).toBeEnabled()
    await expect(dialog(page).getByRole('checkbox')).toHaveCount(0)
    await dialog(page).getByRole('button', { name: 'Delete' }).click()
    await expect(card(page, 'Work')).toHaveCount(0)
    await expect(card(page, 'Old')).toHaveCount(0)
    await expect(card(page, 'Keep')).toBeVisible()

    await navigateTo(page, 'vault')
    await expect(tab).toHaveCount(0)
    // Longer than an editor waits to save.
    await page.waitForTimeout(1500)
    expect(await listVaultDir(page, 'Work')).toBeNull()
    await seed(page, {})
    expect(await listVaultDir(page, 'Work')).toBeNull()
    expect(await listVaultDir(page, 'Old')).toBeNull()
    expect(await listVaultDir(page, 'Keep')).toEqual(['Safe.md'])
  })

  test('45.9 Files: a picture renamed in place keeps its links and its open tab', async ({
    vaultPage: page,
  }) => {
    await seed(page, {
      'Home/Trip.md': '![photo](Pictures/a.png)\n\n![[a.png]]\n',
      'Home/Pictures/a.png': PNG,
      'Home/Pictures/taken.png': PNG,
    })
    // Tabs show once there are two.
    await openVaultFile(page, 'Home/Trip.md')
    await openFilesAt(page, 'Home')
    await card(page, 'Home/Pictures').dblclick()
    await card(page, 'Home/Pictures/a.png').dblclick()
    await expect(page.getByRole('tab')).toHaveCount(2)

    await navigateTo(page, 'files')
    const rename = async (path: string, name: string) => {
      await card(page, path).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Rename' }).click()
      const box = page.locator('[data-fb-rename]')
      await box.fill(name)
      return box
    }

    // Escape leaves it, and a name in use is refused.
    await (await rename('Home/Pictures/a.png', 'beach')).press('Escape')
    await expect(page.locator('[data-fb-rename]')).toHaveCount(0)
    await (await rename('Home/Pictures/a.png', 'taken')).press('Enter')
    await expect(page.getByText('A note with that name already exists')).toBeVisible()
    expect(await listVaultDir(page, 'Home/Pictures')).toEqual(['a.png', 'taken.png'])

    await (await rename('Home/Pictures/a.png', 'beach')).press('Enter')
    await expect(card(page, 'Home/Pictures/beach.png')).toBeVisible()
    await expect
      .poll(() => readVaultFile(page, 'Home/Trip.md'), { timeout: 15_000 })
      .toBe('![photo](Pictures/beach.png)\n\n![[beach.png]]\n')
    expect(await listVaultDir(page, 'Home/Pictures')).toEqual(['beach.png', 'taken.png'])

    await navigateTo(page, 'vault')
    await expect(page.getByRole('tab').filter({ hasText: 'beach' })).toHaveCount(1)
    await openVaultFile(page, 'Home/Trip.md')
    await expect(image(page, 'photo')).toHaveJSProperty('naturalWidth', 1)
  })

  test('45.10 Files: a photo two notes share moves once when they move together', async ({
    vaultPage: page,
  }) => {
    await seed(page, {
      'Home/A.md': '![photo](Attachments/photo.png)\n',
      'Home/B.md': '![photo](Attachments/photo.png)\n',
      'Home/Attachments/photo.png': PNG,
      'Work/Plan.md': 'Plan\n',
    })
    await openFilesAt(page, 'Home')
    await card(page, 'Home/A.md').click()
    await card(page, 'Home/B.md').click({ modifiers: ['Control'] })
    await expect(page.getByText('2 selected')).toBeVisible()
    await page.getByRole('button', { name: 'Move', exact: true }).click()
    await dialog(page).getByText('Work', { exact: true }).click()
    await dialog(page).getByRole('button', { name: 'Move here' }).click()

    // The list is read again once both have moved.
    await expect(card(page, 'Home/A.md')).toHaveCount(0)
    await expect(card(page, 'Home/B.md')).toHaveCount(0)
    expect(await listVaultDir(page, 'Work')).toEqual(['A.md', 'Attachments', 'B.md', 'Plan.md'])
    expect(await listVaultDir(page, 'Work/Attachments')).toEqual(['photo.png'])
    expect(await listVaultDir(page, 'Home/Attachments')).toEqual([])

    for (const note of ['Work/A.md', 'Work/B.md']) {
      expect(await readVaultFile(page, note)).toBe('![photo](Attachments/photo.png)\n')
      await openVaultFile(page, note)
      await expect(image(page, 'photo')).toHaveJSProperty('naturalWidth', 1)
    }
  })
})
