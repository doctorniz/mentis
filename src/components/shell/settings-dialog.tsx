import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Palette,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
  type LucideIcon,
} from 'lucide-react'
import * as Dialog from '@radix-ui/react-dialog'
import * as Tabs from '@radix-ui/react-tabs'
import { useVaultSession } from '@/contexts/vault-fs-context'
import { useVaultStore } from '@/stores/vault'
import { DEFAULT_VAULT_CONFIG, type VaultConfig } from '@/types/vault'
import { changeConfig, changedSettings, sameConfig } from '@/lib/vault/change-config'
import type {
  ConfigPatch,
  SettingsPanelProps,
  SettingsTab,
  SettingsTabId,
} from '@/core/registries/settings'
import { settings } from '@/core/registries/settings-registry'
import { SettingsSectionView } from '@/components/settings/fields'
import { resetFolderList } from '@/components/settings/folder-list'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/browser/breakpoints'
import { useMediaQuery } from '@/lib/browser/use-media-query'
import { cn } from '@/utils/cn'

const ICONS: Record<SettingsTabId, LucideIcon> = {
  appearance: Palette,
  behaviour: SlidersHorizontal,
  models: Sparkles,
  sync: RefreshCw,
}

/** Where a wide screen opens; a phone opens on the list of tabs. */
const FIRST_TAB: SettingsTabId = 'behaviour'

/** A tab's sections, under their group headings. */
function TabSections({ tab, props }: { tab: SettingsTab; props: SettingsPanelProps }) {
  return [...new Set(tab.sections.map((s) => s.group))].map((group) => (
    <section key={group ?? ''} aria-label={group} className="space-y-6">
      {group && (
        <h2 className="border-border text-fg border-b pb-2 text-base font-semibold">{group}</h2>
      )}
      {tab.sections
        .filter((s) => s.group === group)
        .map((section) => (
          <SettingsSectionView key={section.id} section={section} props={props} />
        ))}
    </section>
  ))
}

/**
 * The settings dialog: a list of tabs beside the open one, or on a phone the
 * whole screen, with the list first and a page for each tab. Tabs and sections
 * come from the settings registry; this file only keeps the draft and saves it.
 * Loaded lazily, when first opened.
 */
