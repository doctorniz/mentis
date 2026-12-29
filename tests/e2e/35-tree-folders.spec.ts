import {
  test,
  expect,
  navigateTo,
  waitForToast,
  enableChat,
  readVaultFile,
  writeVaultFile,
} from './fixtures'

/**
 * The sidebar has one list of places: the file tree. Chat, Calendar, Tasks,
 * Thoughts and Bookmarks are its first rows, whether or not their folders
 * exist yet, and folders are made and renamed in the tree itself.
 */

type Page = import('@playwright/test').Page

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

const tree = (page: Page) => page.getByRole('tree', { name: 'Vault file tree' })

/** Folder row actions stay hidden until the row is hovered. */
async function clickFolderAction(page: Page, folder: string, action: string) {
  const row = tree(page)
    .getByRole('treeitem')
    .filter({
      has: page.getByRole('button', { name: new RegExp(`^(Expand|Collapse) ${folder}$`) }),
    })
    .first()
  await row.hover()
  await page.getByRole('button', { name: action }).click()
}

/** A file's row, by the title it shows. */
const fileRow = (page: Page, title: string) =>
  tree(page)
    .getByRole('treeitem')
    .filter({ has: page.getByRole('button', { name: title, exact: true }) })
    .last()

/** A finger held still on `target` past the menu's 700 ms, then lifted: real touch events, by DevTools. */
async function longPress(page: Page, target: ReturnType<Page['locator']>) {
  await target.scrollIntoViewIfNeeded()
  const b = await target.boundingBox()
  if (!b) throw new Error('not on screen')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }],
  })
  await page.waitForTimeout(900)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

