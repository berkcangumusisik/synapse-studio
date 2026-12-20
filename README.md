# Synapse Studio

A local desktop studio that lets one developer plan, approve and review work done by
Claude Code and OpenAI Codex CLI on their own repositories.

> Status: early development (milestone M7: modes and roles, localization audit, visual regression, project map, office, packaging).

## Principles

- **Single local user.** No accounts, sync, telemetry or remote dashboard. Data stays on this computer.
- **Nothing happens without approval.** Plans are reviewed before any file changes; commits, pushes
  and pull requests need separate permission.
- **Your own sign-in.** Synapse runs the official, unmodified `claude` and `codex` CLIs you installed
  and signed in to. It never reads, stores or forwards their credentials.
- **Türkçe and English** throughout the interface, chosen on first launch and switchable at any time.
- **No paid usage.** Agents run only when the CLI reports an included subscription (Claude `claude.ai`
  sign-in, Codex ChatGPT sign-in). API keys and cloud providers are refused, and an agent is stopped
  at 95% of a limit or as soon as paid overage or credits are reported. For a hard guarantee, also
  turn off extra usage and credits in your provider accounts.

## Requirements

- macOS on Apple Silicon (first target; Windows and Linux later)
- Node.js 22.13 or newer
- For agent features (from M2): Claude Code CLI and/or Codex CLI, signed in

## Development

```bash
npm install
npm run dev          # start the app with hot reload (dev server bound to 127.0.0.1)
npm run typecheck
npm test             # unit tests (Vitest)
npm run test:e2e     # builds, then runs Electron end-to-end tests (Playwright)
```

Point the app at a throwaway data folder with `SYNAPSE_USER_DATA=/path/to/folder`.
Tests always do this, so they never touch your real data.

Automated tests never reach a real agent: they put fake `claude` and `codex` executables
(`tests/fakes`) on a sealed `PATH`. To check the real CLIs on a throwaway repository, run the opt-in
smoke test, which uses a little of your subscription and refuses to start on any other billing source:

```bash
npm run smoke:real
```

## How a task runs

1. You describe a task; Synapse shows the context packet (folders, prompt, reply language, billing).
2. Claude plans in read-only plan mode. You choose Plan only, Approve implementation, revise or cancel.
3. On approval every selected repository is preflighted (no merge/rebase in progress, no detached HEAD,
   base exists, uncommitted edits only on the base commit). Then a `synapse/…` branch is created in each.
4. Claude implements. A `PreToolUse` hook answered over the CLI's stdio allows writes only inside the
   selected repositories (never `.git` or `.env`); shell commands are blocked.
5. Codex reviews the diff read-only and returns structured findings. Critical/major findings go back to
   Claude, at most two rounds; then you decide.
6. Synapse runs each repository's test command and shows the evidence. It never commits or pushes.

### Parallel work, protection and resume

- One checkout holds one branch, so parallelism happens **inside a task**: when the plan splits into two
  workstreams that share no file, two Claude sessions (forked from the plan session, so no history is
  resent) work at the same time on the task branch, each allowed to write only its own paths. Package
  manifests and lockfiles have one owner. Tasks that need another branch in the same repository wait.
- Agent sessions load **no settings files** (`--setting-sources ""`): a repository's `.claude/settings.json`
  cannot add hooks or pre-approve tools.
- Every allowed write is checked against what Synapse last saw. If a person or another program changes a
  file the agents work on, the task pauses and agents may no longer write that file. Nothing is overwritten.
- If the app quits mid-task, the task waits for **Resume**, which continues on the same branch.

### Previews and prototypes

- **Dev server previews** start only on request from the repository's dev command, open only loopback URLs
  and stop with their whole process group. Previews are sandboxed native views: only `127.0.0.1`/`localhost`
  or the app's own prototypes folder can load; every other request (CDNs, analytics, live APIs) is cancelled.
- Device presets (phone, Android, 360 px, tablet, desktop), portrait/landscape, light/dark scheme, and a
  **target locale** per preview (navigator language and Accept-Language), offered from the project's own
  translation files. Two previews can run side by side in different locales. Changing the target locale asks
  before reloading the preview; changing the studio language never touches it. Screenshots save as PNG.
- **Three prototypes**: each variant (A, B, C) gets its own provider, model and design direction and is
  generated with mock data into an app-owned sandbox folder, never a repository, with no external URLs.
  Compare side by side, take notes, regenerate one, combine chosen parts into D, choose one and turn it into
  a normal task.

### Exports and document previews

