# Mentis — Architecture

How the code is put together today. The principles it serves and the settled
decisions behind it are in [`CLAUDE.md`](../CLAUDE.md); the phone apps'
specifics are in [`ANDROID.md`](./ANDROID.md) and [`IOS.md`](./IOS.md).

_Last reviewed 2026-10-13._

---

## 1. One app, four shells

The same React front end runs in three places. A build mode decides which
platform pieces are included; everything else is shared.

| Shell       | Build                                   | Files                                                                                | Index                        |
| ----------- | --------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------- |
| **Web**     | `vite build` → static `out/`            | OPFS, or a picked folder (File System Access API)                                    | sqlite-wasm in a Web Worker  |
| **Desktop** | `tauri build` (`--mode desktop`)        | A folder on disk, through Rust (`vault_fs.rs`)                                       | rusqlite in the Rust process |
| **Android** | `tauri android build` (`--mode mobile`) | A folder picked through Android's Storage Access Framework (`saf.rs`, `SafStore.kt`) | rusqlite in the Rust process |
| **iOS**     | `tauri ios build` (`--mode mobile`)     | The app's folder, or one picked in Files (`plugins/folders`)                         | rusqlite in the Rust process |

- `__MENTIS_DESKTOP__` is true in both app builds (the native index; no
  sqlite-wasm). `__MENTIS_MOBILE__` is true on the phone (no tray, capture
  hotkey, overlay or launch at login).
- `isTauri()` (`src/lib/fs/platform.ts`) answers "inside a shell?";
  `isDesktopApp()` answers "the desktop app?".
- Phone code is `cfg(mobile)` where it is not specific to one platform.

---

## 2. Source layout

```
src/
├── main.tsx, capture-main.tsx, auth-dropbox-main.tsx   HTML entries (app, desktop capture overlay, Dropbox return)
├── core/            Shared machinery no feature owns
│   ├── registries/  file types, views, commands, capture destinations, settings
│   ├── index/       the search/manifest index: protocol, store, workers, reconcile
│   ├── capture/     the capture grammar: CaptureText, chrono-node date parsing
│   ├── convert/     convert a file to another type (docx → md, pptx → slides)
│   └── render/      slide rendering in a worker
├── modules/         One folder per feature; each registers itself (§3)
├── components/      React UI, by domain (shell, views, notes, pdf, canvas, …)
├── lib/             Framework-free logic, by domain (fs, vault, search, sync, reminders, …)
├── stores/          Zustand + Immer stores, one per domain
├── contexts/        Vault session, notes workspace, sync
└── types/           Shared types
src-tauri/           The Rust shell (desktop and Android) and the Android project (gen/android)
```

**Boundaries** (enforced by ESLint `no-restricted-imports`): a module never
imports another module — cross-feature access goes through `core/` or a
registry — and `core/` imports neither `modules/` nor `components/`.

---

## 3. Registries

Built-in features register exactly as any other module would. Discovery is by
glob over `src/modules/*/`, so adding a module never edits a central list.

| Registry                 | A module contributes                                                                              | Used by                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| **File types**           | `{ id, suffixes, editor (lazy), layout, appearance, search, createNew, convertTo, thumbnail, … }` | tree, tabs, New menu, graph, search, convert |
| **Views**                | `{ id, label, icon, component (lazy), nav, shortcut, palette, aliases }`                          | sidebar, phone Home, view router, shortcuts  |
| **Commands**             | `{ id, title, scope, run }`                                                                       | command palette (Ctrl+K), editor slash menu  |
| **Capture destinations** | `{ sigil, parse, fields, validate, enrich, write }`                                               | capture bar, confirm dialog, overlay, shares |
| **Settings**             | sections of fields (`get`/`set` on the vault config) or a lazy panel                              | the settings dialog                          |

File types are matched by suffix, longest first, so compound extensions work:
`.md`, `.canvas`, `.map.md`, `.kan.md`, `.slides.md`, `.list.md`, `.chat.md`. Editors and
views are `React.lazy` — opening a note never loads the PDF engine, the
canvas or the spreadsheet grid.