test.describe('35 — Folders in the tree', () => {
  test('35.1 The pages are the first rows, once each, and the main nav lists none of them', async ({
    vaultPage: page,
  }) => {
    const t = tree(page)
    for (const name of ['Calendar', 'Tasks', 'Thoughts', 'Bookmarks']) {
      await expect(t.getByRole('button', { name, exact: true })).toHaveCount(1)
    }
    const nav = page.getByRole('navigation', { name: 'Main views' })
    await expect(nav.getByRole('button', { name: /^Today, / })).toBeVisible()
    await expect(
      nav.getByRole('button', { name: /^(Calendar|Tasks|Thoughts|Bookmarks)/ }),
    ).toHaveCount(0)

    // They come before the user's own folders.
    const labels = await t.getByRole('button').allTextContents()
    expect(labels.slice(0, 4)).toEqual(['Calendar', 'Tasks', 'Thoughts', 'Bookmarks'])
  })

  test('35.1b With chat on, the Chat row is the saved-chats folder: one row, not two', async ({
    vaultPage: page,
  }) => {
    await enableChat(page)
    const t = tree(page)
    await expect(t.getByRole('button', { name: 'Chat', exact: true })).toHaveCount(1)
    await expect(t.getByRole('button', { name: 'Expand Chat', exact: true })).toHaveCount(1)
    // Its name opens the page; its arrow only lists the chats.
    await expect(t.getByRole('button', { name: 'Calendar', exact: true })).toHaveCount(1)
    await t.getByRole('button', { name: 'Chat', exact: true }).click()
    await expect(page.locator('textarea').first()).toBeVisible({ timeout: 10_000 })
  })

  test('35.2 Thoughts is on disk only once something is saved in it', async ({
    vaultPage: page,
  }) => {
    expect(await listVaultDir(page, 'Thoughts')).toBeNull()
    await navigateTo(page, 'board')
    const input = page.getByRole('textbox', { name: 'Capture' }).first()
    await input.fill('First thought')
    await input.press('Enter')
    await expect(
      page.locator('.break-inside-avoid').filter({ hasText: 'First thought' }),
    ).toBeVisible()
    await expect.poll(() => listVaultDir(page, 'Thoughts')).not.toBeNull()
    await expect(tree(page).getByRole('button', { name: 'Thoughts', exact: true })).toHaveCount(1)
  })

  test('35.3 A new folder is named in the tree, with no dialog', async ({ vaultPage: page }) => {
    await page.getByRole('button', { name: 'New folder', exact: true }).first().click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const box = tree(page).getByRole('textbox', { name: 'Folder name' })
    await expect(box).toBeFocused()
    await box.fill('Projects')
    await box.press('Enter')

    await expect(tree(page).getByRole('button', { name: 'Expand Projects' })).toBeVisible()
    await expect(box).toHaveCount(0)
    expect(await listVaultDir(page, 'Projects')).toEqual([])
  })

  test('35.4 Escape drops a new folder that was never named', async ({ vaultPage: page }) => {
    await page.getByRole('button', { name: 'New folder', exact: true }).first().click()
    const box = tree(page).getByRole('textbox', { name: 'Folder name' })
    await box.fill('Nope')
    await box.press('Escape')
    await expect(box).toHaveCount(0)
    expect(await listVaultDir(page, 'Nope')).toBeNull()
  })

  test('35.5 A subfolder is named inside its parent', async ({ vaultPage: page }) => {
    await page.getByRole('button', { name: 'New folder', exact: true }).first().click()
    await tree(page).getByRole('textbox', { name: 'Folder name' }).fill('Work')
    await page.keyboard.press('Enter')
    await expect(tree(page).getByRole('button', { name: 'Expand Work' })).toBeVisible()

    await clickFolderAction(page, 'Work', 'New subfolder in Work')
    const box = tree(page).getByRole('textbox', { name: 'Folder name' })
    await box.fill('Reports')
    await box.press('Enter')
    await expect.poll(() => listVaultDir(page, 'Work')).toEqual(['Reports'])
    await expect(tree(page).getByRole('button', { name: 'Expand Reports' })).toBeVisible()
  })

  test('35.6 A folder is renamed in its own row', async ({ vaultPage: page }) => {
    await page.getByRole('button', { name: 'New folder', exact: true }).first().click()
    await tree(page).getByRole('textbox', { name: 'Folder name' }).fill('Drafts')
    await page.keyboard.press('Enter')
    await expect(tree(page).getByRole('button', { name: 'Expand Drafts' })).toBeVisible()

    await clickFolderAction(page, 'Drafts', 'Rename Drafts')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const box = tree(page).getByRole('textbox', { name: 'New folder name' })
    await expect(box).toHaveValue('Drafts')
    await box.fill('Finals')
    await box.press('Enter')

    await expect(tree(page).getByRole('button', { name: 'Expand Finals' })).toBeVisible()
    await expect(tree(page).getByRole('button', { name: 'Expand Drafts' })).toHaveCount(0)
    expect(await listVaultDir(page, 'Finals')).toEqual([])
    expect(await listVaultDir(page, 'Drafts')).toBeNull()
  })

  test('35.7 A name already in use is refused and the box stays open', async ({
    vaultPage: page,
  }) => {
    for (const name of ['One', 'Two']) {
      await page.getByRole('button', { name: 'New folder', exact: true }).first().click()
      await tree(page).getByRole('textbox', { name: 'Folder name' }).fill(name)
      await page.keyboard.press('Enter')
      await expect(tree(page).getByRole('button', { name: `Expand ${name}` })).toBeVisible()
    }

    await clickFolderAction(page, 'Two', 'Rename Two')
    const box = tree(page).getByRole('textbox', { name: 'New folder name' })
    await box.fill('One')
    await box.press('Enter')
    await waitForToast(page, /already exists/)
    await expect(box).toBeVisible()
    await box.press('Escape')
    await expect(tree(page).getByRole('button', { name: 'Expand Two' })).toBeVisible()
  })

  test('35.8 A folder’s icon is picked from its menu; its _config.md is listed nowhere', async ({
    vaultPage: page,
  }) => {
    await writeVaultFile(page, 'Work/Plan.md', '# Plan\n')
    const work = tree(page).getByRole('button', { name: /^(Expand|Collapse) Work$/ })
    const openPicker = async () => {
      await work.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Icon…' }).click()
      await expect(page.getByRole('dialog', { name: 'Icon' })).toBeVisible()
    }
    const choose = (name: string) =>
      page.getByRole('dialog', { name: 'Icon' }).getByRole('button', { name, exact: true }).click()
    await expect(work.locator('svg.lucide-folder')).toBeVisible()

    await openPicker()
    await choose('briefcase')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(work.locator('svg.lucide-briefcase')).toBeVisible()
    expect(await readVaultFile(page, 'Work/_config.md')).toBe('---\nicon: briefcase\n---\n')
    // Another pick shows without a relaunch.
    await openPicker()
    await choose('plane')
    await expect(work.locator('svg.lucide-plane')).toBeVisible()
    await openPicker()
    await choose('briefcase')
    await expect(work.locator('svg.lucide-briefcase')).toBeVisible()

    await page.reload()
    await expect(work.locator('svg.lucide-briefcase')).toBeVisible({ timeout: 30_000 })
    // The page still takes clicks, and the folder lists its note alone.
    await work.click()
    await expect(tree(page).getByRole('button', { name: 'Plan', exact: true })).toBeVisible()
    await expect(tree(page).getByText(/_config/)).toHaveCount(0)
    // A file has no icon to pick.
    await tree(page).getByRole('button', { name: 'Plan', exact: true }).click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Icon…' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await work.click()
    await expect(tree(page).getByRole('button', { name: 'Expand Work' })).toBeVisible()
    await clickFolderAction(page, 'Work', 'Rename Work')
    const box = tree(page).getByRole('textbox', { name: 'New folder name' })
    await box.fill('Job')
    await box.press('Enter')
    const job = tree(page).getByRole('button', { name: /^(Expand|Collapse) Job$/ })
    await expect(job.locator('svg.lucide-briefcase')).toBeVisible()

    await job.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Icon…' }).click()
    await choose('None')
    await expect(job.locator('svg.lucide-folder')).toBeVisible()
    expect(await listVaultDir(page, 'Job')).toEqual(['Plan.md'])

    await navigateTo(page, 'files')
    await writeVaultFile(page, 'Job/_config.md', '---\nicon: book\n---\n')
    await expect(job.locator('svg.lucide-book')).toBeVisible()
    const main = page.getByRole('main')
    await main.getByText('Job', { exact: true }).first().dblclick()
    await expect(main.getByText(/^Plan/).first()).toBeVisible()
    await expect(main.getByText(/_config/)).toHaveCount(0)
  })
})

