// M4 end to end: dev server preview with device, locale, theme and isolation; prototypes.
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo, git } from '../helpers/fixtures';

const SHOTS = join('test-results', 'screenshots');

/** Saves what a native preview view shows (page screenshots cannot see native views). */
async function capturePreview(app: ElectronApplication, id: string, file: string) {
  const b64 = await app.evaluate(async (_e, id) => {
    const previews = (globalThis as unknown as { __synapsePreviews: { webContents(id: string): Electron.WebContents | undefined } }).__synapsePreviews;
    const image = await previews.webContents(id)?.capturePage();
    return image ? image.toPNG().toString('base64') : null;
  }, id);
  if (b64) writeFileSync(file, Buffer.from(b64, 'base64'));
}

const inPreview = (app: ElectronApplication, id: string, js: string) =>
  app.evaluate(async (_e, [id, js]) => {
    const previews = (globalThis as unknown as { __synapsePreviews: { webContents(id: string): Electron.WebContents | undefined } }).__synapsePreviews;
    const wc = previews.webContents(id);
    return wc ? wc.executeJavaScript(js) : null;
  }, [id, js] as const);

test('dev server preview: device, locale, theme, side by side, isolation and screenshot', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
  const fakes = createFakeAgents();
  const repo = createRepo('onizleme');
  mkdirSync(join(repo, 'src/locales'), { recursive: true });
  for (const l of ['tr', 'en', 'de']) writeFileSync(join(repo, `src/locales/${l}.json`), '{}');
  writeFileSync(
    join(repo, 'server.js'),
    `const s = require('http').createServer((q, r) => { r.setHeader('content-type','text/html; charset=utf-8'); r.end('<!doctype html><body><h1>Etkinlikler</h1><p id=a>accept=' + (q.headers['accept-language']||'') + '</p><script>fetch("https://example.com/track").then(()=>document.title="leaked",()=>document.title="blocked")</script></body>'); }).listen(0, '127.0.0.1', () => console.log('Local: http://localhost:' + s.address().port + '/'));`,
  );
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'server');
  const shot = join(userData, 'shot.png');
  const app = await electron.launch({
    args: ['.'],
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_PICK_FOLDER: repo, SYNAPSE_TEST_SAVE_PATH: shot },
  });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: /^Türkçe/ }).click();
  await page.getByRole('button', { name: 'Repo bağla' }).click();
  await page.getByRole('button', { name: 'Yerel klasör seç…' }).click();
  await page.getByRole('tab', { name: 'Önizleme' }).click();
  await page.getByRole('textbox', { name: /Dev server komutu/ }).fill('node server.js');
  await page.getByRole('button', { name: 'Başlat' }).click();
  await expect(page.getByText(/Çalışıyor · http:\/\/127\.0\.0\.1:\d+\//)).toBeVisible({ timeout: 20000 });
  await expect.poll(() => inPreview(app, 'preview-0', 'document.title')).toBe('blocked'); // external request cancelled
  expect(await inPreview(app, 'preview-0', 'navigator.language')).toBe('tr');
  expect(await inPreview(app, 'preview-0', 'document.getElementById("a").textContent')).toBe('accept=tr');
  expect(await inPreview(app, 'preview-0', 'innerWidth')).toBe(393); // iPhone 15 CSS width, scaled to fit

  await page.getByRole('combobox', { name: 'Tema' }).selectOption('dark');
  await expect.poll(() => inPreview(app, 'preview-0', 'matchMedia("(prefers-color-scheme: dark)").matches')).toBe(true);

  // Changing the studio language never reloads the target app.
  const origin = await inPreview(app, 'preview-0', 'performance.timeOrigin');
  await page.getByRole('radiogroup', { name: 'Arayüz dili' }).getByRole('radio', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(await inPreview(app, 'preview-0', 'performance.timeOrigin')).toBe(origin);
  await page.getByRole('radiogroup', { name: 'Interface language' }).getByRole('radio', { name: 'Türkçe' }).click();

  // Target locale change asks first, then reloads with the new locale; project locales are offered.
  await page.getByRole('combobox', { name: 'Locale' }).selectOption('de');
  await expect(page.getByRole('alertdialog')).toContainText('yeniden yüklenecek');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yeni locale ile yükle' }).click();
  await expect.poll(() => inPreview(app, 'preview-0', 'navigator.language')).toBe('de');
  expect(await inPreview(app, 'preview-0', 'document.getElementById("a").textContent')).toBe('accept=de');

  await page.getByRole('checkbox', { name: "İki locale'i karşılaştır" }).check();
  await expect.poll(() => inPreview(app, 'preview-1', 'navigator.language')).toBe('en');
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(SHOTS, '09-preview-side-by-side-tr.png') });
  await capturePreview(app, 'preview-0', join(SHOTS, '09b-preview-locale-de-dark.png'));
  await capturePreview(app, 'preview-1', join(SHOTS, '09c-preview-locale-en-dark.png'));

  // Visual regression: baseline, unchanged compare, then a change is detected.
  await page.getByRole('button', { name: 'Referansı kaydet' }).first().click();
  await expect(page.getByTestId('visual-0')).toHaveText('Referans kaydedildi.');
  await page.getByRole('button', { name: 'Karşılaştır' }).first().click();
  await expect(page.getByTestId('visual-0')).toHaveText('Değişiklik yok');
  await inPreview(app, 'preview-0', 'document.querySelector("h1").textContent = "Değişti"; document.body.style.background = "#ff8800"');
  await page.getByRole('button', { name: 'Karşılaştır' }).first().click();
  await expect(page.getByTestId('visual-0')).toHaveText(/^Değişim: %\d+(,\d+)?$/);
  await expect(page.getByRole('img', { name: 'Fark görüntüsü' })).toBeVisible();

  await page.getByRole('button', { name: 'Ekran görüntüsü' }).first().click();
  await expect(page.getByText(/Kaydedildi:/)).toBeVisible();
  expect(statSync(shot).size).toBeGreaterThan(1000);

  await page.getByRole('button', { name: 'Durdur' }).click();
  await expect(page.getByTestId(/server-/)).toContainText('Durduruldu', { timeout: 10000 });
  await app.close();
  rmSync(userData, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});

