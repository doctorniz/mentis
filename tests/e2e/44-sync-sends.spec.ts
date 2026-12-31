import { createHash } from 'node:crypto'
import type { Page } from '@playwright/test'
import { test, expect, openVaultFile, readVaultFile, writeVaultFile } from './fixtures'

/** What is changed in the app reaches Dropbox (played by the test) soon after. */

const ROOT = '/Apps/Mentis/Test'
/** Without a GPU, saving a drawing and reading it back can take over 20 s. */
const SENT = 60_000
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest()

/** Dropbox in memory, by path in the vault, with the order files arrived in. */
async function playDropbox(page: Page) {
  const files = new Map<string, { data: Buffer; rev: string }>()
  const uploads: string[] = []
  /** Downloads wait for this. */
  const hold = { downloads: Promise.resolve() }
  const entry = (path: string) => ({
    '.tag': 'file',
    path_display: `${ROOT}/${path}`,
    // Dropbox hashes each 4 MB block; the files here are smaller.
    content_hash: sha256(sha256(files.get(path)!.data)).toString('hex'),
    rev: files.get(path)!.rev,
    server_modified: new Date().toISOString(),
    size: files.get(path)!.data.length,
  })
  const inVault = (path: string) => path.slice(ROOT.length + 1)

  await page.context().route(/https:\/\/(api|content)\.dropboxapi\.com\//, async (route) => {
    const request = route.request()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    const json = (body: unknown, status = 200) => route.fulfill({ status, headers, json: body })
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers })
    const url = request.url()
    if (url.endsWith('/files/upload')) {
      const arg = JSON.parse(request.headers()['dropbox-api-arg'])
      const path = inVault(arg.path)
      const now = files.get(path)
      if (now && now.rev !== arg.mode.update) {
        return json({ error_summary: 'path/conflict/file/' }, 409)
      }
      uploads.push(path)
      files.set(path, { data: request.postDataBuffer()!, rev: `rev${uploads.length}` })
      return json(entry(path))
    }
    // Every file each time: those the app knows already have the same hash.
    if (/\/files\/list_folder(\/continue)?$/.test(url)) {
      return json({ entries: [...files.keys()].map(entry), cursor: 'c', has_more: false })
    }
    if (url.endsWith('/files/download')) {
      const path = inVault(JSON.parse(request.headers()['dropbox-api-arg']).path)
      await hold.downloads
      return route.fulfill({ status: 200, headers, body: files.get(path)!.data })
    }
    if (url.endsWith('/files/create_folder_v2')) return json({})
    if (url.endsWith('/files/move_v2')) {
      const { from_path, to_path } = request.postDataJSON()
      files.set(inVault(to_path), files.get(inVault(from_path))!)
      files.delete(inVault(from_path))
      return json({})
    }
    return json({ error_summary: 'path/not_found/' }, 409)
  })
  return { files, uploads, hold }
}