// A phone has no tree (its Home lists the folders), so the touch screen that shows one is a tablet.
test.describe('35 — Folders in the tree, by touch', () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true })

  test('35.9 A folder’s actions show and take a tap, with nothing hovered', async ({
    vaultPage: page,
  }) => {
    expect(await page.evaluate(() => window.matchMedia('(hover: none)').matches)).toBe(true)
    await page.getByRole('button', { name: 'New folder', exact: true }).first().tap()
    const box = tree(page).getByRole('textbox', { name: 'Folder name' })
    await box.fill('Work')
    await box.press('Enter')
    await expect(tree(page).getByRole('button', { name: 'Expand Work' })).toBeVisible()

    // Playwright counts opacity 0 as visible: check the style itself.
    for (const name of ['New subfolder in Work', 'Rename Work', 'Delete Work']) {
      const action = tree(page).getByRole('button', { name })
      await expect(action).toHaveCSS('opacity', '1')
      await expect(action).toHaveCSS('pointer-events', 'auto')
    }

    await tree(page).getByRole('button', { name: 'New subfolder in Work' }).tap()
    await expect(box).toBeVisible()
    await box.fill('Reports')
    await box.press('Enter')
    await expect.poll(() => listVaultDir(page, 'Work')).toEqual(['Reports'])
  })

  test('35.10 A file’s actions show and take a tap in an open folder, without selecting it', async ({
    vaultPage: page,
  }) => {
    await writeVaultFile(page, 'Work/Plan.md', '# Plan\n')
    await tree(page).getByRole('button', { name: 'Expand Work' }).tap()
    const row = fileRow(page, 'Plan')
    await expect(row).toHaveAttribute('aria-selected', 'false')
    for (const name of ['Star note', 'Rename Plan.md', 'Delete Plan.md']) {
      const action = row.getByRole('button', { name })
      await expect(action).toHaveCSS('opacity', '1')
      await expect(action).toHaveCSS('pointer-events', 'auto')
    }

    await row.getByRole('button', { name: 'Rename Plan.md' }).tap()
    const box = tree(page).getByRole('textbox')
    await expect(box).toHaveValue('Plan')
    await box.press('Escape')
    await expect(box).toHaveCount(0)

    await row.getByRole('button', { name: 'Star note' }).tap()
    await expect(row.getByRole('button', { name: 'Remove star' })).toHaveCSS('opacity', '1')
    await expect(row).toHaveAttribute('aria-selected', 'false')

    // The name still opens the note on the first tap.
    await row.getByRole('button', { name: 'Plan', exact: true }).tap()
    await expect(row).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.tiptap').filter({ hasText: 'Plan' })).toBeVisible()
  })

  test('35.11 A long press on a file or a folder opens its menu', async ({ vaultPage: page }) => {
    await writeVaultFile(page, 'Work/Plan.md', '# Plan\n')
    const work = tree(page).getByRole('button', { name: 'Expand Work' })
    const menu = page.getByRole('menu')
    const item = (name: string) => menu.getByRole('menuitem', { name, exact: true })

    await longPress(page, work)
    for (const name of ['New subfolder', 'Rename', 'Icon…', 'Delete folder']) {
      await expect(item(name)).toBeVisible()
    }
    await item('Icon…').tap()
    await expect(page.getByRole('dialog', { name: 'Icon' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // The press opened the menu only: the folder is still closed.
    await work.tap()
    const row = fileRow(page, 'Plan')
    const name = row.getByRole('button', { name: 'Plan', exact: true })
    await longPress(page, name)
    for (const label of ['Open', 'Star', 'Rename', 'Delete Plan.md']) {
      await expect(item(label)).toBeVisible()
    }
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(row).toHaveAttribute('aria-selected', 'false')

    await longPress(page, name)
    await item('Rename').tap()
    await expect(tree(page).getByRole('textbox')).toHaveValue('Plan')
  })
})
