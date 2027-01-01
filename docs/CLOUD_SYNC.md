# Cloud sync (Dropbox)

Mentis can sync a vault's files to **Dropbox**, optionally. It is file by file,
last-write-wins by modification time. When both sides changed the same file,
the other version is kept beside it as `Name (conflict 2026-10-13 14.32).ext`,
synced like any file, and a notification names it. The sync manifest and the OAuth token stay on the
device (IndexedDB), never in the vault. Code: `src/lib/sync/`.

## Setup

1. In the [Dropbox App Console](https://www.dropbox.com/developers/apps):
   **Create app** → **Scoped access** → **Full Dropbox** (the API uses absolute
   paths such as `/Apps/Mentis/<vault>`).
2. **Permissions:** `files.content.read`, `files.content.write`,
   `files.metadata.read`, `files.metadata.write`.
3. **Redirect URIs** — register every one you use:

   | Where you sign in | Redirect URI                                               |
   | ----------------- | ---------------------------------------------------------- |
   | Web, local dev    | `http://localhost:3000/auth/dropbox` (match your dev port) |
   | Web, deployed     | `https://your-domain.example/auth/dropbox`                 |
   | Desktop           | `http://127.0.0.1:53682/auth/dropbox`                      |
   | Android           | `https://mentis.ink/auth/dropbox`                          |
   | iOS               | `https://mentis.ink/auth/dropbox`                          |

4. Put the app key in `.env.local` (read at **build** time, so restart
   `pnpm dev` or rebuild):

   ```
   NEXT_PUBLIC_DROPBOX_CLIENT_ID=your_app_key
   ```

   The app key is not a secret. Without it, **Connect Dropbox** says so.

5. In Mentis: **Settings › Sync** → remote folder (default
   `/Apps/Mentis/<vault name>`) → **Connect Dropbox**. Each vault has its own
   sync section in `_mentis/config.json` and its own token. The remote folder is
   read with each part URL-decoded (`lib/sync/remote-path.ts`): Android builds
   before 0.1.4 named a vault after its encoded address and saved
   `/Apps/Mentis/primary%3ANotes`, which now reads `/Apps/Mentis/primary:Notes`.

### How sign-in returns

- **Web:** Dropbox redirects to `/auth/dropbox`, its own page
  (`auth/dropbox.html`, `src/auth/dropbox-callback.tsx`), which exchanges the
  code (PKCE) and returns to the app. Static hosting must serve that path — see
  [`DEPLOYMENT.md`](./DEPLOYMENT.md).
- **Desktop:** the system browser does the consent step and redirects to a
  one-shot listener on `127.0.0.1:53682` in the app (RFC 8252,
  `src-tauri/src/oauth.rs`). Nothing loads in the app window.
- **Android and iOS:** a phone pauses an app in the background, so a listener
  in it may never answer. The system browser does the consent step
  (`oauth_open`). Dropbox redirects to `https://mentis.ink/auth/dropbox`
  instead; a `state` starting `app-` tells that page the sign-in is the
  app's, and it hands the code back as `mentis://auth/dropbox?code=…&state=…`
  (by itself, and with an **Open Mentis** button in case the browser asks
  first). The link waits in the inbox (`Inbox.kt`; on iOS on disk,
  [`IOS.md`](./IOS.md)) until `launch-inbox.ts` takes it, and the app exchanges
  the code with the PKCE verifier it kept (`src/lib/sync/oauth-desktop.ts`).

  **If the phone closed the app meanwhile,** the link starts it again and, once a
  vault is open, `src/lib/sync/oauth-app.ts` finishes the sign-in. For that the
  attempt's `state`, vault, remote folder and start time are kept in
  `localStorage` beside the verifier, never a code or a token. Whoever finishes
  the sign-in clears that record first, so a code is exchanged once. After 10
  minutes, as long as the running app waits, the record no longer counts. Consent
  refused is forgotten without a message; a failed exchange shows one.

## What syncs

Everything in the vault except:

- anything whose name starts with a dot, at any depth (`.git`, `.obsidian`,
  `.trash`, `.DS_Store`, temp files from interrupted desktop saves) — the app
  hides these too;
- `_mentis/snapshots` — pre-edit PDF backups (heavy, per device);
- `_mentis/search-index.json` — a file older versions wrote; nothing uses it now;
- `_mentis/trash` — files sync deleted (below); each side keeps its own;
- any extra patterns in `_mentis/config.json` → `sync.excludePaths`, e.g.
  `["some/folder", "big-file.mp4"]` (an exact path, or anything under it as a
  folder). There is no Settings UI for this yet.

Excluded paths are invisible to sync in both directions; copies already on
Dropbox are left there.

Change detection reads and hashes only files whose size or modification time
changed, using hashes cached in the index.

## Deletes

Sync never deletes a file outright. A file deleted on one side is moved into
`_mentis/trash/<day>/<original path>` on the other: in the vault folder when
it was deleted on Dropbox, and in the Dropbox folder when it was deleted here.
Day folders older than a month are emptied: this device's when a vault opens,
Dropbox's on the first sync after that.

A run that would delete at least 5 files and more than 10% of the files sync
tracks asks first, not counting those just deleted or moved in the app. **Keep files** restores each one on the side it is missing
from, so a renamed or emptied Dropbox folder is filled again rather than
emptying the vault. With nobody to answer, the files are kept.

A file deleted here but edited on Dropbox since the last sync comes back
(as a local edit beats a Dropbox delete). A file on both sides that sync has
no record of — after Disconnect, or a second device using the same folder —
is compared by content: the same, it is just recorded; different, this
device's version stays and Dropbox's is kept as a conflict copy.

A drawing is several files, and they stay or go together. Drawn on, on one
side, since it was deleted on the other: the whole drawing stays, on both. A
layer file goes only when no drawing left here shows it, counting those in
folders kept out of sync; while a `.canvas` file here is damaged, none go. A
drawing renamed on one side and drawn on on the other keeps the new name and gets the strokes
(`SyncManager.drawingsStaying`, `bringBackDrawings`,
`tests/sync-canvas-conflict.test.ts`).

## Settings

`_mentis/config.json` syncs like any file, and holds the vault's settings and stars.
Brought from another device, it is used at once (`lib/vault/pulled-config.ts`): every
save here writes the whole file, so one made from the older settings would undo the
others. The vault's name and its sync section change when the run is over, since sync
starts again with them. With Settings open, only what was edited there stays. A
`config.json` that cannot be read changes nothing.

Everything here that changes a setting or a star calls `changeConfig`
(`lib/vault/change-config.ts`). It writes one save at a time, each with the settings in
use by then, so a save already waiting when a pull lands does not bring the older ones back.

## Names that differ only in case

Dropbox has one file for `todo.md` and `Todo.md`, and keeps the name it was
first given. Sync therefore matches files ignoring case and calls each one by
its name here (`lib/sync/local-names.ts`): a file or folder renamed only in
case goes on syncing under its new name, and the other devices and Dropbox keep
theirs. Two files here whose names differ only in case cannot both be on
Dropbox: the one saved last is, the other's text is kept in a conflict copy,
and neither file is deleted here (`tests/sync-case-rename.test.ts`).

## A file that is open here

A file Dropbox changed is shown in its open editor as soon as it is written
here, and an editor writes its file only when it holds edits of its own, so
closing one never puts an older version back. If the editor has edits it has
not saved yet, or saves while the file is being brought in, both versions stay:
one in the file, the other in a conflict copy (`SyncManager.pullFile`,
`lib/notes/unsaved-edits.ts`, `tests/sync-conflict-copies.test.ts`,
`tests/e2e/41-written-elsewhere.spec.ts`).

## A file changed on another device since the last check

Dropbox is checked every 30 seconds. An upload names the version it replaces
(Dropbox's `rev`, kept in the manifest), or says the file is new, and Dropbox
refuses it when the file has moved on. Dropbox is then checked at once: the
edit saved here stays, and the other device's goes to a conflict copy
(`SyncManager.refused`, `tests/sync-newer-edit.test.ts`). A drawing is settled
as below.

## Sending what changed here

Every change made in the app passes through one place (`lib/fs/track.ts`), and
sync hears of it there; its own changes go through `quiet`, which it does not
hear. A file is sent once its changes have paused for 5 seconds, or at once when
the app is hidden; a note or PDF goes up as it is saved. After a delete, a
rename or a move, a full sync works out what goes to the trash on Dropbox. One
that was made in the app needs no second question (see Deletes). What could not
be sent is tried again at the next check. A change made outside the app, or just
before the vault is closed, waits for the next full sync, when the vault opens
(`SyncManager.changedHere`, `tests/sync-send-changes.test.ts`).

For a drawing, Dropbox is checked first, then only the files that changed go
up: the layers, then the `.canvas` that shows them. Deleted layer files wait for
the next full sync.

## Conflicting drawings

A drawing is its `.canvas` file plus one PNG per layer under
`_mentis/_drawings/<assetId>/`, and sync moves each file on its own. When both
sides changed any of a drawing's files, the losing side is saved whole before
any of them is transferred: `Drawing (conflict <date>).canvas` with a new
asset id, and every layer PNG copied under that id. The same side stays for all
of its conflicting files, whatever the time of each. One toast per drawing; no
per-layer copies, which the orphan reaper would delete. An open drawing writes
all its layers back when it saves, so one with unsaved strokes, or drawn on
while its files are being brought in, counts as changed whichever of its files
Dropbox changed, and the copy is Dropbox's version. Older canvases (pixels
beside the file, no asset id) get the ordinary per-file copy
(`lib/sync/canvas-conflict.ts`, `tests/sync-canvas-conflict.test.ts`).

## Known gaps

- Nothing lists past conflicts; look for `(conflict …)` files
  (`LAUNCH_DEFERRALS.md`, S7).
- Dropbox only; Marrow Sync (end-to-end encrypted) is on the roadmap.
