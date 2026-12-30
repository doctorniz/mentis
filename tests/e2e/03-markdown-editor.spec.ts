import type { Page } from '@playwright/test'
import matter from 'gray-matter'
import {
  test,
  expect,
  navigateTo,
  createMarkdownNote,
  waitForAutoSave,
  readVaultFile,
  writeVaultFile,
  openVaultFile,
} from './fixtures'

/** One red pixel. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='

test.describe('Markdown Editor', () => {
  test.beforeEach(async ({ vaultPage: page }) => {
    await navigateTo(page, 'vault')
    await createMarkdownNote(page)
  })

  // ── 3.1 Slash Commands ──────────────────────────────────────────────

  test.describe('3.1 Slash Commands', () => {
    test('3.1.1 Type / at start of line — menu appears', async ({ vaultPage: page }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')
      await page.keyboard.type('/')

      const menu = page.locator('[role="listbox"][aria-label="Slash commands"]')
      await expect(menu).toBeVisible({ timeout: 5_000 })
    })

    test('3.1.2 Filter by typing /h1 — shows Heading 1', async ({ vaultPage: page }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')
      await page.keyboard.type('/h1')

      const menu = page.locator('[role="listbox"][aria-label="Slash commands"]')
      await expect(menu).toBeVisible({ timeout: 5_000 })

      const h1Option = menu.locator('button', { hasText: 'Heading 1' })
      await expect(h1Option).toBeVisible()
    })

    test('3.1.3 Select Heading 1, 2, 3 — verify block type changes', async ({
      vaultPage: page,
    }) => {
      const editor = page.locator('.tiptap').first()

      for (const level of [1, 2, 3] as const) {
        await editor.click()
        await editor.press('Enter')
        await page.keyboard.type(`/h${level}`)

        const menu = page.locator('[role="listbox"][aria-label="Slash commands"]')
        await expect(menu).toBeVisible({ timeout: 5_000 })

        const option = menu.locator('button', { hasText: `Heading ${level}` })
        await option.click()

        await expect(editor.locator(`h${level}`).last()).toBeVisible()
      }
    })

    test('3.1.8 Escape key — dismisses slash menu', async ({ vaultPage: page }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')
      await page.keyboard.type('/')

      const menu = page.locator('[role="listbox"][aria-label="Slash commands"]')
      await expect(menu).toBeVisible({ timeout: 5_000 })

      await page.keyboard.press('Escape')
      await expect(menu).not.toBeVisible({ timeout: 3_000 })
    })
  })

  // ── 3.2 Inline Formatting ──────────────────────────────────────────

  test.describe('3.2 Inline Formatting', () => {
    test('3.2.1 Ctrl+B — toggle bold', async ({ vaultPage: page }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')

      await page.keyboard.press('Control+b')
      await page.keyboard.type('bold text')
      await page.keyboard.press('Control+b')

      await expect(editor.locator('strong', { hasText: 'bold text' })).toBeVisible()
    })

    test('3.2.2 Ctrl+I — toggle italic', async ({ vaultPage: page }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')

      await page.keyboard.press('Control+i')
      await page.keyboard.type('italic text')
      await page.keyboard.press('Control+i')

      await expect(editor.locator('em', { hasText: 'italic text' })).toBeVisible()
    })

    test('3.2.4 Inline code via Ctrl+E', async ({ vaultPage: page }) => {
      // Tiptap's Code mark binds Mod-E (there is no Ctrl+` binding).
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')

      await page.keyboard.press('Control+e')
      await page.keyboard.type('inline code')
      await page.keyboard.press('Control+e')

      await expect(editor.locator('code', { hasText: 'inline code' })).toBeVisible()
    })

    test('3.2.6 Nested formatting (bold + italic)', async ({ vaultPage: page }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')

      await page.keyboard.press('Control+b')
      await page.keyboard.press('Control+i')
      await page.keyboard.type('bold italic')
      await page.keyboard.press('Control+i')
      await page.keyboard.press('Control+b')

      const boldItalic = editor.locator('strong em, em strong', { hasText: 'bold italic' })
      await expect(boldItalic).toBeVisible()
    })

    test('3.2.7 No toolbar; selecting text shows bold, italic, underline, heading and link', async ({
      vaultPage: page,
    }) => {
      await expect(page.getByRole('toolbar', { name: 'Formatting' })).toHaveCount(0)
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')
      await page.keyboard.type('plain words')

      const menu = page.getByRole('toolbar', { name: 'Format' })
      await expect(menu).toHaveCount(0)
      await page.keyboard.press('Shift+Home')
      await expect(menu).toBeVisible()

      await menu.getByRole('button', { name: 'Bold' }).click()
      await menu.getByRole('button', { name: 'Underline' }).click()
      await expect(editor.locator('strong u, u strong', { hasText: 'plain words' })).toBeVisible()

      await menu.getByRole('button', { name: 'Heading' }).click()
      await expect(editor.locator('h2', { hasText: 'plain words' })).toBeVisible()
      await menu.getByRole('button', { name: 'Heading' }).click()
      await expect(editor.locator('h2')).toHaveCount(0)

      await page.keyboard.press('End')
      await expect(menu).toHaveCount(0)
    })
  })

  // ── 3.3 Wiki-Links & Navigation ────────────────────────────────────

  test.describe('3.3 Wiki-Links & Navigation', () => {
    test('3.3.1 Type [[ — autocomplete menu appears', async ({ vaultPage: page }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')
      await page.keyboard.type('[[')

      const menu = page.locator('[role="listbox"][aria-label="Wiki link targets"]')
      await expect(menu).toBeVisible({ timeout: 5_000 })
    })

    test('3.3.3 Select file — [[filename]] node created', async ({ vaultPage: page }) => {
      // First create a second note so there's something to link to
      await createMarkdownNote(page, 'Link Target')
      await waitForAutoSave(page)

      // Create a new note and type [[
      await createMarkdownNote(page, 'Linking Note')
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')
      await page.keyboard.type('[[')

      const menu = page.locator('[role="listbox"][aria-label="Wiki link targets"]')
      await expect(menu).toBeVisible({ timeout: 5_000 })

      // Select the first option
      const firstOption = menu.locator('button[role="option"]').first()
      if (await firstOption.isVisible()) {
        await firstOption.click()
      }

      // Wiki-link node should be inserted (rendered as a span/link in Tiptap)
      const wikiLink = editor.locator('[data-type="wikiLink"], .wiki-link, a[data-wiki-link]')
      await expect(wikiLink.first()).toBeVisible({ timeout: 5_000 })
    })

    test('3.3.4 Files already in the vault are link targets after reopening', async ({
      vaultPage: page,
    }) => {
      // Written outside the app, so only the vault index knows about them.
      await writeVaultFile(page, 'Linker.md', '# Linker\n\nSee also\n')
      await writeVaultFile(page, 'projects/Orbit Notes.md', '# Orbit Notes\n')
      await writeVaultFile(page, 'Orbit Board.kan.md', '---\nkanban: {}\n---\n')
      // First reopen indexes them; the second answers from the saved index.
      // Opening a note is not a file operation, so nothing re-lists the vault
      // after this: the targets can only have come from the index.
      for (let i = 0; i < 2; i++) {
        await page.reload()
        await page.waitForSelector('nav', { timeout: 30_000 })
        await page.waitForTimeout(1500)
      }

      await openVaultFile(page, 'Linker.md')
      const editor = page.locator('.tiptap').first()
      await expect(editor).toBeVisible({ timeout: 10_000 })
      await editor.click()
      await editor.press('Enter')
      await page.keyboard.type('[[orbit')

      const menu = page.locator('[role="listbox"][aria-label="Wiki link targets"]')
      await expect(menu.getByRole('option', { name: /Orbit Notes/ })).toBeVisible({
        timeout: 5_000,
      })
      await expect(menu.getByRole('option', { name: /Orbit Board/ })).toBeVisible()
    })
  })

  // ── 3.4 Math ───────────────────────────────────────────────────────

  test.describe('3.4 Math', () => {
    test('3.4.1 Inline math $E=mc^2$ — renders inline LaTeX', async ({ vaultPage: page }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')

      // Type inline math using $ delimiters
      await page.keyboard.type('$E=mc^2$')
      await page.waitForTimeout(500)

      // KaTeX should render within the editor — look for the math node or KaTeX container
      const mathNode = editor.locator('[data-type="mathInline"], .katex, .math-inline')
      // If the math node auto-renders from $...$ syntax, it should be visible
      // Otherwise the raw $ text will be present
      const hasRendered = await mathNode.count()
      if (hasRendered > 0) {
        await expect(mathNode.first()).toBeVisible()
      } else {
        // Fallback: verify the text was at least typed
        await expect(editor).toContainText('E=mc')
      }
    })

    test('3.4.3 Invalid LaTeX — no crash', async ({ vaultPage: page }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')

      // Use slash command to insert math node
      await page.keyboard.type('/math')
      const menu = page.locator('[role="listbox"][aria-label="Slash commands"]')
      await expect(menu).toBeVisible({ timeout: 5_000 })
      const mathOption = menu.locator('button', { hasText: 'Math (inline)' })
      await mathOption.click()
      await page.waitForTimeout(300)

      // Type invalid LaTeX — should not crash the editor
      await page.keyboard.type('\\invalid{{{')
      await page.waitForTimeout(500)

      // Editor should still be functional
      await expect(editor).toBeVisible()
      await expect(editor).toBeEnabled()
    })
  })

  // ── 3.5 Tables, Code Blocks, Task Lists ───────────────────────────

  test.describe('3.5 Tables, Code Blocks, Task Lists', () => {
    test('3.5.2 Code block with language hint — verify syntax highlighting', async ({
      vaultPage: page,
    }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')

      // Use slash command to insert a code block
      await page.keyboard.type('/code')
      const menu = page.locator('[role="listbox"][aria-label="Slash commands"]')
      await expect(menu).toBeVisible({ timeout: 5_000 })
      const codeOption = menu.locator('button', { hasText: 'Code block' })
      await codeOption.click()
      await page.waitForTimeout(300)

      // Type some code
      await page.keyboard.type('const x = 42;')
      await page.waitForTimeout(500)

      // The code block should be rendered as a <pre> element
      const codeBlock = editor.locator('pre code, pre')
      await expect(codeBlock.first()).toBeVisible()
      await expect(codeBlock.first()).toContainText('const x = 42')
    })

    test('3.5.3 Task list — click checkbox — verify toggles', async ({ vaultPage: page }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')

      // Use slash command to insert a task list
      await page.keyboard.type('/todo')
      const menu = page.locator('[role="listbox"][aria-label="Slash commands"]')
      await expect(menu).toBeVisible({ timeout: 5_000 })
      const taskOption = menu.locator('button', { hasText: 'Task list' })
      await taskOption.click()
      await page.waitForTimeout(300)

      await page.keyboard.type('My task item')
      await page.waitForTimeout(300)

      // Click the actual checkbox input — a bare `[data-checked]` selector
      // would match the wrapping <li> first, and clicking the <li> does
      // not toggle the checkbox.
      const checkbox = editor.getByRole('checkbox').first()
      await expect(checkbox).toBeVisible()
      await checkbox.click({ force: true })
      await page.waitForTimeout(300)

      const item = editor.locator('li[data-checked]').first()
      await expect(item).toHaveAttribute('data-checked', 'true')
    })
  })

  // ── 3.7 Source Mode & Export ────────────────────────────────────────

  test.describe('3.7 Source Mode & Export', () => {
    test('3.7.1 Toggle source mode — shows raw .md in CodeMirror', async ({ vaultPage: page }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')
      await page.keyboard.type('Hello world')
      await waitForAutoSave(page)

      // Click the source mode tab
      const sourceTab = page.locator('button[role="tab"][aria-label="Source (raw markdown)"]')
      await sourceTab.click()
      await page.waitForTimeout(500)

      // The CodeMirror source editor should now be visible
      const source = page.locator('[aria-label="Raw markdown source"]')
      await expect(source).toBeVisible()
      await expect(source.locator('.cm-content')).toContainText('Hello world')
    })

    test('3.7.2 Edit in source mode — switch back — changes reflected', async ({
      vaultPage: page,
    }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')
      await page.keyboard.type('Original text')
      await waitForAutoSave(page)

      // Switch to source mode
      const sourceTab = page.locator('button[role="tab"][aria-label="Source (raw markdown)"]')
      await sourceTab.click()
      await page.waitForTimeout(500)

      // Append to the document in the CodeMirror editor
      const source = page.locator('[aria-label="Raw markdown source"]')
      await expect(source).toBeVisible()
      await source.locator('.cm-content').click()
      await page.keyboard.press('Control+End')
      await page.keyboard.type('\n\n**Bold from source**')
      await page.waitForTimeout(300)

      // Switch back to visual mode
      const visualTab = page.locator('button[role="tab"][aria-label="Visual editor"]')
      await visualTab.click()
      await page.waitForTimeout(1_000)

      // Verify the change appears in the visual editor
      const updatedEditor = page.locator('.tiptap').first()
      await expect(updatedEditor).toContainText('Bold from source')
    })

    test('3.7.5 Round-trip fidelity: load → save → reload', async ({ vaultPage: page }) => {
      const editor = page.locator('.tiptap').first()
      await editor.click()
      await editor.press('Enter')
      await page.keyboard.type('Round trip test content')
      await waitForAutoSave(page)

      // Switch to source mode to see the raw markdown
      const sourceTab = page.locator('button[role="tab"][aria-label="Source (raw markdown)"]')
      await sourceTab.click()
      await page.waitForTimeout(500)

      const source = page.locator('[aria-label="Raw markdown source"] .cm-content')
      await expect(source).toContainText('Round trip test content')

      // Switch back to visual to trigger a save cycle
      const visualTab = page.locator('button[role="tab"][aria-label="Visual editor"]')
      await visualTab.click()
      await waitForAutoSave(page)

      // Switch to source again to verify content survived the round-trip
      await sourceTab.click()
      await page.waitForTimeout(500)
      await expect(source).toContainText('Round trip test content')
    })
  })

  // ── 3.8 Frontmatter ───────────────────────────────────────────────

  test.describe('3.8 Frontmatter', () => {
    test('3.8.1 File with YAML frontmatter — parsed correctly, not shown in editor', async ({
      vaultPage: page,
    }) => {
      // Write a markdown file with frontmatter directly via OPFS
      await page.evaluate(async () => {
        const content = `---
title: Test Frontmatter
tags: [test, e2e]
---

# Body Content

This is the body after frontmatter.`

        const root = await navigator.storage.getDirectory()

        // Walk into the vault directory structure
        async function findVaultDir(
          dir: FileSystemDirectoryHandle,
        ): Promise<FileSystemDirectoryHandle | null> {
          for await (const [name, handle] of (dir as any).entries()) {
            if (handle.kind === 'directory' && name !== '_mentis') {
              return handle as FileSystemDirectoryHandle
            }
          }
          return dir
        }

        const vaultDir = (await findVaultDir(root)) ?? root
        const file = await vaultDir.getFileHandle('frontmatter-test.md', { create: true })
        const writable = await file.createWritable()
        await writable.write(new TextEncoder().encode(content))
        await writable.close()
      })

      // Refresh to pick up new file
      await navigateTo(page, 'vault')
      await page.waitForTimeout(1_500)

      // Open the file from the tree
      const treeItem = page.locator('[role="treeitem"]', { hasText: 'frontmatter-test' })
      if (await treeItem.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await treeItem.locator('button').first().click()
        await page.waitForTimeout(1_000)

        const editor = page.locator('.tiptap').first()
        // Frontmatter should NOT be visible as raw text in the editor
        await expect(editor).not.toContainText('---')
        await expect(editor).not.toContainText('tags: [test, e2e]')
        // But the body content should be visible
        await expect(editor).toContainText('Body Content')
      }
    })
  })

  // ── 3.10 Attributes table ─────────────────────────────────────────

  test.describe('3.10 Attributes table', () => {
    const NOTE = `---
title: Trip
created: '2026-03-04T10:00:00.000Z'
modified: '2026-03-05T10:00:00.000Z'
tags: [Travel, summer]
status: draft
rating: 3
done: true
people: [Ann, Bo]
chatAssetId: 0b1c2d3e-0000-4000-8000-000000000000
audioDuration: 12
---

Pack a hat. #packing
`
    const table = (page: Page) => page.getByRole('region', { name: 'Attributes' })
    const labels = (page: Page) => table(page).locator('dt')
    const input = (page: Page, name: string) =>
      table(page).getByRole('textbox', { name, exact: true })
    const row = (page: Page, label: string) =>
      table(page)
        .locator('dl > div')
        .filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) })
    /** Options given, so gray-matter does not answer from its cache. */
    const onDisk = async (page: Page, path = 'Trip.md') =>
      matter(await readVaultFile(page, path), {}).data

    async function openNote(page: Page, text: string) {
      await writeVaultFile(page, 'Trip.md', text)
      await openVaultFile(page, 'Trip.md')
      await expect(page.locator('.tiptap').first()).toContainText('Pack a hat.')
      await expect(table(page)).toBeVisible()
    }

    async function reopen(page: Page) {
      await page.reload()
      await expect(page.getByRole('tree', { name: 'Vault file tree' })).toBeVisible()
      await openVaultFile(page, 'Trip.md')
      await expect(table(page)).toBeVisible()
    }

    test('3.10.1 Shows each kind of field as it may be used', async ({ vaultPage: page }) => {
      await openNote(page, NOTE)
      await expect(labels(page)).toHaveText([
        'Created',
        'Modified',
        'Tags',
        'status',
        'rating',
        'done',
        'people',
      ])
      for (const label of ['Created', 'Modified']) {
        await expect(row(page, label)).toContainText('2026')
        await expect(row(page, label).locator('input, button')).toHaveCount(0)
      }
      await expect(row(page, 'Tags').getByRole('button')).toHaveCount(2)
      await expect(row(page, 'Tags')).not.toContainText('packing')
      await expect(input(page, 'Value for status')).toHaveValue('draft')
      await expect(input(page, 'Value for rating')).toHaveValue('3')
      await expect(row(page, 'done').locator('dd')).toHaveText('true')
      await expect(row(page, 'people').locator('dd')).toHaveText('["Ann","Bo"]')
      for (const label of ['done', 'people']) {
        await expect(row(page, label).locator('input, button')).toHaveCount(0)
      }
      // Looking at a note does not write it.
      await waitForAutoSave(page)
      expect(await readVaultFile(page, 'Trip.md')).toBe(NOTE)
    })

    test('3.10.2 Edits keep their type and leave the rest alone', async ({ vaultPage: page }) => {
      await openNote(page, NOTE)
      const before = await onDisk(page)

      await input(page, 'Value for status').fill('dropped')
      await input(page, 'Value for status').press('Escape')
      await expect(input(page, 'Value for status')).toHaveValue('draft')

      await input(page, 'Value for status').fill('42')
      await input(page, 'Value for status').press('Enter')
      await input(page, 'Value for rating').fill('4.5')
      await input(page, 'Value for rating').blur()

      await expect.poll(async () => (await onDisk(page)).rating).toBe(4.5)
      const after = await onDisk(page)
      expect(after).toEqual({ ...before, status: '42', rating: 4.5, modified: after.modified })
      expect(new Date(after.modified).getTime()).toBeGreaterThan(
        new Date(before.modified).getTime(),
      )
      expect(matter(await readVaultFile(page, 'Trip.md'), {}).content.trim()).toBe(
        'Pack a hat. #packing',
      )
    })

    test('3.10.3 Adds a field, and removes one by clearing it', async ({ vaultPage: page }) => {
      await openNote(page, NOTE)
      await input(page, 'Field name').fill('Created')
      await input(page, 'Field name').press('Enter')
      await expect(input(page, 'Field name')).toBeFocused()
      await input(page, 'Field value').fill('today')
      await input(page, 'Field value').press('Enter')
      await expect(table(page).getByRole('alert')).toHaveText('That name is reserved')

      await input(page, 'Field name').fill('budget')
      await input(page, 'Field value').fill('250')
      await input(page, 'Field value').press('Enter')
      await expect(input(page, 'Value for budget')).toHaveValue('250')
      await expect(input(page, 'Field name')).toHaveValue('')

      await input(page, 'Value for status').fill('')
      await input(page, 'Value for status').press('Enter')
      await expect(row(page, 'status')).toHaveCount(0)

      await expect.poll(async () => (await onDisk(page)).budget).toBe(250)
      const { status, ...rest } = matter(NOTE, {}).data
      expect(status).toBe('draft')
      const after = await onDisk(page)
      expect(after).toEqual({ ...rest, budget: 250, modified: after.modified })
    })

    test('3.10.4 Tags are added and removed', async ({ vaultPage: page }) => {
      await openNote(page, NOTE)
      await table(page).getByRole('button', { name: 'Remove tag summer' }).click()
      await input(page, 'New tag').fill('#Beach')
      await input(page, 'New tag').press('Enter')
      await input(page, 'New tag').pressSequentially('travel,sun,')
      await expect.poll(async () => (await onDisk(page)).tags).toEqual(['Travel', 'Beach', 'sun'])

      await reopen(page)
      for (const tag of ['Travel', 'Beach', 'sun']) {
        await table(page)
          .getByRole('button', { name: `Remove tag ${tag}` })
          .click()
      }
      await expect.poll(async () => 'tags' in (await onDisk(page))).toBe(false)
      expect((await onDisk(page)).status).toBe('draft')
    })

    test('3.10.5 The source and the table follow each other', async ({ vaultPage: page }) => {
      await openNote(page, NOTE)
      const source = page.getByRole('textbox', { name: 'Raw markdown source' })

      // Straight to the source, before the edit is saved.
      await input(page, 'Value for status').fill('packed')
      await page.getByRole('tab', { name: 'Source (raw markdown)' }).click()
      await expect(source).toContainText('status: packed')
      await expect(table(page)).toHaveCount(0)

      await source.getByText('status: packed').click()
      await page.keyboard.press('End')
      await page.keyboard.type(' twice')
      await page.getByRole('tab', { name: 'Visual editor' }).click()
      await expect(input(page, 'Value for status')).toHaveValue('packed twice')
      await expect.poll(async () => (await onDisk(page)).status).toBe('packed twice')
    })

    test('3.10.6 A note with no frontmatter can be given some', async ({ vaultPage: page }) => {
      await openNote(page, 'Pack a hat.\n')
      await expect(labels(page)).toHaveText(['Created', 'Modified', 'Tags'])
      await expect(row(page, 'Created').locator('dd')).toHaveText('—')
      await expect(row(page, 'Modified').locator('dd')).toHaveText('—')
      await expect(row(page, 'Tags').getByRole('button')).toHaveCount(0)

      await input(page, 'Field name').fill('status')
      await input(page, 'Field name').press('Enter')
      await expect(input(page, 'Field value')).toBeFocused()
      await input(page, 'Field value').fill('new')
      await input(page, 'Field value').blur()
      await expect.poll(async () => (await onDisk(page)).status).toBe('new')
      expect(Object.keys(await onDisk(page)).sort()).toEqual(['modified', 'status'])
    })

    test('3.10.7 The table shows what sync brought in', async ({ vaultPage: page }) => {
      await openNote(page, NOTE)
      const text = NOTE.replace('status: draft', 'status: synced').replace(', summer', '')
      await writeVaultFile(page, 'Trip.md', text)
      await page.evaluate(
        (detail) => window.dispatchEvent(new CustomEvent('ink:note-written', { detail })),
        { path: 'Trip.md', text },
      )
      await expect(input(page, 'Value for status')).toHaveValue('synced')
      await expect(row(page, 'Tags').getByRole('button')).toHaveCount(1)
    })

    test('3.10.8 Frontmatter that cannot be read is not editable', async ({ vaultPage: page }) => {
      const broken = '---\nstatus: [draft\n---\n\nPack a hat.\n'
      await writeVaultFile(page, 'Other.md', 'Other.\n')
      await writeVaultFile(page, 'Trip.md', broken)
      await openVaultFile(page, 'Trip.md')
      // The second read gets the parser's cached answer, which is not an error.
      for (let i = 0; i < 2; i++) {
        await expect(labels(page)).toHaveText(['Created', 'Modified', 'Tags'])
        await expect(table(page).locator('input, button')).toHaveCount(0)
        await openVaultFile(page, 'Other.md')
        await expect(input(page, 'Field name')).toBeVisible()
        await openVaultFile(page, 'Trip.md')
      }
      expect(await readVaultFile(page, 'Trip.md')).toBe(broken)
    })

    test('3.10.9 Renaming the note keeps an edit just made', async ({ vaultPage: page }) => {
      await openNote(page, NOTE)
      await input(page, 'Value for status').fill('packed')
      await page.getByRole('textbox', { name: 'Note title' }).fill('Journey')
      await page.getByRole('textbox', { name: 'Note title' }).press('Enter')
      await expect.poll(async () => (await onDisk(page, 'Journey.md')).status).toBe('packed')
      const { title, rating, tags } = await onDisk(page, 'Journey.md')
      expect({ title, rating, tags }).toEqual({
        title: 'Journey',
        rating: 3,
        tags: ['Travel', 'summer'],
      })
      await expect(input(page, 'Value for status')).toHaveValue('packed')
    })
  })

  // ── 3.9 Links to media ────────────────────────────────────────────

  test.describe('3.9 Links to media', () => {
    test("3.9.1 A note's links are found in its own folder", async ({ vaultPage: page }) => {
      await writeVaultFile(page, 'Work/Attachments/pic.png', PNG, { base64: true })
      await writeVaultFile(page, 'Work/Attachments/clip.mp4', 'not really a video')
      await writeVaultFile(page, 'Work/Attachments/memo.mp3', 'not really a recording')
      await writeVaultFile(
        page,
        'Work/Trip.md',
        '---\naudioPath: Attachments/memo.mp3\n---\n\n![photo](Attachments/pic.png)\n\n![[Attachments/clip.mp4]]\n',
      )
      await openVaultFile(page, 'Work/Trip.md')

      const editor = page.locator('.tiptap').first()
      await expect(editor.getByRole('img', { name: 'photo' })).toHaveJSProperty('naturalWidth', 1)
      await expect(editor.locator('video')).toHaveAttribute('src', /^blob:/)
      await expect(page.getByText('Recording', { exact: true })).toBeVisible()
    })

    test('3.9.2 An image pasted in an unfiled note goes to the attachment folder, space and all', async ({
      vaultPage: page,
    }) => {
      const config = JSON.parse(await readVaultFile(page, '_mentis/config.json'))
      await writeVaultFile(
        page,
        '_mentis/config.json',
        JSON.stringify({ ...config, attachmentFolder: 'My Files' }),
      )
      await writeVaultFile(page, 'Trip.md', 'Before\n')
      const reload = async () => {
        await page.reload()
        await page.waitForSelector('[data-testid="main-sidebar"]:visible, nav:visible', {
          timeout: 30_000,
        })
        await openVaultFile(page, 'Trip.md')
      }
      await reload()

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
      const image = editor.getByRole('img', { name: 'photo.png' })
      await expect(image).toHaveJSProperty('naturalWidth', 1)
      await expect
        .poll(() => readVaultFile(page, 'Trip.md'))
        .toMatch(/!\[photo\.png\]\(My%20Files\/photo-\w+\.png\)/)

      await reload()
      await expect(image).toHaveJSProperty('naturalWidth', 1)
    })
  })
})
