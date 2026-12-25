import type { FileSystemAdapter } from '@/lib/fs'
import { createScopedAdapter } from '@/lib/fs'
import {
  type VaultConfig,
  DEFAULT_VAULT_CONFIG,
  MENTIS_DIR,
  SIGNATURES_DIR,
  TEMPLATES_DIR,
  SNAPSHOTS_DIR,
  CONFIG_FILE,
} from '@/types/vault'
import { migrateChatSettings } from '@/lib/chat/migrate-settings'
import { uniqueVaultSlug, vaultFolderPath, vaultsRootPath } from '@/lib/vault/paths'

export async function createVault(fs: FileSystemAdapter, name: string): Promise<VaultConfig> {
  const config: VaultConfig = { ...DEFAULT_VAULT_CONFIG, name }

  await fs.mkdir(MENTIS_DIR)
  await fs.mkdir(SIGNATURES_DIR)
  await fs.mkdir(TEMPLATES_DIR)
  await fs.mkdir(SNAPSHOTS_DIR)

  await fs.writeTextFile(CONFIG_FILE, JSON.stringify(config, null, 2))

  // Only an empty folder gets the Tutorials: they do not belong among someone's own files.
  const isEmpty = await fs.readdir('').then(
    (entries) => entries.every((e) => /^[_.]/.test(e.name)),
    () => false,
  )
  if (isEmpty) {
    const { TUTORIALS } = await import('@/lib/vault/tutorials')
    await fs.mkdir(TUTORIALS_DIR)
    for (const [path, text] of TUTORIALS) await fs.writeTextFile(path, text)
    firstNotePending = true
  }

  return config
}

/** The notebook a new, empty vault starts with, and the note in it that it opens on. */
export const TUTORIALS_DIR = 'Tutorials'
export const FIRST_NOTE = `${TUTORIALS_DIR}/01 Start here.md`

let firstNotePending = false

/** True once after a vault was created with the Tutorials, so the shell opens the first. */
export function takeFirstNotePending(): boolean {
  const pending = firstNotePending
  firstNotePending = false
  return pending
}

/** Read the text of `config.json`, with what it leaves out filled in. Throws when it is damaged. */
export function parseVaultConfig(raw: string): VaultConfig {
  const parsed = JSON.parse(raw) as Partial<VaultConfig> | null
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('config.json holds no settings')
  }
  const merged = { ...DEFAULT_VAULT_CONFIG, ...parsed }

  // Drop removed Nextcloud provider from legacy JSON
  if (merged.sync) {
    const legacyProvider = (parsed as { sync?: { provider?: string | null } }).sync?.provider
    if (legacyProvider === 'nextcloud') {
      merged.sync = { ...merged.sync, provider: null }
    }
  }

  if (merged.chat) merged.chat = migrateChatSettings(merged.chat)

  return merged
}

export async function loadVaultConfig(fs: FileSystemAdapter): Promise<VaultConfig> {
  try {
    return parseVaultConfig(await fs.readTextFile(CONFIG_FILE))
  } catch {
    return DEFAULT_VAULT_CONFIG
  }
}

export async function saveVaultConfig(fs: FileSystemAdapter, config: VaultConfig): Promise<void> {
  await fs.writeTextFile(CONFIG_FILE, JSON.stringify(config, null, 2))
}

export async function isVault(fs: FileSystemAdapter): Promise<boolean> {
  return fs.exists(MENTIS_DIR)
}

/**
 * Create a new vault folder under OPFS `vaults/<slug>/` and initialize structure.
 */
export async function bootstrapNewVault(
  rootFs: FileSystemAdapter,
  displayName: string,
): Promise<{ vaultPath: string; config: VaultConfig }> {
  await rootFs.mkdir(vaultsRootPath())
  const slug = uniqueVaultSlug(displayName)
  const folder = vaultFolderPath(slug)
  await rootFs.mkdir(folder)
  const scoped = createScopedAdapter(rootFs, folder)
  const config = await createVault(scoped, displayName)
  return { vaultPath: folder, config }
}
