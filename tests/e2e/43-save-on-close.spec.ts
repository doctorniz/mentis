import type { Page } from '@playwright/test'
import { test, expect, openVaultFile, readVaultFile, writeVaultFile } from './fixtures'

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
]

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
      await expect(page.getByRole('main').getByText('Zebra').first()).toBeVisible()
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
    test(`43.4${'ab'[i]} What was typed last is kept: ${path}`, async ({ vaultPage: page }) => {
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
      // The first save of this file takes a while to finish.
      await page.evaluate((name) => {
        const w = window as unknown as { slowSave?: 'started' | 'done' }
        const open = FileSystemFileHandle.prototype.createWritable
        FileSystemFileHandle.prototype.createWritable = async function (...args) {
          const writable = await open.apply(this, args)
          if (this.name !== name || w.slowSave) return writable
          w.slowSave = 'started'
          const close = writable.close.bind(writable)
          writable.close = async () => {
            await new Promise((r) => setTimeout(r, 1500))
            await close()
            w.slowSave = 'done'
          }
          return writable
        }
      }, path)
      const slowSave = () => page.evaluate(() => (window as { slowSave?: string }).slowSave)

      await page.locator(editor).click()
      await page.keyboard.press('Control+End')
      await page.keyboard.type('First')
      await expect.poll(slowSave, { timeout: 6000, intervals: [50] }).toBe('started')
      await page.keyboard.type('Last')
      const tab = page.getByRole('tab').filter({ hasText: stem })
      await tab.getByRole('button').click()
      await expect(tab).toHaveCount(0)
      expect(await slowSave()).toBe('started')

      await expect.poll(slowSave).toBe('done')
      await page.waitForTimeout(500)
      expect(await readVaultFile(page, path)).toContain('FirstLast')
    })
  }
})
