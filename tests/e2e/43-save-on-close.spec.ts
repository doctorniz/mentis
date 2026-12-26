import type { Page } from '@playwright/test'
import { test, expect, navigateTo, openVaultFile, readVaultFile, writeVaultFile } from './fixtures'

/**
 * An editor that is left before its next autosave writes what was typed last,
 * whether its tab closes or another one is opened over it.
 */

const tree = (page: Page) => page.getByRole('tree', { name: 'Vault file tree' })

async function typeSource(page: Page, text: string) {
  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(text)
}

const KINDS = [
  { kind: 'code file', path: 'tool.py', text: 'x = 1\n', edit: typeSource },
  {
    kind: 'deck',
    path: 'Talk.slides.md',
    text: '---\nmarp: true\n---\n\n# One\n',
    edit: typeSource,
  },
  {
    kind: 'mind map',
    path: 'Plan.map.md',
    text: '---\ntype: mindmap\n---\n\n- Root\n',
    edit: async (page: Page, text: string) => {
      await page.getByRole('button', { name: 'Add node' }).click()
      const label = page.getByPlaceholder('Node label')
      await label.fill(text)
      await label.press('Enter')
    },
  },
  {
    kind: 'board',
    path: 'Sprint.kan.md',
    text: '## To Do\n\n- [ ] First task\n',
    edit: async (page: Page, text: string) => {
      const add = page.getByPlaceholder('Add card...').first()
      await add.fill(text)
      await add.press('Enter')
    },
  },
  {
    kind: 'list',
    path: 'Shop.list.md',
    text: '---\ntype: list\n---\n- [ ] Milk\n',
    edit: async (page: Page, text: string) => {
      const add = page.getByLabel('Add an item')
      await add.fill(text)
      await add.press('Enter')
    },
  },
]

/** The first save of the file called `name` takes a while to finish. */
async function slowFirstSave(page: Page, name: string, ms: number) {
  await page.evaluate(
    ([name, ms]) => {
      const w = window as unknown as { slowSave?: 'started' | 'done' }
      const open = FileSystemFileHandle.prototype.createWritable
      FileSystemFileHandle.prototype.createWritable = async function (...args) {
        const writable = await open.apply(this, args)
        if (this.name !== name || w.slowSave) return writable
        w.slowSave = 'started'
        const close = writable.close.bind(writable)
        writable.close = async () => {
          await new Promise((r) => setTimeout(r, ms))
          await close()
          w.slowSave = 'done'
        }
        return writable
      }
    },
    [name, ms] as const,
  )
}
const slowSave = (page: Page) => page.evaluate(() => (window as { slowSave?: string }).slowSave)

for (const [i, { kind, path, text, edit }] of KINDS.entries()) {
  test.describe(`43 — Leaving a ${kind}`, () => {
    // The tree and the tab may show the name with its ending.
    const title = new RegExp(`^${path.split('.')[0]}`)
    const row = (page: Page, name: string | RegExp) =>
      tree(page).getByRole('button', { name }).first()
    const tab = (page: Page) => page.getByRole('tab').filter({ hasText: path.split('.')[0] })

    test.beforeEach(async ({ vaultPage: page }) => {
      await writeVaultFile(page, path, text)
      await writeVaultFile(page, 'Other.md', 'Other.\n')
      await page.reload()
      await expect(tree(page)).toBeVisible()
      await openVaultFile(page, 'Other.md')
      await row(page, title).click()
    })

    test(`43.${i + 1}a Opening another file saves it`, async ({ vaultPage: page }) => {
      await edit(page, 'Zebra')
      await row(page, 'Other').click()
      await expect.poll(() => readVaultFile(page, path), { timeout: 2000 }).toContain('Zebra')
      // Saved, so its tab is no longer marked.
      await expect(tab(page).getByText('•')).toHaveCount(0)
    })

    test(`43.${i + 1}b Closing the tab saves it, and it opens again as left`, async ({
      vaultPage: page,
    }) => {
      await edit(page, 'Zebra')
      await tab(page).getByRole('button').click()
      await expect(tab(page)).toHaveCount(0)
      await row(page, title).click()
      const main = page.getByRole('main')
      // A list's items are text boxes.
      await expect(main.getByText('Zebra').or(main.getByLabel('Done: Zebra')).first()).toBeVisible()
      expect(await readVaultFile(page, path)).toContain('Zebra')
    })

    test(`43.${i + 1}c Deleting it does not bring it back`, async ({ vaultPage: page }) => {
      await edit(page, 'Zebra')
      const item = tree(page)
        .getByRole('treeitem')
        .filter({ hasText: path.split('.')[0] })
      await item.hover()
      await item.getByRole('button', { name: /^Delete / }).click()
      await page.getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(item).toHaveCount(0)
      await page.waitForTimeout(500)
      expect(await readVaultFile(page, path)).toBe('')
    })
  })
}

