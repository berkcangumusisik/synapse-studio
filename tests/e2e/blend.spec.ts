// Cursor and Claude Code habits on top of the editor: ask about selected code, review in the editor,
// mentions, queued messages, going back to before a message, and comments on changes.
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo, git } from '../helpers/fixtures';

const menu = (app: ElectronApplication, name: string) => app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0]!.webContents.send('menu:command', c), name);

test('ask, review, queue, go back and comment', async () => {
  const fakes = createFakeAgents();
  const answer = (content: string, extra: Record<string, unknown> = {}) => fakes.configure({ claude: { writes: [{ path: 'src/sum.ts', content }], doneText: `Bitti: ${content.length}`, ...extra } });
  const original = 'export function sum(a: number, b: number) {\n  return a + b;\n}\n';
  const v2 = 'export function sum(...n: number[]) {\n  return n.reduce((x, y) => x + y, 0);\n}\n';
  const repo = createRepo('blend');
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src/sum.ts'), original);
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'sum');
  const onDisk = () => readFileSync(join(repo, 'src/sum.ts'), 'utf8');
  const app = await electron.launch({ args: ['.'], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: mkdtempSync(join(tmpdir(), 'synapse-blend-')), SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_PICK_FOLDER: repo } });
  const p = await app.firstWindow();
  const problems: string[] = [];
  p.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/frame-ancestors/.test(m.text()) && problems.push(m.text()));
  p.on('pageerror', (e) => problems.push(String(e)));
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.getByRole('button', { name: /^Türkçe/ }).click();
  await p.getByRole('button', { name: 'Repo bağla' }).click();
  await p.getByRole('button', { name: 'Yerel klasör seç…' }).click();
  await p.getByRole('button', { name: 'src', exact: true }).click();
  await p.getByRole('button', { name: 'sum.ts' }).click();
  await expect(p.locator('.view-line').first()).toContainText('export');

  // Cmd+L adds the selected lines to the message once, even when the menu reports the same key too.
  const box = p.getByRole('textbox', { name: 'Mesaj' });
  await p.locator('.view-line').nth(1).click();
  await p.keyboard.press('Shift+ArrowUp');
  await p.keyboard.press('ControlOrMeta+l');
  await menu(app, 'focus-composer');
  await expect(box).toHaveValue('@src/sum.ts:1-2 ');
  await expect(box).toBeFocused();
  await box.fill('');

  // Cmd+K on a selection starts a chat that names the lines, and the edit opens in the editor.
  answer(v2);
  await p.locator('.view-line').nth(1).click();
  await p.keyboard.press('Shift+ArrowUp');
  await p.keyboard.press('ControlOrMeta+k');
  await p.getByRole('textbox', { name: 'Bu kodda ne değişsin?' }).fill('Çok sayı alsın');
  await p.screenshot({ path: join('test-results', 'screenshots', '32-ask-tr.png') });
  await p.keyboard.press('Enter');
  const review = p.getByRole('region', { name: 'Önerilen değişiklik: src/sum.ts' });
  await expect(review.locator('.view-lines').last()).toContainText('reduce');
  expect(fakes.calls().find((c) => c.kind === 'turn')!.text).toBe('Çok sayı alsın\n\nsrc/sum.ts:1-2');
  await p.waitForTimeout(500);
  await p.screenshot({ path: join('test-results', 'screenshots', '33-review-tr.png') });
  // Digits typed into the editor never answer the permission.
  await review.locator('.monaco-editor').last().click();
  await p.keyboard.press('1');
  await expect(review).toBeVisible();
  expect(onDisk()).toBe(original);
  await review.getByRole('button', { name: 'Kabul et' }).click();
  await expect(p.getByText(`Bitti: ${v2.length}`)).toBeVisible();
  expect(onDisk()).toBe(v2);
  // The open file follows the disk.
  await expect(p.locator('.editor-pane .view-lines')).toContainText('reduce');

  // "@" offers files; Enter picks one without sending.
  await box.pressSequentially('bak @sm');
  await expect(p.getByRole('listbox', { name: 'Dosya önerileri' }).getByRole('option')).toHaveCount(1);
  await box.press('Enter');
  await expect(box).toHaveValue('bak @src/sum.ts ');

  // A message sent while Claude works waits in the queue, then goes out by itself.
  answer('// üç\n');
  await box.press('Enter');
  await expect(review).toBeVisible();
  await box.fill('sonra bunu yap');
  await box.press('Enter');
  await expect(p.getByRole('list', { name: 'Sıradaki mesajlar' })).toContainText('sonra bunu yap');
  answer('// dört\n');
  await review.getByRole('button', { name: 'Kabul et' }).click();
  await expect(p.getByRole('list', { name: 'Sıradaki mesajlar' })).toHaveCount(0);
  await expect(review.locator('.view-lines').last()).toContainText('dört');
  await review.getByRole('button', { name: 'Reddet' }).click();
  await expect.poll(onDisk).toBe('// üç\n');

  // Go back to before the second message; the first one's edit stays.
  await expect(p.getByRole('button', { name: 'Bu mesajdan öncesine dön' })).toHaveCount(2);
  await p.getByRole('button', { name: 'Bu mesajdan öncesine dön' }).last().click();
  await p.getByRole('button', { name: 'Geri al', exact: true }).click();
  await expect(p.getByText('1 dosya geri alındı.')).toBeVisible();
  expect(onDisk()).toBe(v2);

  // Comments on changed lines are sent together.
  await p.getByRole('tab', { name: 'Diff', exact: true }).click();
  await p.locator('.edit__line--add').first().hover();
  await p.locator('.edit__line--add').first().getByRole('button').click();
  await p.getByRole('textbox', { name: 'Yorumunuz' }).fill('İsim sumAll olsun');
  await p.keyboard.press('Enter');
  await p.screenshot({ path: join('test-results', 'screenshots', '34-comments-tr.png') });
  answer('// beş\n');
  await p.getByRole('button', { name: 'Yorumları gönder' }).click();
  await expect(review).toBeVisible();
  const sent = String(fakes.calls().filter((c) => c.kind === 'turn').at(-1)!.text);
  expect(sent).toContain('undid your earlier edits');
  expect(sent).toContain('- src/sum.ts:1 — İsim sumAll olsun\n  > export function sum(...n: number[]) {');
  await app.close();
  expect(problems).toEqual([]);
});