**Settings** has four fixed tabs (`SETTINGS_TABS` in `core/registries/settings.ts`):
Appearance, Behaviour (one page: Vault, Editor, Data, and Desktop in the desktop
app), Models & Providers, and Sync. A section names its tab by id,
and callers open settings by id (`openSettings('models')`), so a label can change.
Opened without one they show Behaviour, or on a phone the list of tabs: there the
dialog fills the screen and each tab is a page. The registry
(`settings-registry.ts`) loads with the dialog, not at startup. Fields go to
`config.json` through the dialog's draft and sync with the vault. A device's own
choices are never put there, and save themselves as they change: theme, Tab view
(`ink-tab-view`: the editor's tabs with two or more files open, always, or never),
Open to, what is pinned to Home, Draw with, and the desktop's hotkey and launch at
login.

**Layout.** On a wide screen one sidebar holds everything: a search bar (a real
input: typing replaces the tree below with results, clearing it brings the tree
back; Ctrl+F focuses it; its text is `vaultSearchQuery` in the UI store) and
New (note, thought, task, event, the other file types, recording, photo, file —
Task shows the Tasks page with its add box focused, Event the calendar's new
event dialog), a date card that opens today's journal (Ctrl+1), and below it the vault's file
tree (`sidebar-files.tsx`, loaded after the shell). The tree's first rows are
the pages, in one list with the folders: Chat (only while chat is on; Ctrl+2),
Calendar, Tasks, Thoughts (Ctrl+3 to 5) and Bookmarks (Ctrl+6). Calendar, Tasks
and Thoughts stand for their folders, which are listed whether or not they
exist yet and are created when something is first saved in them. Chat is the
saved-chats folder's own row while chat is on: its name opens the page, its
arrow lists the saved chats. Bookmarks has no visible folder, so it is a plain
row. The `nav` flag on a
view no longer puts it in a list: it names the view the tree row highlights.
Folders are named in the tree itself — a text box in the new or renamed
folder's own row (`FolderNameInput`), no dialog. Star, rename and delete on a
tree row stay hidden until the row is hovered, focused, or (for a file) selected;
file and folder actions always show where nothing hovers (`useNoHover`), and
a starred file keeps its star visible. The note editor's right column starts
collapsed; the rail's Chat button opens the column with the chat panel
expanded. Outline is left out when the note has no headings. Opening a
file from the tree or search shows it in the vault view, the editor with its
tabs, from whichever view is up; the tree marks that file only while the vault
view (or the phone's Home) is showing. The vault view, Files and Graph have no
sidebar entry: the tree opens files, the palette reaches every view, and Graph
is on the tree's heading. On a phone there is no sidebar or tree, and
no button for the palette: a page is a pinned tile on Home or a row in its vault
menu. Home (the `tree`
view, `palette: false`) shows the vault's root folders as notebooks and the
folders in them as sections (`lib/notes/notebooks.ts`). Folders with a page of
their own (Calendar, Tasks, Thoughts, Journal, saved chats while chat is on),
attachments and `_` folders are left out. Counts and dates come from the
index's file list, never a walk. Which notebook and which sheet are open is
`stores/phone-home.ts`. A notebook pinned from its ⋯ or its own page
is a card under Pinned, above the other notebooks and not repeated among them.
Sections cannot be pinned; the pin of a notebook that becomes one is forgotten.
Pins are folder paths kept per vault in `localStorage`
(`stores/pinned-notebooks.ts`): this device's, like the tiles and unlike stars,
which are in the vault and sync. A pin follows a rename made in the app, through
the same listener as stars (`lib/vault/starred.ts`); one whose folder is gone is
forgotten once the disk has been read. Settings › Appearance lists them, and there is
no pinning outside the phone layout. The bottom bar (`phone-bar.tsx`) is on Home, in each
notebook, on Thoughts, where it takes the place of the page's docked capture
bar and its photo button, on Tasks and its lists, and on the Calendar's day (not its
week, month or reminders). A photo or voice note from it is a note in the open notebook
(its image or recording in `Attachments/` beside it), or a thought everywhere
else (`lib/notes/media-notes.ts`). The phone shell
(`components/shell/phone/`) loads only on a narrow screen.

Calendar, Tasks and Thoughts follow Home on a phone: pill tabs with no ruled
strips, flat rounded cards, and a ⋯ that opens a sheet wherever a mouse would
hover (`lib/browser/use-no-hover.ts`). A task row is laid out like a note row in
a notebook, with its checkbox in the icon's place. The event and task editors
are one frame (`ui/editor-dialog.tsx`), a sheet on a phone and a dialog
elsewhere. Deleting a task from its row or a thought offers Undo; deleting an
event or a list, or anything inside an editor, asks first. Back closes an open
list before it leaves Tasks (`onStepBack` in `lib/browser/view-history.ts`).

**Opening a vault.** What a vault opens to is a choice for the device, not the
vault (`lib/vault/start-view.ts`, kept in `localStorage` as `mentis.startView`;
Settings › Behaviour › Open to): Notes (the default: Home on a phone, the editor
beside the sidebar elsewhere), Today, New note, Last file opened (the last file
shown is remembered per vault), Calendar, Tasks or Chat (Notes while chat is off).
A vault created in an empty folder gets a Tutorials notebook
(`src/lib/vault/tutorials/`) and opens on its first note only when it opens on the
editor; on a phone's Home the notebook is just listed. The notes are the same in
every vault, so sync leaves an unedited one on its device, and takes the cloud's
version of it, if there is one, without a conflict copy.

**Requests to a view.** Asking for a view in a particular state — search, a
focused capture bar, a new event, a voice recording — sets a flag in the UI
store that the view takes when it mounts (`requestRecord` / `takeRecordRequest`,
and so on), not an event: views load lazily, and an event sent before one is
ready is lost.

---

## 4. Files

Every piece of user data is a file in the vault folder. Feature code sees
vault-relative paths through `FileSystemAdapter` (`src/lib/fs/types.ts`):

```
OpfsAdapter ─┐
FsapiAdapter ┼─→ ScopedAdapter (vault root) ─→ vaultFs ─→ features
TauriAdapter ┘   (the shell's vault_* commands: a folder path, or a content:// tree on Android)
```

The open vault's `vaultFs` is wrapped once more (`src/lib/fs/track.ts`): writes
to one file land in the order they were made, renames and deletes wait for the
writes ahead of them (30 s at most), and stars follow both.

The Rust `vault_*` commands resolve every path inside a root the user chose
(no `..`, no symlinks out). On Android a root is a picked SAF tree; reads and
writes hand Rust a file descriptor (§9).

**Vault layout:** user notes and folders at the top level (root folders are
notebooks; `_`-prefixed ones are system), and app data under `_mentis/`:
`_bookmarks`, `_chats`, `_drawings`, `signatures`,
`snapshots`, `templates`, `config.json`. Thoughts, journal entries,
attachments and events are ordinary visible folders, each set in Settings:
`Thoughts/` (one note per thought, named by time and first words; every note
in the folder is a thought), `Journal/` (`YYYY-MM-DD.md`), `Attachments/`
(images of notes at the root and of Thoughts; a voice thought's recording sits in `Thoughts/` beside its note and goes with it) and `Calendar/` (one note
per event, `YYYY-MM-DD Title.md`; every note directly in the folder is an
event). Being outside `_mentis/`, they appear in search and graph, and all
but `Calendar/` in the tree: there the Calendar folder opens the Calendar
view and lists no files, as the Thoughts folder opens Thoughts and the tasks
inbox's folder (`Tasks/` in a new vault) opens Tasks.

**A note's attributes** are its YAML frontmatter, shown in the visual editor as
a table under the title (`components/notes/note-attributes.tsx`): Created and
Modified are read-only, tags and text or number fields can be edited, and other
values are only shown. The keys the app manages (`title`, `chatAssetId`,
`audioPath`, `audioDuration`, `transcript`, `starred`, `template`, `type`) are left out
(`lib/markdown/attributes.ts`). Frontmatter that cannot be read is not editable
there. The source view edits the YAML itself, with no such limits.

**A folder's settings** are in its `_config.md`: YAML frontmatter and no body.
`icon` is the only key read so far, one of 24 Lucide names
(`src/lib/notes/notebook-config.ts`):

```
---
icon: plane
---
```

It is the icon of the notebook or section on the phone's Home and in the tree
(`folder-icon.tsx`), picked from the folder's menu on either, and it stands
before the folder's name in Home's Recent and Starred files and in search
results that show their folder. A missing file, a
name not among them or YAML that cannot be read means the default icon. Picking
one keeps the other keys, and None removes the key, then the file once it is
empty. The file is inside the folder, so renaming, moving and deleting the
folder take it along, and it syncs like any other. It is not a note: the tree,
the notebooks, Files, link suggestions, templates and Thoughts leave it out and
the index never holds it (`isFolderConfig` in `src/types/files.ts`). The reader,
the icons and the picker load after startup, and the YAML parser only for a
folder that has the file.

**Links to images, video and recordings** may be relative to the note they are
in. A link is looked for in the note's folder, then in the attachment folder,
then as written from the vault's root (`src/core/render/resolve-images.ts`,
shared by the note and journal editors, printing, thoughts and slides); `..` is
not followed. In markdown an image path with a space, or anything else a link
cannot hold bare, is percent-encoded; `![[…]]` embeds keep the path as it is.

