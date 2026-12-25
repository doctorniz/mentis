import { createHash } from 'node:crypto'
import type { Page } from '@playwright/test'
import { test, expect, readVaultFile, writeVaultFile } from './fixtures'

/** A drawing reaches Dropbox (played by the test) once its saves pause. */

const ROOT = '/Apps/Mentis/Test'
/** Without a GPU, saving a drawing and reading it back can take over 20 s. */
const SENT = 60_000
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest()

/** Dropbox in memory, by path in the vault, with the order files arrived in. */
async function playDropbox(page: Page) {
  const files = new Map<string, { data: Buffer; rev: string }>()
  const uploads: string[] = []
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
    if (url.endsWith('/files/list_folder')) {
      return json({ entries: [...files.keys()].map(entry), cursor: 'c', has_more: false })
    }
    if (url.endsWith('/files/list_folder/continue')) {
      return json({ entries: [], cursor: 'c', has_more: false })
    }
    if (url.endsWith('/files/create_folder_v2')) return json({})
    return json({ error_summary: 'path/not_found/' }, 409)
  })
  return { files, uploads }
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

/** The ids of the layers the drawing on Dropbox is shown from, as paths. */
function layersShown(files: Map<string, { data: Buffer }>) {
  const canvas = [...files].find(([path]) => isDrawing(path))
  if (!canvas) return null
  const { assetId, layers } = JSON.parse(canvas[1].data.toString())
  return (layers as { id: string }[]).map(({ id }) => `_mentis/_drawings/${assetId}/${id}.png`)
}

test.describe('44 — Drawings go to Dropbox when saved', () => {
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

    await expect.poll(() => uploads.some(isDrawing), { timeout: SENT }).toBe(true)
    const shown = layersShown(files)!
    expect(shown.length).toBeGreaterThan(0)
    for (const layer of shown) expect(uploads.indexOf(layer)).toBeGreaterThanOrEqual(0)
    expect(uploads.findIndex(isLayer)).toBeLessThan(uploads.findIndex(isDrawing))

    const before = uploads.length
    await stroke(page, 200)
    await expect.poll(() => uploads.slice(before).some(isLayer), { timeout: SENT }).toBe(true)
    expect(uploads.slice(before).filter(isLayer)).toHaveLength(1)
  })

  test('44.2 A drawing closed straight after drawing is sent too', async ({ vaultPage: page }) => {
    const { uploads } = await playDropbox(page)
    await connect(page)
    await expect.poll(() => uploads.includes('_mentis/config.json')).toBe(true)
    await newDrawing(page)
    await stroke(page, 100)
    await page.keyboard.press('Control+5')
    await expect(surface(page)).toBeHidden()

    await expect.poll(() => uploads.some(isDrawing), { timeout: SENT }).toBe(true)
    expect(uploads.some(isLayer)).toBe(true)
  })
})