export function SettingsDialog({
  open,
  onOpenChange,
  initialTab,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  /** Tab to open on. Without one: Behaviour, or on a phone the list. */
  initialTab?: SettingsTabId
}) {
  const { vaultFs, vaultPath } = useVaultSession()
  const config = useVaultStore((s) => s.config)
  const tabs = settings.tabs()
  const isPhone = useMediaQuery(MOBILE_NAV_MEDIA_QUERY)

  const [draft, setDraft] = useState<VaultConfig>(config ?? DEFAULT_VAULT_CONFIG)
  const [activeTab, setActiveTab] = useState<SettingsTabId | undefined>(initialTab)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** The settings as last opened, saved or brought by sync: what differs in the draft is an edit. */
  const base = useRef(draft)
  /** The draft as it is now: a panel may save after a wait, such as moving a folder. */
  const latest = useRef(draft)
  const change = useCallback((next: VaultConfig) => {
    latest.current = next
    setDraft(next)
  }, [])

  // Reset the draft when the dialog OPENS. Later the config changes with each save, and
  // when sync brings another device's settings: those come in beside the edits made here,
  // which a reset would clobber.
  const wasOpenRef = useRef(false)
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current
    wasOpenRef.current = open
    if (!open || !config) return
    const next = { ...DEFAULT_VAULT_CONFIG, ...config }
    const edits = justOpened ? {} : changedSettings(base.current, latest.current)
    base.current = next
    change({ ...next, ...edits })
    if (justOpened) {
      resetFolderList()
      setSaved(false)
    }
  }, [open, config, change])

  useEffect(() => {
    if (open) setActiveTab(initialTab)
  }, [open, initialTab])

  const cancelPendingSave = () => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = null
  }

  /** The one way the dialog writes config.json. */
  const persist = useCallback(async () => {
    const edits = changedSettings(base.current, latest.current)
    base.current = latest.current
    setSaving(true)
    try {
      await changeConfig(vaultFs, edits)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } finally {
      setSaving(false)
    }
  }, [vaultFs])

  // Save 600 ms after the last edit.
  useEffect(() => {
    if (sameConfig(base.current, draft)) return
    setSaved(false)
    cancelPendingSave()
    saveTimerRef.current = setTimeout(() => void persist(), 600)
    return cancelPendingSave
  }, [draft, persist])

  const update = useCallback(
    (patch: ConfigPatch) => change({ ...latest.current, ...patch }),
    [change],
  )

  const saveNow = useCallback(
    async (patch: ConfigPatch) => {
      cancelPendingSave()
      change({ ...latest.current, ...patch })
      await persist()
    },
    [change, persist],
  )

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault()
      void saveNow({}).catch(() => {})
    }
  }

  const panelProps = { config: draft, update, saveNow, vaultId: vaultPath }

  const page = tabs.find((t) => t.id === activeTab)

  const status = (
    <span className="text-fg-muted flex items-center gap-1.5 text-xs">
      {saving && <Loader2 className="size-3 animate-spin" />}
      {saved && <Check className="size-3 text-green-500" />}
      {saving ? 'Saving…' : saved ? 'Saved' : ''}
    </span>
  )

  const closeButton = (
    <Dialog.Close asChild>
      <button
        type="button"
        className="text-fg-muted hover:text-fg rounded p-0.5 transition-colors pointer-coarse:p-3"
        aria-label="Close settings"
      >
        <X className="size-4 pointer-coarse:size-5" />
      </button>
    </Dialog.Close>
  )

  const phoneScreen = (
    <>
      <div className="border-border flex min-h-14 shrink-0 items-center gap-2 border-b px-2">
        {page && (
          <button
            type="button"
            onClick={() => setActiveTab(undefined)}
            className="text-fg-muted p-3"
            aria-label="Back"
          >
            <ChevronLeft className="size-5" />
          </button>
        )}
        <Dialog.Title className={page ? 'sr-only' : 'text-fg px-3 text-base font-semibold'}>
          Settings
        </Dialog.Title>
        {page && <h2 className="text-fg truncate text-base font-semibold">{page.label}</h2>}
        <div className="flex-1" />
        {status}
        {closeButton}
      </div>
      {page ? (
        <div key={page.id} className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
          <TabSections tab={page} props={panelProps} />
        </div>
      ) : (
        <nav aria-label="Settings" className="min-h-0 flex-1 overflow-y-auto">
          {tabs.map(({ id, label }) => {
            const Icon = ICONS[id]
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className="border-border text-fg flex min-h-14 w-full items-center gap-3 border-b px-5 text-left text-base"
              >
                <Icon className="text-fg-muted size-5 shrink-0" aria-hidden />
                <span className="flex-1">{label}</span>
                <ChevronRight className="text-fg-muted size-4 shrink-0" aria-hidden />
              </button>
            )
          })}
        </nav>
      )}
    </>
  )

  const wideScreen = (
    <>
      <div className="border-border flex shrink-0 items-center justify-between border-b px-5 py-4">
        <Dialog.Title className="text-fg text-base font-semibold">Settings</Dialog.Title>
        {closeButton}
      </div>

      <Tabs.Root
        orientation="vertical"
        value={page?.id ?? FIRST_TAB}
        onValueChange={(id) => setActiveTab(id as SettingsTabId)}
        className="flex min-h-0 flex-1"
      >
        <Tabs.List className="border-border bg-bg-secondary flex w-52 shrink-0 flex-col gap-1 border-r p-3">
          {tabs.map(({ id, label }) => {
            const Icon = ICONS[id]
            return (
              <Tabs.Trigger
                key={id}
                value={id}
                className={cn(
                  'flex min-h-9 items-center gap-2 rounded-md px-3 text-left text-sm font-medium transition-colors pointer-coarse:min-h-11',
                  id === (page?.id ?? FIRST_TAB)
                    ? 'bg-accent/10 text-accent'
                    : 'text-fg-secondary hover:text-fg hover:bg-bg-hover',
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                {label}
              </Tabs.Trigger>
            )
          })}
        </Tabs.List>

        {tabs.map((tab) => (
          <Tabs.Content
            key={tab.id}
            value={tab.id}
            className="min-w-0 flex-1 space-y-6 overflow-y-auto px-5 py-4 outline-none"
          >
            <TabSections tab={tab} props={panelProps} />
          </Tabs.Content>
        ))}
      </Tabs.Root>

      <div className="border-border flex shrink-0 items-center justify-between border-t px-5 py-3">
        {status}
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          className="bg-accent text-accent-fg hover:bg-accent/90 rounded-lg px-4 py-1.5 text-sm font-medium transition-colors"
        >
          Done
        </button>
      </div>
    </>
  )

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[199] bg-black/40 backdrop-blur-[1px]" />
        <Dialog.Content
          onKeyDown={handleKeyDown}
          className={cn(
            'bg-bg fixed z-[200] flex flex-col outline-none',
            isPhone
              ? 'safe-top safe-bottom safe-x inset-0'
              : 'border-border top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-xl border shadow-xl',
          )}
          // Percentages of what a tablet's browser leaves visible, which vh is not.
          style={isPhone ? undefined : { width: 'min(94%, 880px)', height: 'min(92%, 760px)' }}
        >
          {isPhone ? phoneScreen : wideScreen}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
