import { useCallback, useState } from 'react'
import { PickOptions } from '@/components/chat/model-picker'
import type { SettingsPanelProps } from '@/core/registries/settings'
import {
  BUTTON_CLS,
  INPUT_CLS,
  NumberInput,
  Row,
  SectionHeader,
  Toggle,
} from '@/components/settings/fields'
import { clearChatKey, notifyChatKeyChanged } from '@/lib/chat/key-store'
import { migrateChatSettings } from '@/lib/chat/migrate-settings'
import { parsePickValue, pickValue, withoutProvider } from '@/lib/chat/picks'
import { customInfo, PROVIDERS_META } from '@/lib/chat/providers/meta'
import { toast } from '@/stores/toast'
import type { ChatProviderRef, ChatSettings, CustomProviderId } from '@/types/chat'
import { cn } from '@/utils/cn'
import { AddProviderForm } from './custom-provider'
import { ProviderSection } from './provider-section'

/** Models & Providers: the chat switch, the model in use, the providers with their keys and models. */
export default function AiSettingsPanel({ config, update, saveNow }: SettingsPanelProps) {
  const chat = migrateChatSettings(config.chat)
  const [open, setOpen] = useState<ChatProviderRef | null>(null)
  const [adding, setAdding] = useState(false)

  const patch = useCallback(
    (next: Partial<ChatSettings>) => update({ chat: { ...chat, ...next } }),
    [chat, update],
  )

  // The key goes last: should the save fail, the provider is still there and still works.
  const deleteProvider = async (id: CustomProviderId) => {
    try {
      await saveNow({ chat: withoutProvider(chat, id) })
      await clearChatKey(id)
      notifyChatKeyChanged()
    } catch {
      toast.error('Could not delete the provider')
    }
  }

  const section = (id: ChatProviderRef) => ({
    chat,
    open: open === id,
    onToggle: () => setOpen(open === id ? null : id),
    onChange: (next: ChatSettings) => update({ chat: next }),
  })

  return (
    <div className="space-y-6">
      <div className="divide-border divide-y">
        <Row label="Chat">
          {/* Saved at once: the nav, shortcuts and capture follow this switch. */}
          <Toggle
            label="Chat"
            checked={chat.enabled}
            onChange={(enabled) => void saveNow({ chat: { ...chat, enabled } })}
          />
        </Row>
        {chat.enabled && chat.picks.length > 0 && (
          <Row label="Default model">
            <select
              aria-label="Default model"
              value={chat.provider ? pickValue({ provider: chat.provider, model: chat.model }) : ''}
              onChange={(e) => {
                const pick = parsePickValue(e.target.value)
                if (pick) patch(pick)
              }}
              className={cn(INPUT_CLS, 'w-64')}
            >
              {!chat.provider && <option value="">Choose a model</option>}
              <PickOptions settings={chat} />
            </select>
          </Row>
        )}
      </div>

      {chat.enabled && (
        <>
          <div>
            <SectionHeader>Providers</SectionHeader>
            <p className="text-fg-secondary mb-3 text-xs leading-relaxed">
              Keys stay on this device and go only to the provider they belong to.
            </p>
            <div className="divide-border divide-y">
              {PROVIDERS_META.map((p) => (
                <ProviderSection key={p.id} info={p} {...section(p.id)} />
              ))}
              {chat.providers?.map((p) => (
                <ProviderSection
                  key={p.id}
                  info={customInfo(p)}
                  {...section(p.id)}
                  onDelete={() => void deleteProvider(p.id)}
                />
              ))}
              {adding ? (
                <AddProviderForm
                  chat={chat}
                  onCancel={() => setAdding(false)}
                  onAdd={(instance) => {
                    patch({ providers: [...(chat.providers ?? []), instance] })
                    setAdding(false)
                    setOpen(instance.id)
                  }}
                />
              ) : (
                <div className="py-3">
                  <button type="button" onClick={() => setAdding(true)} className={BUTTON_CLS}>
                    Add provider
                  </button>
                </div>
              )}
            </div>
          </div>

          <div>
            <SectionHeader>Chat</SectionHeader>
            <div className="divide-border divide-y">
              <Row label="Context size" hint="Max characters of the open document sent as context.">
                <NumberInput
                  value={chat.maxContextChars}
                  min={2000}
                  max={400_000}
                  suffix="chars"
                  onChange={(v) => patch({ maxContextChars: v })}
                />
              </Row>

              <Row label="System prompt override">
                <textarea
                  value={chat.systemPrompt ?? ''}
                  onChange={(e) => patch({ systemPrompt: e.target.value || undefined })}
                  rows={3}
                  placeholder="Leave blank to use the default."
                  className={cn(INPUT_CLS, 'h-auto w-64 resize-y py-2')}
                />
              </Row>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
