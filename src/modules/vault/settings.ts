import type { SettingsSection } from '@/core/registries/settings'

const sections: readonly SettingsSection[] = [
  {
    id: 'vault.general',
    tab: 'behaviour',
    group: 'Vault',
    order: 10,
    title: 'General',
    fields: [
      {
        id: 'name',
        kind: 'text',
        label: 'Vault name',
        placeholder: 'My Vault',
        get: (c) => c.name,
        set: (_, name) => ({ name }),
      },
      {
        id: 'defaultNewFileFolder',
        kind: 'folder',
        label: 'Default folder for new files',
        get: (c) => c.defaultNewFileFolder,
        set: (_, defaultNewFileFolder) => ({ defaultNewFileFolder }),
      },
      {
        id: 'taskInbox',
        kind: 'text',
        label: 'New tasks go to',
        placeholder: 'Tasks/Inbox.md',
        get: (c) => c.taskInbox,
        set: (_, taskInbox) => ({ taskInbox }),
      },
      {
        id: 'listsFolder',
        kind: 'folder',
        label: 'New lists go to',
        get: (c) => c.listsFolder,
        set: (_, listsFolder) => ({ listsFolder }),
      },
      {
        id: 'chatFolder',
        kind: 'folder',
        label: 'Chat folder',
        get: (c) => c.chatFolder,
        set: (_, chatFolder) => ({ chatFolder }),
      },
      {
        id: 'templateFolder',
        kind: 'folder',
        label: 'Template folder',
        get: (c) => c.templateFolder,
        set: (_, templateFolder) => ({ templateFolder }),
      },
    ],
  },
  {
    id: 'vault.start',
    tab: 'behaviour',
    group: 'Vault',
    order: 11,
    panel: () => import('./start-panel'),
  },
]

export default sections
