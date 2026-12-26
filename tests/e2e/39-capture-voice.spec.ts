import { test, expect, navigateTo, readVaultFile } from './fixtures'

type Page = import('@playwright/test').Page

/**
 * The capture bar's mic records in place of the bar, then saves a voice
 * thought and opens Thoughts with it highlighted. Chrome's fake microphone
 * stands in for a real one.
 */
test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: [
      '--enable-features=SharedArrayBuffer',
      '--enable-experimental-web-platform-features',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  },
})

const mic = (page: Page) => page.getByRole('button', { name: 'Record a voice thought' })
const done = (page: Page) => page.getByRole('button', { name: 'Stop and save' })
const highlighted = (page: Page) => page.locator('[data-highlighted]')

test.describe('39 — Voice from the capture bar', () => {
  test('39.1 The mic records in place of the bar and highlights the new voice note', async ({
    vaultPage: page,
  }) => {
    await navigateTo(page, 'board')
    const bar = page.getByRole('textbox', { name: 'Capture' })
    await mic(page).click()

    // The recorder stands where the bar was.
    await expect(done(page)).toBeVisible()
    await expect(bar).toBeHidden()
    await page.waitForTimeout(1200)
    await done(page).click()

    await expect(highlighted(page)).toBeVisible({ timeout: 10_000 })
    await expect(highlighted(page).getByText('Voice Note', { exact: true })).toBeVisible()
    await expect(bar).toBeVisible()
    // The mark is brief.
    await expect(highlighted(page)).toHaveCount(0, { timeout: 5_000 })
  })

  test('39.2 Cancel brings the bar back and saves nothing', async ({ vaultPage: page }) => {
    await navigateTo(page, 'board')
    await mic(page).click()
    await page.getByRole('button', { name: 'Cancel recording' }).click()
    await expect(page.getByRole('textbox', { name: 'Capture' })).toBeVisible()
    await expect(page.getByText('Voice Note', { exact: true })).toHaveCount(0)
  })

  test('39.3 From the phone’s bottom bar: it records at once, and Open shows it in Thoughts', async ({
    vaultPage: page,
  }) => {
    await page.setViewportSize({ width: 393, height: 851 })
    await page.getByTestId('phone-header').getByRole('button', { name: 'Back' }).click()
    await page.getByTestId('phone-bar').getByRole('button', { name: 'Voice note' }).click()
    const sheet = page.getByRole('dialog', { name: 'Voice note' })
    await expect(sheet.getByRole('button', { name: 'Stop and save' })).toBeVisible()
    await page.waitForTimeout(1200)
    await done(page).click()

    await expect(sheet).toBeHidden()
    await page.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(highlighted(page)).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('phone-header')).toContainText('Thoughts')
  })

  test('39.4 In a notebook the voice note is a note there, with its recording', async ({
    vaultPage: page,
  }) => {
    await page.setViewportSize({ width: 393, height: 851 })
    await page.getByTestId('phone-header').getByRole('button', { name: 'Back' }).click()
    await page.getByRole('list', { name: 'Notebooks' }).getByText('Tutorials').click()
    await page.getByTestId('phone-bar').getByRole('button', { name: 'Voice note' }).click()
    await page.waitForTimeout(1200)
    await done(page).click()

    const note = page.getByRole('list', { name: 'Notes' }).getByText(/^Voice note \d{4}/)
    await expect(note).toBeVisible({ timeout: 10_000 })
    await page.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(page.getByTestId('phone-header')).toContainText('Tutorials')
    await expect(page.getByText('Recording', { exact: true })).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()

    // Deleted, it leaves no recording behind.
    const header = page.getByTestId('phone-header')
    await header.getByRole('button', { name: 'Back' }).click()
    const options = page.getByRole('button', { name: /^Options for Voice note/ })
    const title = (await options.getAttribute('aria-label'))!.replace('Options for ', '')
    const audioPath = /audioPath: "?([^"\n]+)/.exec(
      await readVaultFile(page, `Tutorials/${title}.md`),
    )![1]!
    expect(audioPath).toMatch(/^Attachments\/recording-/)
    const recording = `Tutorials/${audioPath}`
    expect(await readVaultFile(page, recording)).not.toBe('')
    await options.click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Delete' }).click()
    await expect(dialog.getByLabel('Also delete its attachment')).toBeChecked()
    await dialog.getByRole('button', { name: 'Delete' }).click()
    await expect(options).toHaveCount(0)
    await expect.poll(() => readVaultFile(page, recording)).toBe('')
  })
})
