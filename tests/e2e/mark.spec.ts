// Editing on screen in the web preview: freeze, mark, ask, and see exactly what was sent.
import { _electron as electron, expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo, git } from '../helpers/fixtures';

test('mark a place on the page and have it changed', async () => {
  const fakes = createFakeAgents();
  fakes.configure({ claude: { writes: [{ path: 'src/button.css', content: '.buy { font-size: 28px; }\n' }], doneText: 'Buton büyüdü.' } });
  const repo = createRepo('mark');
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src/button.css'), '.buy { font-size: 14px; }\n');
  const html = '<!doctype html><title>x</title><body style="margin:0;background:#fff"><button class="buy" style="position:absolute;left:0;top:0;width:100vw;height:50vh" onclick="document.title=1;this.textContent=1">Satın al</button></body>';
  writeFileSync(join(repo, 'server.js'), `const s = require('http').createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(${JSON.stringify(html)}); }).listen(0, '127.0.0.1', () => console.log('http://localhost:' + s.address().port + '/'));`);
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'app');
  const userData = mkdtempSync(join(tmpdir(), 'synapse-mark-'));
  const app = await electron.launch({ args: ['.'], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_PICK_FOLDER: repo } });
  const p = await app.firstWindow();
  const problems: string[] = [];
  p.on('console', (m) => m.type() === 'error' && !/frame-ancestors/.test(m.text()) && problems.push(m.text()));
  p.on('pageerror', (e) => problems.push(String(e)));
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.getByRole('button', { name: /^Türkçe/ }).click();
  await p.getByRole('button', { name: 'Repo bağla' }).click();
  await p.getByRole('button', { name: 'Yerel klasör seç…' }).click();
  await p.getByRole('tab', { name: 'Önizleme' }).click();
  await p.getByRole('textbox', { name: /Dev server komutu/ }).fill('node server.js');
  await p.getByRole('button', { name: 'Başlat' }).click();
  await expect(p.getByText(/Çalışıyor · http/)).toBeVisible({ timeout: 20_000 });
  const page = () => app.evaluate(async () => {
    const previews = (globalThis as unknown as { __synapsePreviews: { webContents(id: string): Electron.WebContents | undefined } }).__synapsePreviews;
    return ((await previews.webContents('preview-0')?.executeJavaScript('document.querySelector("button")?.textContent ?? ""')) ?? '') as string; // not open yet: try again
  });
  await expect.poll(page).toBe('Satın al');

  // Esc leaves without sending anything.
  const open = p.getByRole('button', { name: 'Ekrandan düzenle' });
  await open.click();
  const mark = p.getByRole('region', { name: 'Ekrandan düzenle' });
  await expect(mark.getByRole('img')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(mark).toHaveCount(0);

  // A preview closed while it is still opening ends quietly.
  await app.evaluate(async () => {
    const previews = (globalThis as unknown as { __synapsePreviews: { open(id: string, spec: object): Promise<void>; close(id: string): void } }).__synapsePreviews;
    const opening = previews.open('closed-early', { url: 'http://127.0.0.1:1/', device: 'iphone-15', landscape: false, locale: 'tr', colorScheme: 'light' });
    previews.close('closed-early');
    await opening;
  });

  const live = () => app.evaluate(() => (globalThis as unknown as { __synapsePreviews: { bounds(id: string): { visible: boolean } } }).__synapsePreviews.bounds('preview-0').visible);
  // The device list opens over the preview, so the live page must not be drawn on top of it.
  await expect.poll(live).toBe(true);
  await p.getByRole('button', { name: /^Cihaz:/ }).click();
  const list = (await p.getByRole('dialog', { name: 'Önizleme kaynakları' }).boundingBox())!;
  const shown = await app.evaluate(() => (globalThis as unknown as { __synapsePreviews: { bounds(id: string): { x: number; y: number; width: number; height: number } } }).__synapsePreviews.bounds('preview-0'));
  expect(list.x < shown.x + shown.width && shown.x < list.x + list.width && list.y + list.height > shown.y).toBe(true);
  await expect.poll(live).toBe(false);
  await p.keyboard.press('Escape');
  await expect.poll(live).toBe(true);

  // A dialog on top of the marking: Esc closes only the dialog, and the live page stays behind the picture.
  await expect.poll(live).toBe(true);
  await open.click();
  await expect.poll(live).toBe(false);
  await p.getByRole('button', { name: 'Ayarlar' }).click();
  await expect(p.getByRole('dialog')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(p.getByRole('dialog')).toHaveCount(0);
  await expect(mark).toBeVisible();
  await p.waitForTimeout(300);
  expect(await live()).toBe(false);
  await p.keyboard.press('Escape');
  await expect.poll(live).toBe(true);

  await open.click();
  const box = (await p.getByTestId('mark-picture').boundingBox())!;
  await p.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.1);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.3, { steps: 4 });
  await p.mouse.up();
  await expect(mark.locator('.mark__region')).toBeVisible();
  await p.keyboard.type('Bu butonu büyüt');
  await p.screenshot({ path: join('test-results', 'screenshots', '45-mark-tr.png') });
  await p.keyboard.press('Enter');

  // The chat shows the very picture that was sent; the file waits for permission.
  await expect(p.getByRole('button', { name: 'Evet', exact: true })).toBeVisible();
  await expect(p.getByRole('img', { name: 'İşaretlenen ekran görüntüsü' })).toBeVisible();
  const [saved] = readdirSync(join(userData, 'attachments'));
  const bytes = readFileSync(join(userData, 'attachments', saved!));
  expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  expect(fakes.calls().find((c) => c.kind === 'image')).toMatchObject({ mediaType: 'image/jpeg', bytes: bytes.length });
  const text = String(fakes.calls().find((c) => c.kind === 'turn')!.text);
  expect(text).toContain('Bu butonu büyüt\n\nEkran görüntüsü iPhone 15 · tr üzerinden. İstek kırmızı çerçeveyle işaretli yer için.');
  expect(text).toContain('İşaretli öğe: <button class="buy"> Satın al');
  await p.screenshot({ path: join('test-results', 'screenshots', '46-mark-sent-tr.png') });
  // Marking never clicked anything in the page, and the page kept running behind it.
  expect(await page()).toBe('Satın al');
  await p.getByRole('button', { name: 'Evet', exact: true }).click();
  await expect(p.getByText('Buton büyüdü.')).toBeVisible();
  expect(readFileSync(join(repo, 'src/button.css'), 'utf8')).toContain('28px');

  // With a shell the CLI leaves out Glob and Grep, and Claude could not look for the file.
  const args = fakes.calls().find((c) => c.kind === 'spawn' && c.mode === 'default')!.args as string[];
  expect(args[args.indexOf('--disallowedTools') + 1]).toBe('Bash');

  // The next small change goes on in the same chat.
  await open.click();
  await p.getByRole('textbox', { name: 'Ekranda ne değişsin?' }).fill('Arka plan koyu olsun');
  await p.keyboard.press('Enter');
  await expect(p.getByRole('button', { name: 'Evet', exact: true })).toBeVisible();
  await expect(p.locator('[data-testid^="task-"]')).toHaveCount(1);
  expect(String(fakes.calls().filter((c) => c.kind === 'turn').at(-1)!.text)).toContain('İstek ekranın tamamı için.');
  await app.close();
  expect(problems).toEqual([]);
});
