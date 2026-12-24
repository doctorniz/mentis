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