**New attachments are kept beside the note**: in `Attachments/` in its folder,
linked from there (`Attachments/photo.png`), so renaming the notebook breaks
nothing. That goes for what is pasted, dropped or inserted in the editor, a
photo or voice note taken in a notebook, and the pictures in a converted Word or
PowerPoint file. Notes at the vault's root and in Thoughts, templates, and files
shared to the app use the vault's one attachment folder (a setting,
`Attachments/` by default). `noteAttachmentsDir` in `resolve-images.ts` decides.

An `Attachments` folder below the root is left out of the tree, the phone's
notebooks and the lists of notebooks to save or move a note to, as long as it
holds only media (`src/lib/notes/attachment-folders.ts`). With a note, a PDF or
any other file the app opens in it, however deep, it shows like any other
folder. Files always lists it, and search is not affected. The vault's own
attachment folder is in the tree and not among the phone's notebooks, whatever
is in it.

**A note's attachments go where it goes** (`src/lib/notes/note-attachments.ts`,
loaded only by the move or delete that needs it). An attachment is an image,
video or recording the note shows that is in an attachment folder (the vault's,
or any folder named `Attachments`), or a voice note's recording. What a note
names is read with the editor's own patterns and marked
(`src/lib/notes/media-refs.ts`), so it matches what the editor shows.

