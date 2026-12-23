// The editor end to end in the built app: real CSP, workers, colours, tabs, quick open and safe saving.
import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo, git } from '../helpers/fixtures';

const type = async (p: Page, text: string) => {
  await p.locator('.monaco-editor').first().click();
  await p.keyboard.press('ControlOrMeta+End');
  await p.keyboard.type(text);
};

test('open, edit, save, resolve a conflict and keep unsaved text across a restart', async () => {
  const repo = createRepo('editor');
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src/list.tsx'), "import { useState } from 'react';\n\nexport function List() {\n  const [n] = useState(1);\n  return <b>{n}</b>;\n}\n");
  writeFileSync(join(repo, 'src/other.ts'), 'export const other = 1;\n');
  writeFileSync(join(repo, 'latin.txt'), Buffer.from([0x67, 0xfc, 0x6e]));
  writeFileSync(join(repo, 'bom.txt'), '\uFEFFbir\n');
  writeFileSync(join(repo, '.env'), 'TOKEN=1\n');
  git(repo, 'add', 'src');
  git(repo, 'commit', '-q', '-m', 'files');
  const userData = mkdtempSync(join(tmpdir(), 'synapse-editor-'));
  const fakes = createFakeAgents();
  const messages: string[] = [];
  const launch = async () => {
    const app = await electron.launch({ args: ['.'], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_PICK_FOLDER: repo } });
    const p = await app.firstWindow();
    p.on('console', (m) => ['error', 'warning'].includes(m.type()) && messages.push(m.text()));
    p.on('pageerror', (e) => messages.push(String(e)));
    return { app, p };
  };
  let { app, p } = await launch();
  await p.getByRole('button', { name: /^Türkçe/ }).click();
  await p.getByRole('button', { name: 'Repo bağla' }).click();
  await p.getByRole('button', { name: 'Yerel klasör seç…' }).click();
  await p.getByRole('button', { name: 'src', exact: true }).click();

  // Preview tab, VS Code colours, workers.
  await p.getByRole('button', { name: 'list.tsx' }).click();
  await expect(p.locator('.view-line').first()).toContainText('import');
  const keyword = p.locator('.view-line span span', { hasText: /^import$/ }).first();
  await expect(keyword).toHaveCSS('color', 'rgb(197, 134, 192)'); // Dark+ keyword colour
  await expect(p.locator('.etab--preview')).toHaveCount(1);
  await p.getByRole('button', { name: 'other.ts' }).click();
  await expect(p.getByRole('tab', { name: 'other.ts' })).toBeVisible();
  await expect(p.getByRole('tab', { name: 'list.tsx' })).toHaveCount(0); // the preview tab was reused

  // Editing pins the tab; ⌘S writes the file.
  await type(p, 'export const yeni = 2;');
  await expect(p.getByRole('tab', { name: /other\.ts\s*kaydedilmedi/ })).toBeVisible();
  expect(readFileSync(join(repo, 'src/other.ts'), 'utf8')).toBe('export const other = 1;\n');
  await p.keyboard.press('ControlOrMeta+s');
  await expect(p.getByRole('tab', { name: /kaydedilmedi/ })).toHaveCount(0);
  expect(readFileSync(join(repo, 'src/other.ts'), 'utf8')).toBe('export const other = 1;\nexport const yeni = 2;');

  // Quick open finds by letters and jumps to a line; secret files are not offered.
  await p.keyboard.press('ControlOrMeta+p');
  const box = p.getByRole('combobox', { name: 'Dosya adı yazın, komutlar için >' });
  await box.fill('env');
  await expect(p.locator('.palette__option', { hasText: '.env' })).toHaveCount(0);
  await box.fill('>terminal');
  await expect(p.locator('.palette__option').first()).toContainText(/terminal/i);
  await box.fill('ltsx:4');
  await box.press('Enter');
  await expect(p.getByRole('tab', { name: 'list.tsx' })).toHaveAttribute('aria-selected', 'true');
  await expect(p.locator('.line-numbers.active-line-number')).toHaveText('4');

  // Someone else changes the file: nothing is overwritten until the user chooses.
  await type(p, '// benim');
  writeFileSync(join(repo, 'src/list.tsx'), '// dışarıdan\n');
  await p.keyboard.press('ControlOrMeta+s');
  await expect(p.getByText('Dosya diskte değişti')).toBeVisible();
  expect(readFileSync(join(repo, 'src/list.tsx'), 'utf8')).toBe('// dışarıdan\n');
  await p.getByRole('button', { name: 'Diskteki hâlini al' }).click();
  await expect(p.locator('.view-line').first()).toContainText('// dışarıdan');

  // Text that is not UTF-8 cannot be saved by mistake.
  await p.getByRole('button', { name: 'latin.txt' }).click();
  await type(p, 'x');
  await expect(p.getByRole('tab', { name: /latin\.txt\s*kaydedilmedi/ })).toHaveCount(0);

  await p.getByRole('button', { name: 'bom.txt' }).click();
  await type(p, 'x');
  await expect(p.getByRole('tab', { name: /bom\.txt\s*kaydedilmedi/ })).toHaveCount(0);

  // Closing asks; a restart does not lose unsaved text.
  await p.getByRole('tab', { name: 'other.ts' }).click();
  await type(p, '\n// kayıp olmasın');
  await p.keyboard.press('ControlOrMeta+w');
  await expect(p.getByRole('heading', { name: 'other.ts kaydedilsin mi?' })).toBeVisible();
  await p.getByRole('button', { name: 'Vazgeç' }).click();
  await p.screenshot({ path: join('test-results', 'screenshots', '31-editor-tr.png') });
  await app.close();
  ({ app, p } = await launch());
  await expect(p.getByRole('tab', { name: /other\.ts\s*kaydedilmedi/ })).toBeVisible();
  await p.getByRole('tab', { name: /other\.ts/ }).click();
  await expect(p.locator('.view-lines')).toContainText('kayıp olmasın');
  expect(readFileSync(join(repo, 'src/other.ts'), 'utf8')).not.toContain('kayıp');
  await app.close();

  expect(messages.filter((m) => !/frame-ancestors/.test(m))).toEqual([]);
});