test('three prototypes: packet, generate, compare, note, combine into D, choose and turn into a task', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
  const fakes = createFakeAgents();
  const page = (key: string, color: string) => `<!doctype html><html lang="tr"><body style="background:${color};font:16px system-ui"><h1>Varyant ${key}</h1><ul><li>Konser</li><li>Sergi</li></ul></body></html>`;
  fakes.configure({
    claude: {
      variantWrites: {
        A: [{ path: 'index.html', content: page('A', '#ffe8d6') }],
        B: [{ path: 'index.html', content: page('B', '#e0f0ff') }],
        D: [{ path: 'index.html', content: page('D', '#e8ffe0') }],
      },
    },
    codex: { writeFile: 'index.html', writeContent: page('C', '#f3e8ff') },
  });
  const app = await electron.launch({ args: ['.'], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path } });
  const p = await app.firstWindow();
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.getByRole('button', { name: /^Türkçe/ }).click();
  await p.getByRole('tab', { name: 'Prototipler' }).click();
  await p.getByRole('textbox', { name: 'Brief' }).fill('Etkinlik listesi ekranı');
  await p.getByRole('combobox', { name: 'Sağlayıcı C' }).selectOption('codex');
  await p.getByRole('textbox', { name: 'Model A' }).fill('haiku');
  await p.getByRole('button', { name: 'Seti oluştur' }).click();
  await expect(p.getByRole('region', { name: 'Gönderilecek context' })).toContainText('Codex');
  expect(fakes.calls().filter((c) => c.kind === 'turn')).toHaveLength(0);
  await p.getByRole('button', { name: 'Gönder ve üret' }).click();
  for (const key of ['A', 'B', 'C']) await expect(p.getByTestId(`variant-${key}`)).toContainText('hazır', { timeout: 15000 });
  await p.getByRole('textbox', { name: 'B için not' }).fill('Navigasyon çok iyi');
  await p.getByRole('textbox', { name: 'Birleştir' }).click(); // blur saves the note
  await p.waitForTimeout(800);
  await p.screenshot({ path: join(SHOTS, '10-prototypes-tr.png') });
  await p.getByRole('textbox', { name: 'Birleştir' }).fill("A'nın renkleri, B'nin navigasyonu, C'nin kartları");
  await p.getByRole('button', { name: "D'yi oluştur" }).click();
  await expect(p.getByTestId('variant-D')).toContainText('hazır', { timeout: 15000 });
  await p.getByTestId('variant-D').getByRole('button', { name: 'Seç', exact: true }).click();
  await expect(p.getByText('Seçilen: D')).toBeVisible();
  const previewIds = () => app.evaluate(() => (globalThis as unknown as { __synapsePreviews: { ids(): string[] } }).__synapsePreviews.ids());
  await expect.poll(async () => (await previewIds()).some((id) => id.endsWith('-D'))).toBe(true);
  const dId = (await previewIds()).find((id) => id.endsWith('-D'));
  await expect.poll(() => inPreview(app, dId!, 'document.querySelector("h1")?.textContent')).toBe('Varyant D');
  await capturePreview(app, dId!, join(SHOTS, '10b-prototype-D.png'));
  const combineTurn = fakes.calls().filter((c) => c.agent === 'claude' && c.kind === 'turn').pop()!;
  expect(String(combineTurn.text)).toContain('Navigasyon çok iyi');
  await p.getByRole('button', { name: 'Seçileni uygulama görevine dönüştür' }).click();
  await expect(p.getByRole('textbox', { name: 'Mesaj' })).toHaveValue(/D prototipini uygulamaya aktar/);
  await app.close();
  rmSync(userData, { recursive: true, force: true });
});
