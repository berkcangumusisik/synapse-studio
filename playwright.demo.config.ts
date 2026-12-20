import { defineConfig } from '@playwright/test';

// `npm run demo:record`: re-records the README video and screenshots (fake agents, nothing is sent anywhere).
export default defineConfig({ testDir: 'tests/demo', outputDir: 'test-results/demo', workers: 1, reporter: 'line', timeout: 300_000 });
