// @vitest-environment happy-dom
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** What the shell rejects each command with; Tauri passes Rust's Err(String) as a bare string. */
const failures: Record<string, unknown> = {}
const RECENT = { path: '~/Documents/Work', name: 'Work', available: true }

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd in failures) throw failures[cmd]
    if (cmd === 'vault_recent') return [RECENT]
    return null
  }),
}))

const { VaultLanding } = await import('@/components/landing/vault-landing')

const EXISTS =
  'A folder named "My Vault" already exists there. Open it instead, or choose another name.'

const onVaultReady = vi.fn()
const click = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole('button', { name }))
const alertText = async () => (await screen.findByRole('alert')).textContent

describe('landing screen errors in the app', () => {
  beforeEach(() => {
    for (const cmd of Object.keys(failures)) delete failures[cmd]
    onVaultReady.mockClear()
    localStorage.clear()
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
  })
  afterEach(() => {
    cleanup()
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
  })

  const show = () => render(createElement(VaultLanding, { onVaultReady }))

  it('says a folder with the new vault’s name already exists, and what to do', async () => {
    failures.vault_create = EXISTS
    show()
    await click('Create')
    expect(await alertText()).toBe(EXISTS)
    expect(onVaultReady).not.toHaveBeenCalled()
  })

  it('shows the message of an Error', async () => {
    failures.vault_create = new Error('The disk is full.')
    show()
    await click('Create')
    expect(await alertText()).toBe('The disk is full.')
  })

  it('falls back when the failure gives no reason', async () => {
    failures.vault_create = undefined
    show()
    await click('Create')
    expect(await alertText()).toBe('Failed to create vault')
  })

  it('shows the reason when opening a folder, opening a recent vault or forgetting one fails', async () => {
    failures.vault_pick_folder = 'Mentis was not given access to that folder.'
    failures.vault_open_recent = 'The folder ~/Documents/Work is no longer available.'
    failures.vault_forget = 'That folder is in use.'
    show()
    await click('Open a folder')
    expect(await alertText()).toBe(failures.vault_pick_folder)
    await click(/^Work/)
    await vi.waitFor(async () => expect(await alertText()).toBe(failures.vault_open_recent))
    await click('Remove Work from recent vaults')
    await vi.waitFor(async () => expect(await alertText()).toBe(failures.vault_forget))
  })

  it('shows the reason when the recent list cannot be read at launch', async () => {
    failures.vault_recent = 'The recent list could not be read.'
    show()
    expect(await alertText()).toBe('The recent list could not be read.')
  })
})
