import type { Page } from '@playwright/test'
import { test, expect, navigateTo } from './fixtures'

/** A tablet has the phone's bar in the corner, with a pen for a new canvas. */

const bar = (page: Page) => page.getByTestId('tablet-bar')
const button = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true })

test.describe('42 — Tablet bar', () => {
  test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true })

  test('42.1 The pen opens a new canvas, where the bar steps aside', async ({
    vaultPage: page,
  }) => {
    await expect(bar(page).getByRole('button')).toHaveCount(5)
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toHaveCount(0)
    await button(page, 'New canvas').tap()
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 15_000 })
    await expect(bar(page)).toHaveCount(0)
  })

  test('42.2 Mentis starts on what the page is about, and saves', async ({ vaultPage: page }) => {
    await navigateTo(page, 'tasks')
    await button(page, 'Mentis').tap()
    const sheet = page.getByRole('dialog', { name: 'Mentis' })
    await sheet.getByRole('textbox', { name: 'Capture' }).fill('Water the plants')
    await page.keyboard.press('Enter')
    await expect(sheet).toBeHidden()
    await expect(page.getByRole('main').getByText('Water the plants').first()).toBeVisible()
  })

  test('42.3 New note opens one; Thoughts keeps its own bar', async ({ vaultPage: page }) => {
    await button(page, 'New note').tap()
    await expect(page.locator('input[aria-label="Note title"]')).toHaveValue('Untitled')
    await expect(bar(page)).toBeVisible()
    await navigateTo(page, 'board')
    await expect(bar(page)).toHaveCount(0)
  })

  test('42.5 Steps aside for the on-screen keyboard', async ({ vaultPage: page }) => {
    await expect(bar(page)).toBeVisible()
    const keyboard = (height: number) =>
      page.evaluate((h) => {
        const vv = window.visualViewport!
        Object.defineProperty(vv, 'height', { value: window.innerHeight - h, configurable: true })
        vv.dispatchEvent(new Event('resize'))
      }, height)
    await keyboard(350)
    await expect(bar(page)).toHaveCount(0)
    await keyboard(0)
    await expect(bar(page)).toBeVisible()
  })
})

test.describe('42 — Tablet held upright', () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true })

  test('42.6 Leaves the buttons for selected files clear', async ({ vaultPage: page }) => {
    await navigateTo(page, 'files')
    await page.locator('[data-fb-item]').first().tap()
    const clear = page.getByRole('button', { name: 'Clear selection' })
    await expect(clear).toBeVisible()
    await expect(bar(page)).toBeVisible()
    const selection = (await clear.locator('..').boundingBox())!
    expect(selection.y + selection.height).toBeLessThan((await bar(page).boundingBox())!.y)
    await clear.tap()
    await expect(clear).toHaveCount(0)
  })
})

test.describe('42 — Phone on its side', () => {
  const PHONE = { width: 851, height: 393 }
  const UNFOLDED = { width: 884, height: 820 }
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true })

  test('42.7 Has the +; unfolded to a tablet’s size it has the bar', async ({
    vaultPage: page,
  }) => {
    const plus = page.getByRole('button', { name: 'Capture', exact: true })
    await expect(plus).toBeVisible()
    await expect(bar(page)).toHaveCount(0)
    await page.setViewportSize(UNFOLDED)
    await expect(bar(page)).toBeVisible()
    await expect(plus).toHaveCount(0)

    // Folded again half way through a sentence: the sheet and its text stay.
    await button(page, 'Mentis').tap()
    const field = page
      .getByRole('dialog', { name: 'Mentis' })
      .getByRole('textbox', { name: 'Capture' })
    await field.fill('Water the')
    await page.setViewportSize(PHONE)
    await expect.poll(() => page.evaluate(() => window.screen.height)).toBe(PHONE.height)
    await expect(field).toHaveValue('Water the')
    await page.keyboard.press('Escape')
    await expect(plus).toBeVisible()
    await expect(bar(page)).toHaveCount(0)
  })
})

test.describe('42 — Small tablet held upright', () => {
  test.use({ viewport: { width: 744, height: 1133 }, hasTouch: true, isMobile: true })

  test('42.4 The phone layout’s bar has the pen too', async ({ vaultPage: page }) => {
    const phoneBar = page.getByTestId('phone-bar')
    await expect(page.getByTestId('phone-home')).toBeVisible()
    await phoneBar.getByRole('button', { name: 'New canvas' }).tap()
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 15_000 })
  })
})
