# Synapse Studio

A local desktop studio that lets one developer plan, approve and review work done by
Claude Code and OpenAI Codex CLI on their own repositories.

> Status: early development (milestone M1: application skeleton). Agents are not connected yet.

## Principles

- **Single local user.** No accounts, sync, telemetry or remote dashboard. Data stays on this computer.
- **Nothing happens without approval.** Plans are reviewed before any file changes; commits, pushes
  and pull requests need separate permission.
- **Your own sign-in.** Synapse runs the official, unmodified `claude` and `codex` CLIs you installed
  and signed in to. It never reads, stores or forwards their credentials.
- **Türkçe and English** throughout the interface, chosen on first launch and switchable at any time.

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

## Architecture

| Part | Role |
|---|---|
| `src/main` | Electron main process: window, native menu, security baseline, IPC broker |
| `src/core` | Utility process that owns the local SQLite database (`node:sqlite`) |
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