- **Move** (phone ⋯, the tree, Files): attachments go to `Attachments/` in the
  note's new folder, or to the vault's attachment folder for the root, Thoughts
  and templates. One another note uses is copied; a taken name is numbered. The
  note's links are rewritten, and if any step fails everything is put back.
  Notes moved together in Files share one plan: an attachment moves once, and is
  copied only if a note that stays uses it. If one of them fails, those already
  moved stay moved, the rest stay put, and each keeps its attachments.
- **Delete**: the dialog offers, ticked, to delete the attachments no other note
  uses. Deleting a folder takes only what is in it.
- **Used by another note** is decided by reading the vault's text files and
  templates, not the index, which has no markdown images and may be behind. If a
  file cannot be read, a move copies and a delete does not offer.
- **Rename**: relative links need nothing. When an image, video or recording, or
  a folder holding some, is renamed or moved, `src/lib/links/rename.ts` also
  rewrites the markdown images and `audioPath`s that go to it.

**Markdown notes** load into the editor through marked and save through
turndown (`src/lib/editor/markdown-bridge.ts`). Opening and saving a note
without edits leaves it byte-for-byte the same for what the editor writes
(`tests/markdown-fidelity.test.ts`). The editor has no node for raw HTML, so
comments and tags (other than `<u>`) are kept as visible text rather than
dropped; footnotes and callouts are kept as written. A loose list whose items
are single paragraphs comes back tight.

What is _not_ in files is derived or per-device: the index (§5), per-device
preferences in `localStorage` (theme, Tab view, panel widths, "Draw with"), OAuth tokens
in IndexedDB, chat API keys (see §8), the desktop's `app-settings.json`.

---

## 5. The index

One SQLite database per vault holds everything derived from the files:
deleting it loses nothing, and it is rebuilt from them.