- Export only what you select: prototype screens and report sections of tasks (plan, review findings, test
  results, changed file names). Conversations, agent messages, terminal output, usage, account details,
  absolute paths, memory and private notes are never read for an export.
- Formats: **PNG** for one screen (with crop and black-box redaction), **PDF** for plans and comparisons
  (narrow single column for phones, one concept per page, PDF metadata replaced), **offline HTML demo**
  for interactions (prototype embedded in a sandboxed frame, external links removed, network blocked by
  CSP; the file includes the prototype's own client code). The export language is separate from the UI
  language and never translates text inside screenshots.
- A final preview shows the exact file, its format, language and size. Visible text is checked for emails,
  phone numbers, card numbers, secrets/keys and local paths; secrets and paths are redacted by default.
  Text inside images cannot be checked automatically. Files are saved only where you choose; there is no
  send button and nothing is uploaded. Drafts are deleted after saving or discarding.
- **Documents**: open a PDF, Markdown, HTML or text file to view it at phone, tablet or desktop width,
  portrait or landscape, with pinch zoom, the PDF viewer's page navigation and a full-screen presentation
  mode. A copy is kept in the app's own folder; Markdown tables are reflowed into labelled rows.

### Recording and devices

- Record a web preview, a prototype, a document view or two previews side by side. Only the previews'
  own frames are captured, never the desktop or other windows; the boundary is shown before starting.
  Pause/resume, elapsed time, playback, trim, optional device frame and touch indicators; audio is off.
  Output is H.264 MP4 made with your own ffmpeg (Synapse does not ship or install it).
- **Real iOS Simulators and Android Emulators**: listed from the installed SDKs, booted only on request,
  shown live inside Synapse. Android takes taps, swipes, text and Back/Home from the app; iOS has no
  supported input API, so its Simulator window opens for interaction. Per-device language (asks before
  restarting the device UI) and device-screen recording (pause = segments). Synapse shuts down only the
  devices it started. `npm run test:devices` runs the opt-in real-device test.

### Modes, roles and checks

- Type `/` in the composer to pick an **intent** (ask, explore, research, plan, build, debug, review, translate,
  project health…). Answer intents end with an answer and write nothing; Review reviews your working tree.
- **Strategies**: cross review (Claude builds, Codex reviews), swapped, arena (two plans), debate (plans and
  critiques) and consensus (merged plan); pick any plan before approving.
- **Presets** Eco, Balanced and Quality set models, effort and correction rounds. **Role profiles**
  (architect, frontend, l10n, security review…) add instructions, expected output and done criteria.
- **Localization audit** of the target project, without a model: missing/extra keys, placeholders, plurals,
  hard-coded strings, Turkish casing, date/currency formatting, RTL; JSON, YAML, ARB, Android, iOS, RESX.
- **Visual regression** on previews (baseline and pixel diff), a **project map** (symbols, routes, schemas,
  tests, tokens, packages, import graph) and a lightweight **virtual office** driven only by real events.

### Releases

`npm run package` builds a macOS dmg/zip (Apple Silicon), a Windows installer and a Linux AppImage with
electron-builder. Builds are unsigned unless you add your own signing identity. `npm run release:check`
and `npm run license:check` must pass before publishing. See [CONTRIBUTING.md](CONTRIBUTING.md).

### Local project intelligence

- Each repository is indexed locally (SQLite FTS5) from `git ls-files`, so ignore rules apply. `.env` files,
  keys, certificates, binaries and files over 512 KB are never indexed. Updates are incremental.
- The index suggests relevant file paths for a new task; they appear in the context packet.
- Memory (preferences, repository conventions, decisions, task summaries) is local, editable, pinnable,
  deletable and exportable as JSON. It is not tied to any provider account. Entries citing files are marked
  stale when those files change. Only pinned entries and conventions are added to prompts, visibly.

## Architecture

| Part | Role |
|---|---|
| `src/main` | Electron main process: window, native menu, security baseline, IPC broker |
| `src/core` | Utility process: SQLite store (`node:sqlite`), agent adapters, task engine, git |
| `src/preload` | The renderer's only bridge: a typed, allowlisted API |
| `src/renderer` | React interface |
| `src/shared` | Types and translations shared by all processes |
| `spikes/` | Throwaway M0 experiments; not part of the app |

Translations live in `src/shared/i18n/locales/*.json` (ICU MessageFormat). `npm run check:i18n`
fails when locales differ in keys or placeholders.

## Privacy

Everything is stored under your operating-system user account. Anyone who can sign in to that
same account can read these files; local storage does not isolate people sharing an account.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
