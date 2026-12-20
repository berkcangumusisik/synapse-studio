# Contributing

Thanks for helping. Synapse Studio is a local, single-user app; contributions must keep it that way.

## Setup

```bash
npm install
npm run dev
```

Node.js 22.13+ is required. macOS on Apple Silicon is the primary target; Windows and Linux builds exist
but are less tested.

## Checks

| Command | What it does |
|---|---|
| `npm run typecheck` | TypeScript for main, core, preload and renderer |
| `npm test` | Unit tests (Vitest). Agents are fake CLIs; no model is called |
| `npm run test:e2e` | Builds, then runs Electron end-to-end tests with fake agents (windows stay invisible) |
| `npm run check:i18n` | Fails when Turkish and English differ in keys or placeholders |
| `npm run smoke:real` | Opt-in: real Claude Code and Codex on a throwaway repository (uses your subscription) |
| `npm run test:devices` | Opt-in: boots a real Android Emulator and iOS Simulator |
| `npm run license:check` | Production dependency licenses must be permissive |
| `npm run package:dir` then `npm run release:check` | Packages the app and verifies it has no local state, sources, tests, secrets or developer paths |

## Rules

- **Never commit local state**: databases, recordings, exports, `.env` files, test results or your own paths.
- **No paid usage**: agents run only on included subscriptions; keep the billing guard and limit checks intact.
- **No network listeners**: agents talk over stdio; previews load loopback or app-owned files only.
- **Every user-facing string goes through the locale files** (`src/shared/i18n/locales`). Keep Turkish and
  English in step; technical terms such as context, prompt, branch and diff stay in English.
- **Nothing happens to a repository without approval**, and Synapse itself never commits or pushes.
- Add a test with each change, using the fakes in `tests/fakes` rather than real agents.

## Licence

By contributing you agree that your work is licensed under the Apache License 2.0.
