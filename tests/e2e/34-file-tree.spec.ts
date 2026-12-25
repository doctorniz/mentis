import { readdirSync, readFileSync } from 'node:fs'
import { test, expect, openVaultFile, readVaultFile, writeVaultFile } from './fixtures'

/**
 * The file tree on opening a vault that has files in it. Reading a folder can
 * take a while (a phone's picked folder is slow), and until it has been read
 * the tree must not claim the vault is empty.
 */

test.describe('34 — File tree', () => {
  test('34.1 A vault that has files never reads "No files yet." while it opens', async ({
    vaultPage: page,
  }) => {
    for (const name of ['Alpha', 'Beta', 'Gamma']) {
      await writeVaultFile(page, `${name}/Note.md`, `# ${name}\n`)
    }
    // Reopened once, so the saved index knows the folders.
    await page.addInitScript(() => {
      const w = window as unknown as { __reconciled?: number }
      window.addEventListener('ink:search-index-reconciled', () => (w.__reconciled = 1))
    })
    await page.reload()
    await page.waitForFunction(() => (window as unknown as { __reconciled?: number }).__reconciled)

    // Then every folder read takes a second and a half.
    await page.addInitScript(() => {
      const proto = FileSystemDirectoryHandle.prototype as unknown as {
        entries: () => AsyncIterableIterator<unknown>
      }
      const entries = proto.entries
      proto.entries = async function* (this: unknown) {
        await new Promise((r) => setTimeout(r, 1500))
        yield* entries.call(this)
      }
    })
    await page.reload()

    const empty = page.getByText('No files yet.')
    const tree = page.getByRole('tree', { name: 'Vault file tree' })
    const deadline = Date.now() + 8000
    while (Date.now() < deadline) {
      expect(await empty.isVisible(), 'the tree called a vault with files empty').toBe(false)
      if (await tree.getByRole('treeitem').count()) break
      await page.waitForTimeout(25)
    }
    await expect(tree.getByRole('treeitem', { name: /Alpha/ })).toBeVisible()
  })

  test('34.2 An empty vault shows the pinned pages, not "No files yet."', async ({
    vaultPage: page,
  }) => {
    // A new vault holds only the Tutorials; remove them (the app's own folder stays).
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory()
      const vaults = await root.getDirectoryHandle('vaults')
      const iter = (vaults as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()
      for await (const e of iter) {
        if (e.kind !== 'directory') continue
        const dir = e as FileSystemDirectoryHandle
        const names: string[] = []
        for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys())
          names.push(name)
        for (const n of names) if (!n.startsWith('_')) await dir.removeEntry(n, { recursive: true })
      }
    })
    await page.reload()
    const tree = page.getByRole('tree', { name: 'Vault file tree' })
    await expect(tree.getByRole('treeitem', { name: 'Calendar' })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('No files yet.')).toBeHidden()
  })

  // Sync keeps an unedited tutorial on its device, so reading one must not count as editing.
  test('34.3 Every tutorial keeps its text when read, and when saved', async ({
    vaultPage: page,
  }) => {
    test.setTimeout(120_000)
    const dir = 'src/lib/vault/tutorials'
    const [first, ...rest] = readdirSync(dir).sort()
    for (const name of [...rest, first!]) {
      await openVaultFile(page, `Tutorials/${name}`)
      await expect(page.locator('input[aria-label="Note title"]')).toHaveValue(
        name.replace(/\.md$/, ''),
      )
      await expect(page.locator('.tiptap').first()).toContainText(/\w/)
    }
    await page.keyboard.press('Control+5')
    await page.waitForTimeout(500)
    const source = (name: string) => readFileSync(`${dir}/${name}`, 'utf8').replace(/\r\n/g, '\n')
    for (const name of [first!, ...rest]) {
      expect(await readVaultFile(page, `Tutorials/${name}`), name).toBe(source(name))
    }

    // A letter typed and deleted has the editor write the note.
    for (const name of [first!, ...rest]) {
      await openVaultFile(page, `Tutorials/${name}`)
      await expect(page.locator('input[aria-label="Note title"]')).toHaveValue(
        name.replace(/\.md$/, ''),
      )
      await expect(page.locator('.tiptap').first()).toContainText(/\w/)
      await page.locator('.tiptap').first().focus()
      await page.keyboard.type('x')
      await page.keyboard.press('Backspace')
    }
    await page.keyboard.press('Control+5')

    for (const name of [first!, ...rest]) {
      const text = source(name)
      await expect
        .poll(() => readVaultFile(page, `Tutorials/${name}`))
        .toMatch(/^---\nmodified: [^\n]*\n---\n/)
      const saved = await readVaultFile(page, `Tutorials/${name}`)
      expect(saved.replace(/^---\nmodified: [^\n]*\n---\n/, ''), name).toBe(text)
    }
  })
})
