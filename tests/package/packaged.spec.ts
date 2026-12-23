import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo } from '../helpers/fixtures';

test('the packaged app starts clean, asks for a language and runs its core', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'synapse-pkg-'));
  const fakes = createFakeAgents();
  const app = await electron.launch({
    executablePath: join('release', 'mac-arm64', 'Synapse Studio.app', 'Contents', 'MacOS', 'Synapse Studio'),
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path },
  });
  const p = await app.firstWindow();
  // A fresh install has no projects, accounts or memory: first the language choice.
  await expect(p.getByRole('heading', { name: /Dilinizi seçin.*Choose your language/ })).toBeVisible();
  await p.getByRole('button', { name: /^English/ }).click();
  await expect(p.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  await expect(p.getByTestId('agent-claude')).toContainText('Subscription: claude.ai / max');
  await expect(p.getByText('No tasks yet.')).toBeVisible();
  await app.close();
  expect(readdirSync(userData)).toContain('synapse.db');
  rmSync(userData, { recursive: true, force: true });
});

test('the editor and the terminal work from inside the package', async () => {
  const app = await electron.launch({
    executablePath: join('release', 'mac-arm64', 'Synapse Studio.app', 'Contents', 'MacOS', 'Synapse Studio'),
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: mkdtempSync(join(tmpdir(), 'synapse-pkg-')), SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: createFakeAgents().path, SYNAPSE_TEST_PICK_FOLDER: createRepo('packaged') },
  });
  const p = await app.firstWindow();
  await p.getByRole('button', { name: /^English/ }).click();
  await p.getByRole('button', { name: 'Connect repository' }).click();
  await p.getByRole('button', { name: 'Choose local folder…' }).click();
  await p.getByRole('button', { name: 'package.json' }).click();
  await expect(p.locator('.view-lines')).toContainText('"scripts"');
  await p.getByRole('button', { name: 'Show terminal' }).click();
  const shell = p.getByTestId('shell');
  await expect(shell.locator('.xterm-rows')).toContainText('$');
  await p.keyboard.type('echo ok-$((40+2))\n');
  await expect(shell.locator('.xterm-rows')).toContainText('ok-42');
  await app.close();
});
