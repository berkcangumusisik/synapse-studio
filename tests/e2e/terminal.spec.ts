// The user's own shell: starts in the repository, takes input, resizes, closes, and is unreachable for agents.
import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo } from '../helpers/fixtures';

test('a real terminal in the repository', async () => {
  const fakes = createFakeAgents();
  const repo = createRepo('terminal');
  const app = await electron.launch({ args: ['.'], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: mkdtempSync(join(tmpdir(), 'synapse-terminal-')), SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_PICK_FOLDER: repo } });
  const p = await app.firstWindow();
  const problems: string[] = [];
  p.on('console', (m) => m.type() === 'error' && !/frame-ancestors/.test(m.text()) && problems.push(m.text()));
  p.on('pageerror', (e) => problems.push(String(e)));
  await p.getByRole('button', { name: /^Türkçe/ }).click();
  await p.getByRole('button', { name: 'Repo bağla' }).click();
  await p.getByRole('button', { name: 'Yerel klasör seç…' }).click();
  await expect(p.getByRole('textbox', { name: /^Test komutu/ })).toBeVisible();
  // Only connected repositories can be opened, whatever the page asks for.
  await expect(p.evaluate(() => window.synapse.terminal.create('/etc', 80, 24))).rejects.toThrow('unknown_repository');

  await p.getByRole('button', { name: 'Terminali göster' }).click();
  const shell = p.getByTestId('shell');
  await expect(shell.locator('.xterm-rows')).toContainText('$');
  await shell.click();
  await p.keyboard.type('pwd > where.txt; echo renk-$((40+2)); env | grep -c SYNAPSE_\n');
  await expect(shell.locator('.xterm-rows')).toContainText('renk-42');
  await expect.poll(() => readFileSync(join(repo, 'where.txt'), 'utf8').trim()).toBe(repo);
  await expect(shell.locator('.xterm-rows')).toContainText(/renk-42\s*0/);
  await p.screenshot({ path: join('test-results', 'screenshots', '35-terminal-tr.png') });

  // A second shell, then "exit" closes its tab; hiding keeps the first one running.
  await p.getByRole('button', { name: 'Yeni terminal' }).click();
  await expect(p.getByRole('tab', { name: 'sh' })).toHaveCount(2);
  await expect(p.getByTestId('shell').last().locator('.xterm-rows')).toContainText('$');
  await p.keyboard.type('exit\n');
  await expect(p.getByRole('tab', { name: 'sh' })).toHaveCount(1);
  await p.getByRole('button', { name: 'Terminali gizle' }).click();
  await p.getByRole('button', { name: 'Terminali göster' }).click();
  await expect(shell.locator('.xterm-rows')).toContainText('renk-42');
  await p.getByRole('button', { name: 'Terminali kapat: sh' }).click();
  await expect(p.getByText("Synapse'in çalıştırdığı testlerin çıktısı")).toBeVisible();
  await app.close();
  expect(problems).toEqual([]);
});
