<div align="center">

<img src="public/icon.svg" alt="Mentis" width="96" height="96" />

# Mentis

**A local-first personal knowledge system.**

Notes, PDFs, drawings, tasks, a calendar and a journal, kept as ordinary files
in a folder you choose.

[![License: BSL 1.1](https://img.shields.io/badge/license-BSL%201.1-blue)](./LICENSE)
![Platforms](https://img.shields.io/badge/platforms-Web%20%C2%B7%20Windows%20%C2%B7%20macOS%20%C2%B7%20Linux%20%C2%B7%20Android%20%C2%B7%20iOS-informational)
![Built with Tauri 2](https://img.shields.io/badge/built%20with-Tauri%202-24C8DB)
![React 19](https://img.shields.io/badge/React-19-61DAFB)

_An app by Marrow Group._

</div>

---

## Overview

Mentis keeps everything you write in plain files: Markdown, PDF, images and a
few simple text formats. It has no database of record, needs no account and
does not depend on the cloud. Open the same folder in another editor, back it
up however you like, or delete the app: your work stays readable.

The same app runs in the browser, on Windows, macOS and Linux, on Android, and
on iPhone and iPad.

### Principles

- **Your files are the source of truth.** The search index is derived from
  them and can be rebuilt at any time; deleting it loses nothing.
- **Nothing loads until it is needed.** Opening a note does not load the PDF
  engine, the drawing canvas or the spreadsheet viewer.
- **Fast on every device.** CI fails a build that exceeds its size budget, and
  measures startup, note-opening and search times against their targets.
- **Private by default.** AI is off until you switch it on, uses keys or
  servers you provide, and changes a file only when you apply what it suggests.

## Features

| Area                   | What you get                                                                                                                                                                                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Notes**              | WYSIWYG Markdown with a source mode, wiki-links that follow renames, backlinks, slash commands, tables, KaTeX, templates and image embeds. Selecting text offers bold, italic, underline, heading and link; everything else is under `/`.                  |
| **PDFs**               | Annotate, highlight, draw, sign, comment and fill forms; reorder, insert, merge and extract pages. Edits are written into the PDF itself, with a snapshot taken before the first edit.                                                                     |
| **Drawing**            | Layered raster canvas (PixiJS/WebGL) with pressure- and tilt-sensitive brushes, a pressure curve, tapered stroke ends, eraser, fill, eyedropper, selection, blend modes, and PNG/PDF export.                                                               |
| **More file types**    | Mindmaps (`.map.md`), kanban boards (`.kan.md`), Marp slides (`.slides.md`), lists (`.list.md`) and saved chats (`.chat.md`). View Word, PowerPoint and spreadsheets; convert Word to Markdown and PowerPoint to slides; edit code and plain text.     |
| **Capture**            | Type anything and it lands in Thoughts; `/task`, `/cal`, `/journal`, `/bookmark` and others send it elsewhere, with natural-language dates. A global hotkey on desktop; share sheet, shortcuts, a widget and a Quick Settings tile on Android.            |
| **Tasks and calendar** | Tasks are checkboxes in any note (`- [ ] Call the bank >friday 09:00 !2`), grouped by date or by note. Lists, a calendar with repeating events (one note per event in `Calendar/`), reminders with Snooze and Done, and a daily journal with due tasks. |
| **Search and graph**   | Full-text search across every file type and a wiki-link graph, both served from an on-disk index rebuilt from your files.                                                                                                                                 |
| **AI chat** (opt-in)   | Ask about the open document or the whole vault, with cited sources. Bring your own key (Anthropic, OpenAI, OpenRouter, Gemini) or run Ollama or llama.cpp on your machine or network. Vault chat can propose changes to notes; you apply them.            |
| **Sync** (optional)    | Dropbox, with change detection. A conflict keeps both versions.                                                                                                                                                                                            |

## Platforms

| Platform    | Where your files live                                          | Build                                    |
| ----------- | -------------------------------------------------------------- | ---------------------------------------- |
| **Web**     | The browser's private storage, or a folder you pick (Chromium) | `pnpm build` → static `out/`             |
| **Windows** | Any folder on disk                                             | `pnpm tauri:build`                       |
| **macOS**   | Any folder on disk                                             | `pnpm tauri:build` (on a Mac)            |
| **Linux**   | Any folder on disk                                             | `pnpm tauri:build` (on Linux)            |
| **Android** | A folder you pick (e.g. in Documents)                          | See [`docs/ANDROID.md`](docs/ANDROID.md) |
| **iOS**     | The app's folder in Files, or a folder you pick                | See [`docs/IOS.md`](docs/IOS.md)         |

## Getting started

### Prerequisites

- [Node.js](https://nodejs.org/) 22
- [pnpm](https://pnpm.io/) (any version; it switches to the pinned pnpm 10)
- For the native apps: the [Tauri prerequisites](https://tauri.app/start/prerequisites/)
  (Rust; for Android also the SDK, NDK 28 or later and a JDK)

### Develop

```bash
pnpm install
pnpm dev            # web app with hot reload
pnpm tauri:dev      # desktop app
```

### Check and build

```bash
pnpm typecheck && pnpm lint && pnpm test:run
pnpm build && pnpm budgets
CI=1 pnpm exec playwright test   # end-to-end, against the production build
```

### Dropbox sync (optional)

Set `NEXT_PUBLIC_DROPBOX_CLIENT_ID` in `.env.local`, then connect under
**Settings › Sync**. See [`docs/CLOUD_SYNC.md`](docs/CLOUD_SYNC.md).

## Documentation

| Document                                     | What it covers                                                  |
| -------------------------------------------- | --------------------------------------------------------------- |
| [CLAUDE.md](CLAUDE.md)                       | Principles, settled decisions, budgets, working agreement       |
| [Architecture](docs/ARCHITECTURE.md)         | How the code is put together: shells, registries, index, files  |
| [Product](docs/PRD.md)                       | What Mentis is for, what it does, what it deliberately does not |
| [Tech stack](docs/TECH_STACK.md)             | Libraries and why                                               |
| [Conventions](docs/CONVENTIONS.md)           | Code style, naming, Git                                         |
| [Android](docs/ANDROID.md)                   | The phone app: vaults, reminders, touch, pen, releasing         |
| [iOS](docs/IOS.md)                           | iPhone and iPad: vaults, reminders, building on a Mac           |
| [PDF workflow](docs/PDF_WORKFLOW.md)         | How PDF editing behaves                                         |
| [Cloud sync](docs/CLOUD_SYNC.md)             | Dropbox setup and behaviour                                     |
| [Deployment](docs/DEPLOYMENT.md)             | Hosting the web build                                           |
| [Launch deferrals](docs/LAUNCH_DEFERRALS.md) | Open issues and the manual verification queue                   |
| [Risks](docs/RISKS.md)                       | Risks and mitigations                                           |
| [Archive](docs/archive/README.md)            | Historical plans and reports                                    |

## Roadmap

**Shipped:** the web app; the desktop app for Windows, macOS and Linux (tray,
capture hotkey, reminders); the Android app (picked-folder vaults, touch UI, share and quick
capture, reminders, pen).

**Next:**

- **Google Play release** of the Android app (the pipeline is in place).
- **iOS:** vaults, Dropbox sync, reminders, shares, Siri shortcuts and a capture
  widget on iPhone and iPad; TestFlight releases are next.
- **Per-folder settings:** `_config.md`, inherited down the tree.
- **OCR** for scanned PDFs.
- **Marrow Sync:** an optional end-to-end encrypted sync service.

**Out of scope:** a third-party plugin system, agentic AI that edits files,
and anything clinical or patient-related.

## AI assistance

Mentis is developed with AI-assisted tooling. Maintainers at Marrow Group
review and integrate changes, but generated material can contain mistakes. You
are responsible for validating behaviour, security, privacy and licensing for
your use.

## License

Mentis is licensed under the [Business Source License 1.1](./LICENSE).

- **Licensor:** Marrow Group
- **Licensed Work:** Mentis
- **Additional Use Grant:** production use is permitted
- **Change Date:** 2030-04-09, when that version becomes available under MPL 2.0

BSL is not an OSI-approved open-source licence before the Change Date; read
[`LICENSE`](./LICENSE) for the full terms. Third-party packages keep their own
licences.
