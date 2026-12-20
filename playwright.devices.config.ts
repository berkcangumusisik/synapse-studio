import { defineConfig } from '@playwright/test';

// Opt-in: drives real simulators/emulators on this computer. Not part of `npm run test:e2e`.
export default defineConfig({ testDir: 'tests/devices', timeout: 600_000, workers: 1, reporter: [['list']], outputDir: 'test-results/devices' });