/** Sign the open vault in to Dropbox, and open it again. */
async function connect(page: Page) {
  const config = JSON.parse((await readVaultFile(page, '_mentis/config.json'))!)
  config.sync = { provider: 'dropbox', remotePath: ROOT, pollIntervalMs: 600_000 }
  await writeVaultFile(page, '_mentis/config.json', JSON.stringify(config))
  await page.evaluate(async () => {
    const vaultId = localStorage.getItem('mentis:active-vault-path')
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('mentis-sync-tokens', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('tokens')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    const tx = db.transaction('tokens', 'readwrite')
    const token = { accessToken: 'test', refreshToken: null, expiresAt: Date.now() + 3_600_000 }
    tx.objectStore('tokens').put(token, `dropbox:${vaultId}`)
    await new Promise((resolve) => (tx.oncomplete = resolve))
    db.close()
  })
  await page.reload()
}

async function newDrawing(page: Page) {
  await page.keyboard.press('Control+n')
  await page
    .getByRole('button', { name: 'Canvas' })
    .or(page.getByRole('menuitem', { name: 'Canvas' }))
    .first()
    .click()
  await expect(surface(page)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Loading canvas…')).toBeHidden({ timeout: 15_000 })
}

const surface = (page: Page) => page.locator('[class*="overflow-hidden"] canvas')

async function stroke(page: Page, y: number) {
  const box = (await surface(page).boundingBox())!
  await page.mouse.move(box.x + 100, box.y + y)
  await page.mouse.down()
  await page.mouse.move(box.x + 260, box.y + y + 40, { steps: 8 })
  await page.mouse.up()
}

const isLayer = (path: string) => path.startsWith('_mentis/_drawings/')
const isDrawing = (path: string) => path.endsWith('.canvas')

/**
 * The drawing on Dropbox and every layer it shows are there. A new drawing can go up before
 * its first stroke is saved: with no `assetId` yet, or a layer still blank, which has no file.
 */
function isWhole(files: Map<string, { data: Buffer }>) {
  const canvas = [...files].find(([path]) => isDrawing(path))
  if (!canvas) return false
  const { assetId, layers } = JSON.parse(canvas[1].data.toString())
  return (
    layers.length > 0 &&
    (layers as { id: string }[]).every(({ id }) =>
      files.has(`_mentis/_drawings/${assetId}/${id}.png`),
    )
  )
}

test.describe('44 — Changes go to Dropbox soon after they are made', () => {
  test.slow()

  test('44.1 A drawing is sent once its saves pause, then only what changed', async ({
    vaultPage: page,
  }) => {
    const { files, uploads } = await playDropbox(page)
    await connect(page)
    // The first full sync.
    await expect.poll(() => uploads.includes('_mentis/config.json')).toBe(true)
    await newDrawing(page)
    await stroke(page, 100)

    await expect.poll(() => isWhole(files), { timeout: SENT }).toBe(true)

    const before = uploads.length
    await stroke(page, 200)
    await expect.poll(() => uploads.slice(before).some(isLayer), { timeout: SENT }).toBe(true)
    expect(uploads.slice(before).filter(isLayer)).toHaveLength(1)
  })

  test('44.2 A drawing closed straight after drawing is sent too', async ({ vaultPage: page }) => {
    const { files, uploads } = await playDropbox(page)
    await connect(page)
    await expect.poll(() => uploads.includes('_mentis/config.json')).toBe(true)
    await newDrawing(page)
    await stroke(page, 100)
    await page.keyboard.press('Control+5')
    await expect(surface(page)).toBeHidden()

    await expect.poll(() => isWhole(files), { timeout: SENT }).toBe(true)
  })

  test('44.3 A board edited, renamed and deleted is the same on Dropbox', async ({
    vaultPage: page,
  }) => {
    await writeVaultFile(page, 'Plan.kan.md', '\n## To Do\n- [ ] First task\n')
    const { files, uploads } = await playDropbox(page)
    await connect(page)
    await expect.poll(() => files.has('Plan.kan.md')).toBe(true)
    // Settled: nothing goes up by itself after the first full sync.
    await page.waitForTimeout(6_000)
    const before = uploads.length

    await openVaultFile(page, 'Plan.kan.md')
    await page.getByRole('checkbox', { name: 'Check card' }).click()
    await expect
      .poll(() => files.get('Plan.kan.md')?.data.toString(), { timeout: 15_000 })
      .toContain('- [x] First task')
    expect(uploads.slice(before)).toEqual(['Plan.kan.md'])

    const title = page.locator('input[aria-label="File title"]')
    await title.fill('Trip')
    await title.press('Enter')
    await expect.poll(() => files.has('Trip.kan.md'), { timeout: 15_000 }).toBe(true)
    await expect.poll(() => files.has('Plan.kan.md'), { timeout: 15_000 }).toBe(false)

    const row = page
      .getByRole('tree', { name: 'Vault file tree' })
      .getByRole('treeitem')
      .filter({ hasText: 'Trip' })
    await row.hover()
    await row.getByRole('button', { name: /^Delete / }).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(() => files.has('Trip.kan.md'), { timeout: 15_000 }).toBe(false)
    const trashed = [...files.keys()].filter((path) => path.startsWith('_mentis/trash/'))
    expect(trashed.some((path) => path.endsWith('Trip.kan.md'))).toBe(true)
  })

  test('44.4 Settings changed on another device are used, and a star here keeps them', async ({
    vaultPage: page,
  }) => {
    const CONFIG = '_mentis/config.json'
    await writeVaultFile(page, 'Plan.md', 'Plan')
    await writeVaultFile(page, 'Trip.md', 'Trip')
    const { files, uploads } = await playDropbox(page)
    await connect(page)
    await expect.poll(() => files.has('Trip.md') && files.has(CONFIG)).toBe(true)
    const sync = page.getByRole('button', { name: 'Sync now with Dropbox' })
    await expect(sync).toBeEnabled()
    const read = () => JSON.parse(files.get(CONFIG)!.data.toString())

    // Another device.
    const theirs = { ...read(), listsFolder: 'Their lists', starred: ['Plan.md'] }
    files.set(CONFIG, { data: Buffer.from(JSON.stringify(theirs)), rev: 'theirs' })
    const before = uploads.length
    await sync.click()
    const tree = page.getByRole('tree', { name: 'Vault file tree' })
    // In the tree and, once the star has arrived, above it.
    await expect(page.getByRole('button', { name: 'Plan', exact: true })).toHaveCount(2)
    expect(uploads).toHaveLength(before)

    const row = tree.getByRole('treeitem').filter({ hasText: 'Trip' })
    await row.hover()
    await row.getByRole('button', { name: 'Star note' }).click()
    await expect.poll(() => read().starred, { timeout: 15_000 }).toEqual(['Plan.md', 'Trip.md'])
    expect(read().listsFolder).toBe('Their lists')
  })

  test('44.5 Another device’s settings show in open Settings, and a change there keeps them', async ({
    vaultPage: page,
  }) => {
    const CONFIG = '_mentis/config.json'
    const { files, hold } = await playDropbox(page)
    await connect(page)
    await expect.poll(() => files.has(CONFIG)).toBe(true)
    const sync = page.getByRole('button', { name: 'Sync now with Dropbox' })
    await expect(sync).toBeEnabled()
    const read = () => JSON.parse(files.get(CONFIG)!.data.toString())

    const theirs = { ...read(), listsFolder: 'Their lists', dailyNotesEnabled: false }
    files.set(CONFIG, { data: Buffer.from(JSON.stringify(theirs)), rev: 'theirs' })
    let release = () => {}
    hold.downloads = new Promise((resolve) => (release = resolve))
    const asked = page.waitForRequest(/files\/download$/)
    await sync.click()
    await asked
    await page.getByRole('button', { name: 'Open settings' }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('tab', { name: 'Behaviour' }).click()
    const toggle = (label: string) =>
      dialog
        .locator('div', { hasText: label })
        .filter({ has: page.getByRole('switch') })
        .last()
        .getByRole('switch')
    const theirToggle = toggle("Show today's date in sidebar")
    const myToggle = toggle('Timestamp entries added from capture')
    await expect(theirToggle).toBeChecked()

    release()
    await expect(theirToggle).not.toBeChecked()
    await myToggle.click()
    await expect(myToggle).not.toBeChecked()
    await expect.poll(() => read().journalTimestamps, { timeout: 15_000 }).toBe(false)
    expect(read()).toMatchObject({ listsFolder: 'Their lists', dailyNotesEnabled: false })
  })
})
