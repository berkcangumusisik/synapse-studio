<div align="center">

# Synapse Studio

**A local desktop studio where Claude Code and OpenAI Codex work on your repositories together, with you in charge.**

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)
![Electron](https://img.shields.io/badge/Electron-45-47848f)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

**English** · [Türkçe](README.tr.md)

[Features](#features) · [Demo](#demo) · [Quick start](#quick-start) · [How it works](#how-a-task-runs) · [Architecture](#architecture) · [Contributing](#contributing)

![Synapse Studio](docs/media/banner.svg)

</div>

Synapse Studio is a VS Code-style workbench for one developer. You describe a task; Claude Code plans it,
you approve, Claude builds on a fresh branch, Codex reviews, Synapse runs your tests and shows the evidence.
Everything runs on your machine with the official CLIs you already use, on your own subscriptions.

<p align="center"><img src="docs/screenshots/workbench-dark.png" alt="Synapse Studio workbench" width="100%"></p>

> **Status:** early, usable, moving fast. macOS on Apple Silicon is the primary target; Windows and Linux
> builds exist but are less tested. Feedback and pull requests are very welcome.

## Features

**Write code**
- VS Code's own editor (Monaco) with Dark+ and Light+ colours, tabs, find, multiple cursors and a minimap. Unsaved text
  survives a restart, and saving never overwrites newer changes on disk.
- `⌘P` goes to a file, `⇧⌘P` opens the commands, `⌘J` opens a real terminal in your repository.
- Select code and press `⌘K` to have it changed, or `⌘L` to talk about it. The proposed edit opens in the editor, side by
  side, with accept and reject.
- Go back to before any chat message: files Claude changed are put back, files you changed since are left alone.
- Comment on changed lines and send all comments at once. Type `@` for files; messages sent while Claude works wait in line.

**Work with agents**
- Chat with one developer directly, as in Claude Code: every edit shows its diff and waits for your yes. Switch the chat
  to accept edits or to read-only plan mode, and ask Codex to review the result.
- A team of specialists: frontend, backend, mobile and tests. When a plan splits into parts that share no file, up to
  four Claude sessions work in parallel, each on its own files.
- Plan → approve → implement → cross review → tests, with every step visible in a Claude Code-style transcript.
- Strategies: cross review (Claude builds, Codex reviews), swapped roles, arena (two plans), debate and consensus.
- Intents from a `/` menu (ask, explore, plan, build, debug, review, translate, project health…), presets
  (Eco, Balanced, Quality) and 16 role profiles (architect, frontend, security review…).

**A real workbench**
- Activity bar, explorer with repositories, files and tasks, editor with VS Code syntax colours and Seti file icons,
  status bar with branch, task state and live usage limits.
- Connect repositories from a local folder or straight from your GitHub account (through your own `gh` CLI).
- Six dark palettes (Black, Modern, Cursor style, Classic, Warm, Midnight) and a light theme; Turkish and English UI.

**See what you build**
- Sandboxed web previews at device sizes, side by side in two locales, light/dark, visual regression.
- Real iOS Simulators and Android Emulators listed from your SDKs, booted on request and shown live;
  your dev server opens inside them.
- Expo, React Native and Flutter projects open as their own app on the simulator or emulator, connected to the Metro you
  already run. If the app is not installed yet, one click builds it in your terminal.
- **Edit on screen:** mark a place on the simulator, emulator or web preview and write what should change. Claude gets
  the marked picture, finds the file and asks before editing it.
- When your mobile app crashes, the error appears next to the device with its place in your code. One click has it fixed, with
  your permission for every edit. Logs stay on your computer; only the error you choose is sent.
- Three AI-generated prototypes (A, B, C) to compare, annotate, combine into D and turn into a task.
- Screen recording of previews and devices to H.264 MP4; exports to PNG, PDF and offline HTML with a
  privacy scan before saving.

**Know your project**
- Find in files as you type, rules for the agents, a project map (symbols, routes, schemas, imports) and a localization
  audit; every result opens in the editor.
- A pixel-art office where the whole team walks between desks as real task events happen.

## Demo

![Synapse Studio demo](docs/media/demo.gif)

[Watch as MP4](docs/media/demo.mp4). More screens:

| Plan approval | Changes |
|---|---|
| ![Plan](docs/screenshots/plan.png) | ![Changes](docs/screenshots/changes.png) |
| **Change selected code** | **Review in the editor** |
| ![Ask](docs/screenshots/ask.png) | ![Review](docs/screenshots/chat.png) |
| **Terminal** | **Office** |
| ![Terminal](docs/screenshots/terminal.png) | ![Office](docs/screenshots/office.png) |
| **Preview** | **Prototypes** |
| ![Preview](docs/screenshots/preview.png) | ![Prototypes](docs/screenshots/prototypes.png) |
| **Project** | **Editor** |
| ![Project](docs/screenshots/project.png) | ![Editor](docs/screenshots/editor.png) |

## Principles

- **Local and single user.** No accounts, no sync, no telemetry. Data stays under your OS user.
- **Nothing changes without your approval.** Synapse never commits, pushes, stashes or resets in your repositories.
- **Your own sign-in.** Synapse runs the official `claude` and `codex` CLIs. It never reads, stores or forwards
  their credentials, and agents get a minimal environment with no API keys.
- **No paid usage.** Agents run only on included subscriptions (claude.ai sign-in, ChatGPT sign-in). API keys and
  cloud providers are refused; an agent stops at 95% of a limit or when overage or credits are reported.
- **Scoped agents.** Writes are allowed only inside the selected repositories (never `.git` or `.env`), shell
  commands from agents are blocked, and repository settings files cannot add hooks. The terminal is your own shell;
  agents cannot reach it.

## Quick start

Requirements: Node.js 22.13+, git, and at least one of
[Claude Code](https://docs.anthropic.com/en/docs/claude-code) or [Codex CLI](https://github.com/openai/codex),
signed in with a subscription. Optional: `gh` (GitHub), `ffmpeg` (MP4 export), Xcode and Android SDK (devices).

```bash
git clone https://github.com/berkcangumusisik/synapse-studio.git
cd synapse-studio
npm install
npm run dev
```

On first launch pick a language, connect a repository and describe a task in the chat panel.
`⌘P` goes to a file, `⇧⌘P` opens the commands, `⌘K` edits the selection, `⌘L` jumps to chat, `/` picks a mode.

To build installers: `npm run package` (unsigned unless you add your own signing identity).

## How a task runs

1. You describe a task. Synapse shows the exact context packet: folders, prompt, reply language, billing source.
2. Claude plans in read-only plan mode. You approve, ask for changes, keep the plan only, or cancel.
3. Each repository is preflighted, then a `synapse/…` branch is created.
4. Claude implements. A `PreToolUse` hook answered over stdio allows writes only inside the selected repositories.
5. Codex reviews the diff read-only and returns structured findings; serious ones go back to Claude (two rounds at most).
6. Synapse runs each repository's test command and shows the output. The changes stay uncommitted for you to review.

If a person or another program edits a file the agents are using, the task pauses; nothing is overwritten.
If the app quits mid-task, the task waits for **Resume** on the same branch.

## Architecture

```
┌─────────────── Electron main ────────────────┐      ┌──── core (utility process) ────┐
│ window, menu, security, previews, devices,   │◄────►│ SQLite store, task engine,     │
│ recorder, exporter, GitHub (gh), IPC broker  │ IPC  │ agent adapters, git, index,    │
└──────────────────────▲───────────────────────┘      │ memory, prototypes, dev servers│
                       │ typed, allowlisted preload    └───────────▲───────────────────┘
┌──────────────────────┴───────────────────────┐                  │ stdio only
│ renderer (React): workbench, chat, views     │       claude -p (stream-json) · codex app-server
└──────────────────────────────────────────────┘
```

| Folder | What lives there |
|---|---|
| `src/main` | Electron main process: window, menu, security baseline, previews, devices, recorder, exports, GitHub |
| `src/core` | Utility process: `node:sqlite` store, task engine, Claude/Codex adapters, git, index, memory |
| `src/preload` | The renderer's only bridge: a typed, allowlisted API |
| `src/renderer` | React UI: workbench, chat panel, views, office |
| `src/shared` | Types and translations shared by every process |
| `tests` | Unit (Vitest), end-to-end (Playwright + Electron), fake CLIs, opt-in real smoke and device tests |

Agents talk only over stdio; there are no network listeners. Previews load only loopback URLs or app-owned folders.

## Development

```bash
npm run dev          # app with hot reload
npm run typecheck    # TypeScript for every process
npm test             # unit tests
npm run test:e2e     # builds, then Electron end-to-end tests (fake agents, invisible windows)
npm run check:i18n   # Turkish and English must match in keys and placeholders
npm run demo:record  # re-records the README demo video and screenshots
```

Tests never reach a real agent: fake `claude` and `codex` executables in `tests/fakes` sit on a sealed `PATH`,
and every test uses a throwaway data folder (`SYNAPSE_USER_DATA`). Opt-in checks that use real tools:
`npm run smoke:real` (a little of your subscription) and `npm run test:devices` (boots a simulator and an emulator).

## Contributing

Contributions of every size are welcome: bug reports, translations, docs, new views, new agent adapters.

- Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, project rules and how to add a feature.
- Look for issues labelled `good first issue` or `help wanted`, or open one to discuss an idea first.
- Please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security issues privately, see [SECURITY.md](SECURITY.md).

Ideas on the roadmap: inline comments on diffs, budget and timeout controls, a full editor (CodeMirror), xterm.js
terminal, Tree-sitter based project map, more agent CLIs (Gemini, Cursor), signed builds, better Windows/Linux support.

## Privacy

Everything is stored under your operating-system user account. Anyone who can sign in to that account can read
these files; local storage does not isolate people sharing an account.

## License

[Apache License 2.0](LICENSE). Third-party notices are in [NOTICE](NOTICE).

Claude is a trademark of Anthropic; OpenAI, ChatGPT and Codex are trademarks of OpenAI; GitHub is a trademark of
GitHub, Inc. Their marks appear only to identify the tools Synapse works with. This project is independent and not
affiliated with or endorsed by them.

