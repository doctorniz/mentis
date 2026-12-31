/**
 * Hands-on QA checklist content, served by `pnpm qa`
 * (scripts/qa-checklist-server.mjs).
 *
 * Curated from docs/LAUNCH_DEFERRALS.md's manual-verification queue plus
 * the 2026-07 hardening work. Item ids are STABLE KEYS for saved state
 * (.qa-checklist-state.json) — edit titles/steps freely, but rename an
 * id only if you accept losing its recorded status.
 */

export const checklist = {
  updated: '2026-11-22',
  sections: [
    /* ---------------------------- DESKTOP ---------------------------- */
    {
      id: 'canvas-selection',
      title: 'Canvas — selection & clipboard',
      device: 'desktop',
      items: [
        {
          id: 'sel-feel',
          title: 'Marquee + move feel (mouse / stylus)',
          steps: [
            'Open a .canvas, draw a few strokes, press M',
            'Drag a marquee, then drag inside it to move pixels — outline and pixels track the cursor',
            'Cursor shows "move" inside the marquee, crosshair outside',
            'Esc mid-drag returns pixels to source; Esc again clears the selection',
            'If you have a pen/tablet: repeat the move with the stylus',
          ],
        },
        {
          id: 'sel-zoom-pan',
          title: 'Move under zoom + pan',
          steps: [
            'Zoom to ~150% and pan the canvas',
            'Marquee + move a stroke — pixels land exactly where dropped, no drift',
            'Zoom while a selection exists — the outline stays 1px and aligned',
          ],
        },
        {
          id: 'sel-clipboard',
          title: 'Delete / copy / cut / paste / nudge',
          steps: [
            'Select a region: Delete erases it; Ctrl+Z brings it back',
            'Ctrl+A selects all; Ctrl+X empties the layer; Ctrl+V restores at the same spot',
            'Paste is selected immediately — drag it somewhere else',
            'Arrow keys nudge 1px, Shift+arrows 10px; hold a key — motion stays smooth; one Ctrl+Z undoes the whole burst',
            'Nudge then immediately switch tabs (<0.5s): the un-committed burst rolls back by design',
          ],
        },
        {
          id: 'sel-constrain',
          title: 'Selection constrains painting',
          steps: [
            'Make a selection, switch to Brush — the selection persists',
            'Stroke across the edge: paint appears only inside (live preview too)',
            'Soft brush (low hardness) at the edge — clipping looks acceptable',
            'Eraser inside a selection only erases inside (a few px of soft edge at the boundary is expected)',
            'Fill inside the selection stops exactly at its edges; Fill clicked outside does nothing',
          ],
        },
      ],
    },
    {
      id: 'visible-folders',
      title: 'Thoughts, Journal & Attachments folders',
      device: 'desktop',
      items: [
        {
          id: 'visible-folders-new-vault',
          title: 'A new vault shows them in the tree',
          steps: [
            "Create a vault; capture a thought, a voice note and an image thought; open today's journal",
            'Thoughts/, Journal/ and Attachments/ are in the tree; thought files are named by time and first words',
            "The voice note's recording is in Thoughts/ beside its note; the image is in Attachments/",
            'Search finds the thought text',
          ],
        },
        {
          id: 'visible-folders-move',
          title: 'Moving the Thoughts folder',
          steps: [
            'Settings → Behaviour → Thoughts: Move to Ideas — the board shows the same thoughts, Thoughts/ is gone',
            'Move to a folder that has notes in it — refused, nothing moved',
            'With Dropbox sync on: the moved files arrive on a second device',
          ],
        },
      ],
    },
    {
      id: 'one-sidebar',
      title: 'One sidebar',
      device: 'desktop',
      items: [
        {
          id: 'one-sidebar-layout',
          title: 'The sidebar holds the views and the tree',
          steps: [
            'Search, New, the Today card, then the file tree, whose first rows are Calendar, Tasks, Thoughts and Bookmarks (Chat too once on)',
            'With Calendar showing, open a PDF, a canvas and a .kan.md from the tree — each opens in its own editor',
            'Ctrl+F opens search in the sidebar without leaving the view; Esc goes back to the tree',
            'Ctrl+1–6: Today, Chat, Calendar, Tasks, Thoughts, Bookmarks',
          ],
        },
        {
          id: 'one-sidebar-tree',
          title: 'One list: pages and folders in the tree',
          steps: [
            'A new vault: Calendar, Tasks, Thoughts, Bookmarks head the tree; none is on disk until used',
            'Each opens its page and is highlighted while open',
            'New folder opens a text box in the tree: Enter creates, Esc or an empty name cancels',
            'Rename a folder in place; a taken name shows a toast and keeps the box open; an open note in it keeps its tab',
            'Root files line up with the folders',
          ],
        },
        {
          id: 'case-only-rename',
          title: 'Case-only renames on a real disk (Windows app)',
          steps: [
            'Rename a note Plan to PLAN from the tree, then to plan from its title: Explorer shows each name',
            'Rename a folder by case only: its files are all still there',
            'A link to the note in another note still opens it',
          ],
        },
        {
          id: 'one-sidebar-search-new',
          title: 'Search bar, New › Event / Task, calendar clicks',
          steps: [
            'Type in the sidebar search: results replace the tree; X or Esc brings it back; Ctrl+F focuses it',
            'New › Task: Tasks with the add box focused. New › Event: a new event at 8:00–9:00 today',
            'Week view: a click inside an hour starts the event in that hour (lower half :30); toolbar New event and a month cell start at 8:00',
            'Move the start past the end: the end becomes an hour after the start',
            'Open an existing event: no text box is focused',
          ],
        },
        {
          id: 'one-sidebar-tabs',
          title: 'Tasks and Calendar tabs',
          steps: [
            'Tasks has All tasks and Lists; Calendar has Calendar and Reminders (missed count on the tab)',
            "A reminder's Open lands on Tasks or Calendar with the item open",
          ],
        },
      ],
    },
    {
      id: 'canvas-maintenance',
      title: 'Canvas — maintenance & regressions',
      device: 'desktop',
      items: [
        {
          id: 'cleanup-real-vault',
          title: 'Drawing-data cleanup on your real vault',
          steps: [
            'Close all canvas tabs, open Settings → Behaviour → Maintenance',
            'Click "Clean up" — note the toast count',
            'Reopen a few canvases: every layer renders (nothing live was reaped)',
            'Click again: "Nothing to clean"',
          ],
        },
        {
          id: 'eyedropper',
          title: 'Eyedropper samples the clicked pixel (regression)',
          steps: [
            'Draw strokes in 2–3 distinct colors',
            'Press I and click each stroke — the brush color matches what you clicked, not the canvas corner',
          ],
        },
        {
          id: 'multi-stroke-undo',
          title: 'Multi-stroke undo/redo (regression)',
          steps: [
            'Draw 4–5 overlapping strokes across the middle of the canvas',
            'Undo all, redo all — strokes come back exactly in place, no shifted or duplicated copies',
          ],
        },
        {
          id: 'canvas-legacy',
          title: 'Canvas general sweep',
          steps: [
            'Brush size via [ ] and slider; color via palette + hex; layer add/rename/lock/opacity/blend',
            'Merge down + flatten + clear layer, undo each',
            'Rename the .canvas inline — no errors, strokes intact after reopen',
            'Rapid tab switching — drawings persist, no blank canvas',
            'Export PNG and PDF',
          ],
        },
      ],
    },
    {
      id: 'search-s5',
      title: 'Search — DOCX & code content',
      device: 'desktop',
      items: [
        {
          id: 'search-code',
          title: 'Code file search',
          steps: [
            'Add a .ts/.py file with a distinctive identifier, save',
            'Ctrl+F (vault search): the identifier finds the file; title shows its extension',
            'camelCase terms match; "foo.bar" matches via its parts (tokenizer splits on punctuation)',
          ],
        },
        {
          id: 'search-docx',
          title: 'DOCX search',
          steps: [
            'Drop a real .docx into the vault, reload the app (index rebuilds on vault open)',
            'Search a phrase from its body — found with a highlighted snippet',
            'A very large docx (>14k chars) still matches on early content',
            'Result icons look right per type (branch=mindmap, table=sheet, etc.)',
          ],
        },
      ],
    },
    {
      id: 'chat-pdf',
      title: 'Chat — PDF thread recovery',
      device: 'desktop',
      items: [
        {
          id: 'pdf-rename-recovery',
          title: 'OS rename between sessions keeps threads (AI5)',
          steps: [
            'Open ✨ chat on a PDF (FSAPI vault), send a message',
            'Close the app/tab entirely; rename the PDF in the OS file browser',
            'Reopen the vault, open chat on the renamed PDF — the old thread reappears',
            '_mentis/_chats/index.json shows schemaVersion 2 with size/hash fields',
          ],
        },
        {
          id: 'pdf-chat-basics',
          title: 'Per-document chat basics',
          steps: [
            'Markdown note: ✨ chat mints chatAssetId into frontmatter (check Source mode)',
            'Rename the note in-app — thread survives',
            'PDF chat answers are grounded in the PDF text',
            'Esc cancels a streaming reply; thread JSON exists under _mentis/_chats/',
          ],
        },
      ],
    },
    {
      id: 'sync-dropbox',
      title: 'Sync — Dropbox pass',
      device: 'desktop',
      items: [
        {
          id: 'sync-excludes',
          title: 'Exclude patterns (S3)',
          steps: [
            'Connect a vault that previously synced snapshots; run a full sync',
            'Dropbox: NO new uploads under _mentis/snapshots/ or search-index.json',
            'Pre-existing remote snapshot copies are NOT deleted',
            'Normal notes still push and pull',
            'Add "excludePaths": ["some-folder"] to config.json sync section — that folder stays local both ways',
          ],
        },
        {
          id: 'sync-conflict-toast',
          title: 'Conflict toast (S4)',
          steps: [
            'Edit the same note on two devices/browsers between syncs',
            'Full sync: exactly one toast names the file and which version won',
            'One-sided edits sync silently (no toast)',
          ],
        },
        {
          id: 'sync-no-clobber',
          title: 'Poll no-clobber (S6)',
          steps: [
            'Go offline; edit + save a note (push fails silently)',
            'Change the same note remotely (other device)',
            'Go back online, wait for a poll: local edit survives (conflict toast decides), not silently overwritten',
            'Remote-delete a file that has unpushed local edits — the local edit survives and re-uploads',
          ],
        },
      ],
    },
    {
      id: 'organizer',
      title: 'Tasks / Calendar / Thoughts / Bookmarks',
      device: 'desktop',
      items: [
        {
          id: 'tasks',
          title: 'Tasks',
          steps: [
            'Quick-add: "!1 Fix bug #work >tomorrow" parses priority/tag/due; "every tuesday" shows the weekly chip',
            'A new task is a "- [ ]" line in Inbox.md; a checkbox typed in any note shows in Tasks',
            'By date: Overdue / Today / Next 7 days / Later / No date; By note groups under each note',
            'Detail dialog: edit due, time, priority, repeat, subtasks (Add button, or a typed one kept by Save); Open in note',
            'Tick in the note or in Tasks: the line gets done:<today>; a weekly task adds the next one above',
          ],
        },
        {
          id: 'calendar',
          title: 'Calendar',
          steps: [
            'Week view: title is month+year; header/grid lines align',
            'Create/edit/delete events; task due dates show as grey chips',
            'Month → click a day pre-fills New Event',
          ],
        },
        {
          id: 'board',
          title: 'Board',
          steps: [
            'Add/edit/delete thoughts; color picker via right-click; image card; voice note records and plays',
            'Transcribe a voice note (first run downloads Whisper); no word repeats; a second one works too',
            'Move to Vault: text→md, voice→mp3, image-only→image; opens in Vault after',
          ],
        },
        {
          id: 'bookmarks',
          title: 'Bookmarks',
          steps: [
            'Add bookmark by URL — OG title/favicon/image fetched (or degrades gracefully)',
            'Categories add/move; edit + delete via hover icons',
          ],
        },
      ],
    },
    {
      id: 'editors',
      title: 'Editors — Markdown / PDF / others',
      device: 'desktop',
      items: [
        {
          id: 'md-images',
          title: 'Markdown image resize/alt',
          steps: [
            'Click an embedded image → accent ring; drag corner handle to resize (px readout)',
            'Alt chip edits alt text; Source mode shows ![alt|400](path)',
            'Reopen: width persists; print/export uses it',
          ],
        },
        {
          id: 'pdf-suite',
          title: 'PDF quick sweep',
          steps: [
            'Highlight / draw / text / comment / sign — each persists after reload; no duplicate strokes on double-save',
            'Pages tab: reorder, extract multi-select; Add page twice appends two',
            'Per-tool colors stay separate; find-in-PDF jumps to matches',
          ],
        },
        {
          id: 'other-editors',
          title: 'Kanban / Mindmap / Spreadsheet / DOCX',
          steps: [
            'Kanban: drag cards + columns, colors, reopen intact',
            'Mindmap: Tab/Enter/F2/Delete keys, drag connect, cycle rejected with toast',
            'Spreadsheet: multi-sheet edit, switch sheets without losing edits, csv stays csv',
            'DOCX: edit + reopen; zoom follows pane width',
          ],
        },
      ],
    },
    /* ----------------------------- MOBILE ---------------------------- */
    {
      id: 'android-pass-2',
      title: 'Android test pass 2 (0.1.5)',
      device: 'mobile',
      items: [
        {
          id: 'm2-voice',
          title: 'Voice notes record at once, saved in Thoughts',
          steps: [
            "The capture bar's mic, and New › Recording, open Thoughts already recording",
            'The microphone is asked for once, on the first recording',
            'The recording is in Thoughts/ beside its note; deleting the thought deletes it',
            'On a phone, in a notebook: the voice note is a note there, its recording in Attachments/ beside it',
          ],
        },
        {
          id: 'm2-notebook-icons',
          title: 'Notebook icons',
          steps: [
            "A notebook's ⋯ › Icon: tap one, the notebook has it, also after a relaunch and a rename",
            'After a sync the desktop tree shows the same icon, and its folder menu › Icon… marks it',
            'None brings the default icon back; _config.md is never listed or found by search',
          ],
        },
        {
          id: 'm2-pinned-notebooks',
          title: 'Pinned notebooks',
          steps: [
            'Pin a notebook from its ⋯ and another from its page: under Pinned on Home, in that order, not repeated below, also after a relaunch',
            'Rename a pinned notebook here: still pinned. Rename one on another device and sync: its pin goes, no message',
            'Settings › Appearance lists the pins and × unpins; another device shows none of them',
          ],
        },
        {
          id: 'm2-phone-audit',
          title: 'Phone Calendar, Tasks and Thoughts',
          steps: [
            'Tap a task row at its right end: nothing is deleted. Its ⋯ has Edit and Delete, and Delete offers Undo; the same for a thought',
            'Event and task editors are sheets, usable with the keyboard up; Delete asks first, and Cancel there leaves the sheet open',
            'Open a list: Back returns to the lists, and again leaves Tasks',
            'The bottom bar is on Tasks, Lists and Calendar › Day, not Week or Month; the last row scrolls clear of it',
            'Light and dark: placeholders, dates, thought and event colours are readable',
          ],
        },
        {
          id: 'm2-transcribe',
          title: 'Transcription',
          steps: [
            'Say "test message testing transcription": that is the text, no word repeated',
            'A second voice note transcribes too',
          ],
        },
        {
          id: 'm2-subtasks',
          title: 'Subtasks',
          steps: [
            "In a task's details type a subtask and tap Add: it is saved under the task",
            'Type one and tap Save without Add: it is saved too',
            "A task due today shows its subtasks under it in Today's Due list",
          ],
        },
        {
          id: 'm2-sync-folder',
          title: 'Sync folder name',
          steps: [
            'Settings › Sync shows /Apps/Mentis/<folder name>, not primary%3A…',
            'Sync writes to that folder in Dropbox (delete the old encoded one by hand)',
          ],
        },
        {
          id: 'm2-open-to',
          title: 'Open to',
          steps: [
            'Relaunch: the app opens on the Notes tree',
            'Settings › Behaviour › Open to: Today, New note, Last file opened, Calendar, Tasks, Chat — each is where a relaunch lands',
            'The desktop sharing the vault keeps its own choice',
            'A new vault: tap a file in the tree, that file opens (not the first tutorial)',
          ],
        },
        {
          id: 'm2-calendar',
          title: 'Events',
          steps: [
            'Open an existing event: the keyboard stays down',
            'Move the start past the end: the end becomes an hour after; 23:30 gives 00:30 the next day',
          ],
        },
        {
          id: 'm2-pdf',
          title: 'PDF on a phone',
          steps: [
            'A PDF opens fitted to the screen width',
            'A finger pans up, down and sideways; two fingers resize',
            'Draw and Highlight still draw with a finger',
          ],
        },
        {
          id: 'm2-tree',
          title: 'Tree alignment',
          steps: ['Root files line up with the folders and with Calendar, Tasks and Thoughts'],
        },
      ],
    },
    {
      id: 'mobile-canvas',
      title: 'Canvas touch',
      device: 'mobile',
      items: [
        {
          id: 'm-pinch',
          title: 'Pinch-zoom & two-finger pan',
          steps: [
            'Open a canvas; pinch to zoom at the pinch point; two-finger drag pans',
            'Start a one-finger stroke, land a second finger: the stroke aborts cleanly, no paint blob',
            'Draw after the gesture ends — works immediately',
          ],
        },
        {
          id: 'm-selection',
          title: 'Selection by touch',
          steps: [
            'Select tool: drag a marquee by finger, then drag inside to move pixels',
            'Two-finger gesture mid-move aborts it (pixels return)',
          ],
        },
        {
          id: 'm-canvas-layout',
          title: 'Canvas layout on narrow screens',
          steps: [
            'Drawing area has visible height, neutral backdrop',
            'Switch away and back: strokes repaint (not blank white)',
          ],
        },
      ],
    },
    {
      id: 'mobile-nav',
      title: 'Navigation & drawers',
      device: 'mobile',
      items: [
        {
          id: 'm-drawers',
          title: 'Home, bottom bar + section drawers',
          steps: [
            'Home: tiles open Calendar, Tasks and Thoughts; the vault menu has the rest',
            'Settings › Appearance swaps the three tiles',
            'The Mentis button opens a sheet that saves; Ask is greyed out with no AI provider',
            'In a notebook, a photo and a voice note are notes there; ⋯ makes a canvas, kanban, mindmap…',
            'On Thoughts the bar has Photo, Voice note, New thought and Mentis; all save to Thoughts',
            'Folders show as notebooks; a file opens in the editor, and back returns to its notebook',
            "Task lists / bookmark categories / chat threads open as drawers with the section's own icon",
            'Escape / scrim tap closes; focus stays trapped while open',
          ],
        },
        {
          id: 'm-calendar',
          title: 'Calendar on mobile',
          steps: [
            'Defaults to day view',
            'Week grid pans horizontally instead of crushing columns',
            'Toolbar wraps without overlapping',
          ],
        },
        {
          id: 'm-safe-area',
          title: 'Safe areas & feel',
          steps: [
            'No content under notch/home indicator in PWA/standalone',
            'Drawer swipe/scroll feels right; no accidental body scroll behind overlays',
          ],
        },
      ],
    },
    {
      id: 'mobile-misc',
      title: 'Mobile misc',
      device: 'mobile',
      items: [
        {
          id: 'm-docx-doubletap',
          title: 'DOCX double-tap word select',
          steps: ['Open a .docx, double-tap a word — it selects (synthetic dblclick path)'],
        },
        {
          id: 'm-pwa',
          title: 'PWA / offline smoke',
          steps: [
            'Install/standalone launch works; icon correct',
            'Airplane mode: app shell loads, vault opens, notes editable',
          ],
        },
      ],
    },
  ],

  /* -------------------------- FUTURE WORKS -------------------------- */
  futureWorks: [
    {
      id: 'f-hsl',
      title: 'Canvas HSL blend modes (BUG-16)',
      note: 'hue/saturation/color/luminosity currently fall back to normal; needs a Pixi filter pass.',
    },
    {
      id: 'f-embed-rag',
      title: 'Embeddings RAG (AI1)',
      note: 'Transformers.js + local vector store; better paraphrase recall at ~100MB model cost.',
    },
    {
      id: 'f-ocr',
      title: 'Canvas OCR for search/RAG (AI2)',
      note: 'Drawings are only indexed by title today.',
    },
    {
      id: 'f-tools',
      title: 'Chat tool-calling / writes (AI4)',
      note: 'Both chat surfaces are read-only; agents deferred until vault chat UX settles.',
    },
    {
      id: 'f-mobile-export',
      title: 'Mobile export (X1)',
      note: 'RN/Capacitor wrapper; keep web architecture compatible.',
    },
    {
      id: 'f-image-tools',
      title: 'Image editing tools (T2)',
      note: 'Photoshop-like image tooling; roadmap only.',
    },
    {
      id: 'f-conflict-ui',
      title: 'Sync conflict details UI',
      note: 'Conflict toast exists; a history/details surface does not.',
    },
    {
      id: 'f-snapshot-reaper',
      title: 'Snapshot reaper',
      note: '_mentis/snapshots/ grows unbounded; needs age/size policy (deliberately NOT part of drawing cleanup).',
    },
    {
      id: 'f-canvas-expand',
      title: 'Canvas left/up expansion',
      note: 'Auto-expand only grows right/down; left/up needs pixel offsetting.',
    },
    {
      id: 'f-e2e-flakes',
      title: 'E2E flake hardening',
      note: 'Baseline single-retry flakes under CI parallel load (e.g. 05-canvas 5.2.8); a dedicated pass could remove retries.',
    },
  ],
}