| Table       | Holds                                                                 |
| ----------- | --------------------------------------------------------------------- |
| `files`     | the manifest: path, type, size, mtime, title, tags                    |
| `fts`       | full-text search (FTS5) over title, content, tags                     |
| `chunks`    | ~1,500-character passages (FTS5) for AI chat retrieval                |
| `links`     | wiki-link targets as written, for backlinks, the graph and renames    |
| `tree`      | each folder's last listing, so the tree draws before the disk is read |
| `hashes`    | SHA-256 per file at size+mtime, so sync re-hashes only what changed   |
| `reminders` | reminder occurrences from tasks, events and the journal prompt        |
| `tasks`     | every checkbox line in the notes, parsed (`src/lib/tasks/line.ts`)    |

Renaming a file updates the wiki-links and embeds that name it
(`lib/links/rename.ts`): the `links` table says which files to read, and each
link keeps its folder, `#heading` and `|alias`. A move, or Make this a list,
keeps the name, so nothing is rewritten.

- **Web:** sqlite-wasm in a Web Worker, persisted in the OPFS SAH pool
  (`src/core/index/worker.ts`). **Shells:** rusqlite in Rust
  (`src-tauri/src/index/`), reached through one `index_call` command. The two
  stores implement the same protocol (`src/core/index/protocol.ts`) and share
  `INDEX_VERSION` — a different version rebuilds the index.
- **Extraction** runs in a worker: each module's `search.ts` turns a file into
  `{ title, content, tags, links, tasks }` (`src/core/index/extract-worker.ts`).
- **PDF edits** (pdf-lib: saving annotations, page operations, forms) run in
  a worker too (`src/lib/pdf/pdf-ops.ts`), started on the first edit.
- **PDF viewing** draws only the pages, and page thumbnails, within a
  screenful of the view (`src/lib/browser/use-near-viewport.ts`); the rest are
  blank sheets of the same size, and a page that leaves frees its canvases.
  Each canvas has a pixel limit (`src/lib/pdf/canvas-limits.ts`, PDF.js's
  figures, lower on phones and tablets); past it a page is drawn softer.
  Drawing every page at once ran an iPad out of memory.
- **Launch:** the tree and search answer from the index at once; a background
  reconcile then lists the vault (metadata only) and re-extracts only new or
  changed files. A file saved, moved or deleted while it runs is left as that
  change recorded it, not as the listing had it. On the desktop a watcher (`watch.rs`) reports changes; on
  Android the vault is reconciled whenever the app returns to the front.

---

## 6. Launch path

