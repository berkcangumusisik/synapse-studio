# Contributing to Synapse Studio

Thanks for helping! Bug reports, translations, docs, design polish and new features are all welcome.
Turkish or English, both are fine for issues and pull requests.

## Ways to help

- **Try it and report.** Open an issue with what you did, what you expected and what happened.
- **Pick an issue.** `good first issue` is small and well scoped; `help wanted` needs a hand.
- **Translations.** Improve Turkish or English copy, or add a new language (see [Translations](#translations)).
- **Docs and screenshots.** Clearer explanations help every newcomer.
- **New agent adapters.** Gemini CLI, Cursor CLI and others can plug in next to Claude and Codex.

For larger changes, please open an issue first so we can agree on the approach before you invest time.

## Setup

```bash
git clone https://github.com/berkcangumusisik/synapse-studio.git
cd synapse-studio
npm install
npm run dev
```

Node.js 22.13+ is required. macOS on Apple Silicon is the primary target; Windows and Linux builds exist but are
less tested, so help there is especially welcome. You do not need Claude or Codex installed to work on most of the
UI: the tests use fake CLIs.

## Project map

| Path | What you will find |
|---|---|
| `src/main` | Electron main process: window, menu, IPC, previews, devices, recorder, exports, GitHub |
| `src/core` | Utility process: SQLite store, task engine (`tasks.ts`), agent adapters (`agents/`), git, index, memory |
| `src/preload` | The typed, allowlisted bridge between the UI and the app (`api.d.ts`) |
| `src/renderer/src/components` | React UI: `Workbench`, `ChatPanel`, `Timeline`, `Navigator`, views such as `PreviewView` |
| `src/renderer/src/styles.css` | Design tokens (themes at the top and in the theme blocks) and component styles |
| `src/shared` | Types and translations used by every process |
| `tests/unit`, `tests/e2e` | Vitest unit tests and Playwright end-to-end tests on the built app |
| `tests/fakes` | Fake `claude` and `codex` CLIs, so tests never call a real model |

### Adding a feature

1. **A new view in the editor area:** add an entry to `VIEWS` in `CenterArea.tsx` (id, label key, Codicon name),
   render your component there and add its labels to both locale files.
2. **Something the UI asks the app to do:** add the method to `CoreMethods` and `CORE_METHODS` in
   `src/shared/types.ts`, implement it in `src/core/index.ts`, then call it with `window.synapse.request(...)`.
   Main-process features (OS dialogs, devices, previews) use a dedicated `ipcMain.handle` plus the preload API.
3. **Icons:** use Codicons from `components/codicons.ts` through `<Icon name="…" />`, file icons through `<FileIcon />`.
   Do not add icon fonts or load anything from the network.
4. **Styles:** use the CSS variables (`--bg`, `--bg-raised`, `--text-muted`, `--accent`…) so every theme works.

## Checks

| Command | What it does |
|---|---|
| `npm run typecheck` | TypeScript for main, core, preload and renderer |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | Builds, then runs Electron end-to-end tests with fake agents (windows stay invisible) |
| `npm run check:i18n` | Fails when Turkish and English differ in keys or placeholders |
| `npm run demo:record` | Re-records the README video and screenshots (fake agents) |
| `npm run smoke:real` | Opt-in: real Claude Code and Codex on a throwaway repository (uses your subscription) |
| `npm run test:devices` | Opt-in: boots a real Android Emulator and iOS Simulator |
| `npm run license:check` | Production dependency licenses must be permissive |
| `npm run package:dir` then `npm run release:check` | Packages the app and checks it carries no local state or secrets |

## Translations

All user-facing text lives in `src/shared/i18n/locales/*.json` (ICU MessageFormat). Keep the same keys and
placeholders in every language. Write short, natural sentences in sentence case. Technical terms such as context,
prompt, branch, diff, token, review and commit stay in English inside Turkish.

## Project rules

These keep Synapse safe and trustworthy; pull requests that break them cannot be merged.

- **No paid usage.** Agents run only on included subscriptions; keep the billing guard and limit checks intact.
- **No credentials.** Never read, store or forward Claude, Codex or GitHub tokens; let the official CLIs handle sign-in.
- **No network listeners.** Agents talk over stdio; previews load loopback addresses or app-owned files only.
- **Approval first.** Nothing changes in a repository without the user's approval, and Synapse never commits or pushes.
- **No local state in git.** Databases, recordings, exports, `.env` files, test results and personal paths stay out.
- **Tests with changes.** Add or update a test, using the fakes in `tests/fakes` rather than real agents.

## Pull requests

- Keep each pull request focused on one change; describe what and why, and add screenshots for UI changes.
- Make sure the checks above pass. The pull request template has a short checklist.
- Small follow-up commits are fine; we squash on merge.

## License

By contributing you agree that your work is licensed under the Apache License 2.0.
