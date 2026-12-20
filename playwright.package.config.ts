import { defineConfig } from '@playwright/test';

// Opt-in: launches the packaged app from release/ (run `npm run package:dir` first).
export default defineConfig({ testDir: 'tests/package', timeout: 120_000, workers: 1, reporter: [['list']], outputDir: 'test-results/package' });