`index.html` → restore the last vault (`src/lib/vault/session.ts`) → the shell
(`app-shell.tsx`) renders from the index → background reconcile → lazy views.
Things that are not needed at once load after the shell is up: reminders,
the command palette, settings, and on the phone the share inbox and touch
handling. `markShellReady()` reports the moment (desktop cold-start
measurement; Android's "Fully drawn" log).

---

## 7. Capture, Calendar and Tasks

**Capture.** Bare text goes to Thoughts at once, with Undo. `/` picks a
destination (Journal, Calendar, Task, List, Bookmark, Note, and Chat while chat is on), each shown
for confirmation first; `@` is reserved for file references. `/file`,
`/photo` and `/canvas` act at once instead of taking text (a destination's
`pick`): a file picker, the camera, a new drawing. Capture opened from Tasks,
Calendar, Journal or Bookmarks (the floating button on a wide screen) starts with that destination picked. The bar's mic records in
place of the bar; Done saves a voice thought and opens Thoughts with it
highlighted. Dates are read by
chrono-node (loaded lazily, English only), never by AI. Capture is reachable
from the capture bar, the floating button in the bottom right of a wide
screen (`capture-fab.tsx`; not in Thoughts, Chat or on a canvas, whose own
controls sit there; on a tablet the phone's bar takes its place, with a pen for
a new canvas, `tablet-bar.tsx`), the command palette, the desktop's global hotkey and
overlay window, and on the phone from Home's Mentis button, shares, app shortcuts, a
widget and a Quick Settings tile (on iOS a Control Center control).

**Tasks** are checkbox lines in any note:
`- [ ] Call the bank >2026-10-30 09:00 !2 #money every friday`. `>date` is
the due day and a time on it the reminder; `!1`–`!4` the priority; `every
<weekday>` a weekly repeat; indented checkboxes are subtasks. Ticking writes
`done:YYYY-MM-DD` (in the Tasks view or the editor, `task-done-extension.ts`);
ticking a weekly task adds the next one above it. A reminder's Snooze writes
`snooze:…`, its Done ticks the task. The markdown extractor parses the lines
into the index's `tasks` table, which the Tasks view, the calendar and
reminders read; edits rewrite the one line in its note (found again by its
text if lines above it moved) and reindex that note. New tasks are added to
`Tasks/Inbox.md` in a new vault (Settings › Behaviour). Kanban, slides, mindmap and list files are not
read for tasks.

**Lists** are `.list.md` files (the tree shows them without the suffix, with
a list icon). The note editor's "Make this a list" renames `Shop.md` to
`Shop.list.md`; the list editor's "Turn into a note" renames it back. Tasks ›
Lists and `/list` find them in the index by type (`pathsOfType`). New lists
go to `Lists/` (Settings › Behaviour).

**Calendar and Tasks.** Tasks, grouped By date (Overdue, Today, Next 7 days,
Later, No date) or By note, with Lists (checklists, ordered lists, scheduled
reset) as a second tab; the Calendar
(repeating events, alerts, tasks on their due days, a mark on days with a
journal entry; months too full for the screen scroll, and the week puts
overlapping events side by side, `src/lib/calendar/week-layout.ts`) with
Reminders as a second tab; and the Journal (a note per day,
with tabs from a template, under a strip of the tasks due that day, and on
today's page the overdue ones, from the tasks store).

**Events** are notes in the Calendar folder (`src/lib/calendar/`): the
start, end, colour, repeat and alert in frontmatter, the title as a `#`
heading, notes below. The calendar store reads the folder when the view
opens. Saving an event whose title or day changed renames its file to
match, and the links to it follow (`updateLinksAfterRename`). An event file
opened as a tab — from search, a link or chat — is closed again by the
notes view, which shows the Calendar on that day with the event open.

**Reminders.** Occurrences are worked out from the files
(`src/lib/reminders/`), recorded in the index, and delivered by the platform:

| Shell   | Delivery                                                                                                                            |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Web     | the app's own timer; the Notification API when allowed; in-app cards                                                                |
| Desktop | a Rust thread (`reminders.rs`) that sleeps until each one — a hidden window's timers are throttled                                  |
| Android | exact alarms in Kotlin (`Reminders.kt`); Snooze and Done work without opening the app and are written to the file when it next runs |
| iOS     | local notifications in Swift (`Reminders.swift`), the 64 earliest; Snooze and Done as on Android ([`IOS.md`](./IOS.md))             |

Done and Snooze are written into the item's file (`reminderAck`,
`snoozeUntil`); reminders missed while the app was closed are offered once.

---

## 8. Sync and AI

**Sync** (`src/lib/sync/`): Dropbox, last-write-wins with the other side
kept as a conflict copy, a manifest and hash cache so only changed files are hashed,
excludes (`_mentis/snapshots`, `_mentis/trash`, `sync.excludePaths`). Deletes go
to a dated trash folder on each side, and a run that would delete many files asks first. A pulled file
is announced (`lib/notes/note-written.ts`), and its open editor shows it unless it has unsaved edits. Sign-in returns to
`/auth/dropbox` on the web, to a one-shot listener on `127.0.0.1` in the
desktop app (RFC 8252), and on Android to mentis.ink's `/auth/dropbox`, which
hands it to the app as a `mentis://auth/dropbox` link. See [`CLOUD_SYNC.md`](./CLOUD_SYNC.md).

**AI chat** answers questions and, in vault chat, proposes changes for the person
to apply (below). It is off until `chat.enabled` is set in Settings › Models &
Providers. Off, it is absent rather than hidden: the views, commands and capture registries take an `enabled(config)` check, the document
chat panel is not mounted, and nothing writes a `chatAssetId` into a note or
`_mentis/_chats/index.json`. The built-in providers are a fixed list (`providers/meta.ts`):
bring-your-own keys (OpenRouter, Anthropic, OpenAI, Gemini), or a server the
user runs, on this machine or the LAN (Ollama, llama.cpp; both speak the
OpenAI API under `/v1`, and the address may be typed with or without it). Each
provider has its own base URL, so a key is only ever sent to its own host.
A person can add others that speak the OpenAI API, kept in `chat.providers` as
`{ id, name, baseUrl, keyRequired }`. That syncs; their keys do not. The id is
generated (`custom:<uuid>`), so a new name or address keeps the key and the models.
The address is used exactly as typed: no `/v1` is added. Whatever names a provider
goes through `providerInfo`, `typedBaseUrl` and `getProvider`, given the settings in
use. `migrateChatSettings` drops picks and windows of a provider that is gone, and
puts the first pick left in use. Deleting one saves the settings, then removes its
key from this device; another device's copy of the key stays there, unused. A phone
cannot ask any added provider at a loopback address, which means the computer it was
typed on.
There is no on-device model. API keys are one per provider per device, never in
the vault or `config.json` (`key-store.ts`). The desktop app keeps them in the
operating system's credential store through the `keyring` crate (`secrets.rs`;
the Secret Service on Linux), and the iOS app in the Keychain, on that device only
([`IOS.md`](./IOS.md), API keys). Everywhere else (the website and the Android
app) a key is AES-GCM encrypted and the encryption key is a non-extractable
`CryptoKey` in IndexedDB: that stops it being read out of storage, but script
running on the page could still ask the browser to decrypt, so it is the weaker
of the two. Where the system's store fails the key is kept that second way. Keys
from older builds (plain text, per vault) are moved on first use. Models are not
listed in the app: Settings asks the
provider's models endpoint (`model-catalog.ts`) and a model can also be typed.
The models a person picks, from any provider, are kept in `chat.picks`; the
composer's picker switches between them and the choice is saved as the one in
use (`chat.provider` and `chat.model`). A thread is not tied to a model: each
answer records the one that wrote it. Each provider reports the tokens a reply
took (OpenAI-style servers are asked with `stream_options.include_usage`); it is
kept on the answer as `usage`, shown under it, and the last one's request plus
reply is what the context meter shows against the model's window (`usage.ts`).
The window is the provider's own figure where it gives one (OpenRouter, Gemini,
Anthropic, llama.cpp's `/props`), else typed per model in Settings
(`chat.contextWindows`), which wins; unknown, the meter shows tokens only. Ollama
reports none, and its running window is its own default, not the model's maximum.
When the next request would take more than 80% of a known window, the older
messages are first condensed by the model in use (`compact.ts`): the newest four
stay word for word, the rest become `thread.summary`, and requests carry that
as an instruction in their place. Nothing is removed from the thread file; a
rule in the transcript marks the cut. Where the window is unknown nothing is
condensed. If the summary call fails the request goes as it was.
Vault chat ranks passages from the `chunks` table and answers from them, or from the
model's general knowledge, saying so, where they do not cover the question
(`vault-rag.ts`; a system prompt typed in Settings replaces that one). Document chat reads the
open file through its extractor. Voice notes are transcribed by Whisper
(transformers.js, `lib/audio/transcribe.ts`): WebGPU where the browser offers it,
WASM on phones (their GPUs run its half-precision maths badly). Decoding is guarded
against repetition, and a word or phrase repeated four or more times in a row is
kept once (`collapseRepeats`).