test.describe('43 — Leaving during an autosave', () => {
  for (const [i, { path, text, editor }] of [
    { path: 'tool.py', text: 'x = 1\n', editor: '.cm-content' },
    { path: 'Plain.md', text: 'Start\n', editor: '.ProseMirror' },
  ].entries()) {
    test(`43.6${'ab'[i]} What was typed last is kept: ${path}`, async ({ vaultPage: page }) => {
      await writeVaultFile(page, path, text)
      await writeVaultFile(page, 'Other.md', 'Other.\n')
      await page.reload()
      await expect(tree(page)).toBeVisible()
      await openVaultFile(page, 'Other.md')
      const stem = path.split('.')[0]
      await tree(page)
        .getByRole('button', { name: new RegExp(`^${stem}`) })
        .first()
        .click()
      await expect(page.locator(editor)).toContainText(text.trim())
      await slowFirstSave(page, path, 1500)

      await page.locator(editor).click()
      await page.keyboard.press('Control+End')
      await page.keyboard.type('First')
      await expect.poll(() => slowSave(page), { timeout: 6000, intervals: [50] }).toBe('started')
      await page.keyboard.type('Last')
      const tab = page.getByRole('tab').filter({ hasText: stem })
      await tab.getByRole('button').click()
      await expect(tab).toHaveCount(0)
      expect(await slowSave(page)).toBe('started')

      await expect.poll(() => slowSave(page)).toBe('done')
      await page.waitForTimeout(500)
      expect(await readVaultFile(page, path)).toContain('FirstLast')
    })
  }
})

test.describe('43 — Files, while a closed editor is still saving', () => {
  const card = (page: Page, path: string) => page.locator(`[data-fb-path="${path}"]`)
  const dialog = (page: Page) => page.getByRole('dialog')

  const kinds = KINDS.filter((k) => k.kind === 'board' || k.kind === 'list')

  test.beforeEach(async ({ vaultPage: page }) => {
    for (const { path, text } of kinds) await writeVaultFile(page, path, text)
    await writeVaultFile(page, 'Other.md', 'Other.\n')
    await writeVaultFile(page, 'Work/Note.md', 'Note.\n')
    await page.reload()
    await expect(tree(page)).toBeVisible()
  })

  for (const [i, { kind, path, edit }] of kinds.entries()) {
    const stem = path.split('.')[0]

    /** Edit it, close its tab, and go to Files, all before that last save is done. */
    const editAndClose = async (page: Page) => {
      await openVaultFile(page, 'Other.md')
      await openVaultFile(page, path)
      await slowFirstSave(page, path, 6000)
      await edit(page, 'Zebra')
      const tab = page.getByRole('tab').filter({ hasText: stem })
      await tab.getByRole('button').click()
      await expect(tab).toHaveCount(0)
      await navigateTo(page, 'files')
      await card(page, path).click({ button: 'right' })
    }

    test(`43.7${'ab'[i]} Moving a ${kind} takes the last edit along`, async ({
      vaultPage: page,
    }) => {
      await editAndClose(page)
      await page.getByRole('menuitem', { name: 'Move…' }).click()
      await dialog(page).getByText('Work', { exact: true }).click()
      await dialog(page).getByRole('button', { name: 'Move here' }).click()
      expect(await slowSave(page)).toBe('started')
      await expect(card(page, path)).toHaveCount(0)
      expect(await slowSave(page)).toBe('done')
      expect(await readVaultFile(page, `Work/${path}`)).toContain('Zebra')
      expect(await readVaultFile(page, path)).toBe('')
    })

    test(`43.8${'ab'[i]} Deleting a ${kind} does not bring it back`, async ({
      vaultPage: page,
    }) => {
      await editAndClose(page)
      await page.getByRole('menuitem', { name: 'Delete' }).click()
      await expect(dialog(page)).toBeVisible()
      expect(await slowSave(page)).toBe('started')
      // Its button waits for the save, to know what else could go.
      await dialog(page).getByRole('button', { name: 'Delete' }).click()
      await expect(card(page, path)).toHaveCount(0)
      expect(await slowSave(page)).toBe('done')
      await page.waitForTimeout(500)
      expect(await readVaultFile(page, path)).toBe('')
    })
  }
})
