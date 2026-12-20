import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Opt-in smoke test against the REAL Claude Code and Codex CLIs. Uses subscription usage; never part of `npm test`.
export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: { include: ['tests/smoke/**/*.test.ts'], testTimeout: 15 * 60 * 1000, hookTimeout: 120_000 },
});