**Tools in vault chat.** With a provider marked `supportsTools` (`providers/meta.ts`:
OpenAI, OpenRouter, Ollama and llama.cpp; not yet Anthropic, Gemini or added ones),
each request offers the tools in `lib/chat/vault-tools.ts`. `stores/vault-chat.ts`
runs the turn: it streams a reply, answers the calls in it, sends both back, and
repeats until a reply has none. All the text goes into one answer. A turn has at most
6 rounds of calls, 12 reads, and twice `maxContextChars` of results; past that the
model is told so and asked once more without tools. The counts under the answer are
its last request's. A model that refuses tools is asked again once without them and
gets the same request as a provider that has none. Document chat never offers tools.

Reads (`search_vault`, `read_note`, `list_folder`, `note_metadata`) run at once.
The rest (`create_note`, `edit_note`, `move_notes`, `create_folder`, `rename_file`,
`rename_folder`, `delete_paths`) only check what was asked and record a proposal on
the answer (`ChatMessage.proposals`), saved with the thread and shown as a card
(`proposal-card.tsx`). Apply runs `lib/chat/vault-proposals.ts`, the one path from a
model's output to the vault. It checks everything again and then uses the helpers the
app's menus use (`lib/notes/file-actions.ts`). A note whose text changed since it was
proposed, one with unsaved edits, or a deletion whose files changed is refused whole.
A proposal is applied at most once: it is pending, then applied, discarded or an error.
The next turn is told which. The model's paths cannot leave the vault or name the
app's own folders, and edits never touch frontmatter but for `modified`.

Vault chat's Save writes the conversation to the chat folder (`chatFolder`, default
`Chat/`, made if missing) as `Title.chat.md`, under the app's one collision rule
(`Title 2.chat.md`), so it never replaces a file. The header is quoted YAML (`type: chat`,
`title`, `provider`, `model`). A `.chat.md` is its own file type (`modules/chat/register.ts`):
searchable, linkable, and opened read-only in `file-viewer.tsx`, rendered the way an answer is.

---

## 9. The shells (Rust)

`src-tauri/src/`:

| Module                          | Does                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------- |
| `vault_fs.rs`, `vaults.rs`      | file access inside the open vault; the folder picker; the recent-vaults list     |
| `saf.rs`                        | Android picked folders: the Kotlin `SafStore` over JNI                           |
| `index/`                        | the native SQLite index                                                          |
| `watch.rs`                      | the desktop file watcher                                                         |
| `reminders.rs`, `reminders/`    | reminder delivery (desktop thread; phones hand off to Kotlin or Swift)           |
| `overlay.rs`, `app_settings.rs` | desktop: tray, capture hotkey and overlay window, launch at login, close to tray |
| `oauth.rs`                      | the loopback sign-in listener; on Android, opening the browser for sign-in       |
| `startup.rs`                    | shell-ready signal, cold-start measurement, Android activity hooks               |

Android's Kotlin lives in `src-tauri/gen/android/app/src/main/java/app/mentis/`
(`SafPlugin`, `SafStore`, `ShellPlugin`, `Reminders`, `Inbox`, `QuickCapture`).

---

## 10. Performance budgets and CI

Budgets are in `perf-budgets.json`; a build that exceeds an enforced one
fails, and a budget is raised only as a deliberate, separate commit.

| Budget                     | Limit    | Checked by                                     |
| -------------------------- | -------- | ---------------------------------------------- |
| Initial JS (gzipped)       | ≤ 200 KB | `pnpm budgets` (enforced)                      |
| Initial JS + CSS (ratchet) | ≤ 196 KB | `pnpm budgets` (enforced; lowered as it falls) |
| Desktop binary             | < 15 MB  | `pnpm budgets:binary` (enforced)               |
| First-PDF lazy chunk       | < 400 KB | `pnpm budgets` (report only)                   |
| Desktop cold start         | < 1.0 s  | `pnpm budgets:cold-start` (report only)        |
| Mobile cold start          | < 1.8 s  | by hand on a device (`docs/ANDROID.md`)        |

CI (`.github/workflows/ci.yml`) on every push to `main` and every pull
request: typecheck, lint, unit tests, build and budgets; the full Playwright
suite on the production build (desktop Chromium and a Pixel 5 profile); the
Windows desktop build with Rust format, clippy and tests; an Android build;
and an iOS simulator build, launched with a screenshot kept. A version tag builds the release for
Windows, macOS, Linux and Android (`release.yml`, see `docs/DEPLOYMENT.md`).

---

## 11. Known gaps

- **Android saves** to a picked folder overwrite in place; desktop and
  browser saves go through a temporary file.
- **`_config.md` inheritance** (per-folder settings, nearest wins) is decided
  but not built: the file holds only a folder's own icon.
- **A `_config.md` changed on two devices before they sync** leaves a conflict
  copy beside it, which is listed as a note.
- The desktop cold-start and capture-overlay timings are reported, not yet
  enforced; the Android cold start was measured only on an emulator.
- **iOS** has vaults, Dropbox sync, reminders, shares, actions for Shortcuts and
  Siri, a widget and control, and links that open the app ([`IOS.md`](./IOS.md)). Offloaded iCloud Drive files are asked for when a vault opens and when they are read, which has not been tried on a device.
- More, with IDs, in [`LAUNCH_DEFERRALS.md`](./LAUNCH_DEFERRALS.md).
