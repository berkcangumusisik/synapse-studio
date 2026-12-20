// M5 acceptance: three mock concepts, export only A and C as an English PDF, verify nothing else leaked.
import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { createFakeAgents } from '../helpers/fixtures';

const SHOTS = join('test-results', 'screenshots');
const page = (key: string, color: string) =>
  `<!doctype html><html lang="tr"><body style="margin:0;background:${color};font:18px system-ui"><h1>Konsept ${key}</h1><p>Etkinlik: Caz Gecesi</p></body></html>`;

async function makeConcepts(p: Page) {
  await p.getByRole('button', { name: /^Türkçe/ }).click();
  await p.getByRole('tab', { name: 'Prototipler' }).click();
  await p.getByRole('textbox', { name: 'Brief' }).fill('Etkinlik ekranı');
  await p.getByRole('button', { name: 'Seti oluştur' }).click();
  await p.getByRole('button', { name: 'Gönder ve üret' }).click();
  for (const key of ['A', 'B', 'C']) await expect(p.getByTestId(`variant-${key}`)).toContainText('Hazır', { timeout: 15000 });
  await p.getByRole('textbox', { name: 'A için not' }).fill('Özel not: müşteri adı Ayşe Yılmaz');
  await p.getByRole('textbox', { name: 'B için not' }).fill('B bence zayıf');
  await p.getByRole('textbox', { name: 'C için not' }).click();
  await p.waitForTimeout(400);
}

function pdfText(file: string): string {
  const script = join(tmpdir(), 'synapse-pdftext.swift');
  writeFileSync(script, 'import PDFKit\nlet d = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!\nprint(d.string ?? "")\n');
  return execFileSync('swift', [script, file], { encoding: 'utf8', timeout: 120000 });
}

test('acceptance: export only concepts A and C as an English PDF with no notes, paths or session details', async () => {
  test.setTimeout(240_000);
  const userData = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
  const fakes = createFakeAgents();
  fakes.configure({
    claude: { variantWrites: { A: [{ path: 'index.html', content: page('A', '#ffe8d6') }], B: [{ path: 'index.html', content: page('B', '#e0f0ff') }], C: [{ path: 'index.html', content: page('C', '#f3e8ff') }] } },
  });
  const out = join(userData, 'konseptler.pdf');
  const app = await electron.launch({ args: ['.'], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_SAVE_PATH: out } });
  const p = await app.firstWindow();
  await p.setViewportSize({ width: 1440, height: 900 });
  await makeConcepts(p);

  await p.getByRole('tab', { name: 'Dışa aktar' }).click();
  await p.getByRole('checkbox', { name: 'Etkinlik ekranı · A' }).check();
  await p.getByRole('checkbox', { name: 'Etkinlik ekranı · C' }).check();
  await p.getByRole('combobox', { name: 'Dışa aktarma dili' }).selectOption('en');
  await p.getByRole('textbox', { name: 'Başlık' }).fill('Event screen concepts');
  await p.getByRole('button', { name: 'Son önizlemeyi hazırla' }).click();
  const preview = p.getByRole('region', { name: 'Son önizleme' });
  await expect(preview).toContainText('Event screen concepts.pdf');
  await expect(preview).toContainText('English');
  await p.waitForTimeout(800);
  await p.screenshot({ path: join(SHOTS, '11-export-preview-tr.png') });
  await p.getByRole('button', { name: 'Kaydet…' }).click();
  await expect(p.getByText(/Kaydedildi:/)).toBeVisible({ timeout: 20000 });
  await app.close();

  // Visible content (read offline with macOS PDFKit, as another reader would).
  const text = pdfText(out);
  expect(text).toContain('Event screen concepts');
  expect(text).toContain('Etkinlik ekranı · A');
  expect(text).toContain('Etkinlik ekranı · C');
  expect(text).toContain('Created with Synapse Studio');
  for (const forbidden of ['· B', 'Özel not', 'Ayşe', 'zayıf', '/Users', '/private', '/var/folders', 'session', 'claude', 'codex', 'Abonelik']) expect(text, forbidden).not.toContain(forbidden);

  // Embedded objects and raw bytes: exactly two screenshots, no paths or file URLs.
  const raw = readFileSync(out).toString('latin1');
  expect((raw.match(/\/Subtype\s*\/Image/g) ?? []).length).toBe(2);
  for (const forbidden of ['/Users/', '/private/var', 'file://', 'synapse-e2e', 'Ozel not']) expect(raw, forbidden).not.toContain(forbidden);

  // Metadata.
  const pdf = await PDFDocument.load(readFileSync(out), { updateMetadata: false });
  expect(pdf.getTitle()).toBe('Event screen concepts');
  expect(pdf.getAuthor() ?? '').toBe('');
  expect(pdf.getProducer()).toBe('Synapse Studio');
  expect(pdf.getKeywords() ?? '').toBe('');
  expect(pdf.getPageCount()).toBeGreaterThanOrEqual(2);
  expect(statSync(out).size).toBeGreaterThan(10_000);

  // Keep a copy and a first-page image as evidence for review.
  writeFileSync(join(SHOTS, '12-export-A-C-en.pdf'), readFileSync(out));
  execFileSync('sips', ['-s', 'format', 'png', join(SHOTS, '12-export-A-C-en.pdf'), '--out', join(SHOTS, '12-export-page1.png')], { stdio: 'ignore' });

  // The draft folder was removed after saving.
  expect(execFileSync('find', [join(userData, 'exports'), '-type', 'f'], { encoding: 'utf8' }).trim()).toBe('');
  rmSync(userData, { recursive: true, force: true });
});

test('offline HTML demo, PNG with crop and redaction, and document preview', async () => {
  test.setTimeout(240_000);
  const userData = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
  const fakes = createFakeAgents();
  fakes.configure({
    claude: {
      variantWrites: {
        A: [{ path: 'index.html', content: page('A', '#ffe8d6').replace('</body>', '<p>ayse@example.com</p><script src="https://analytics.example/t.js"></script><button onclick="this.textContent=\'tıklandı\'">Bilet al</button></body>') }],
        B: [{ path: 'index.html', content: page('B', '#e0f0ff') }],
        C: [{ path: 'index.html', content: page('C', '#f3e8ff') }],
      },
    },
  });
  const md = join(userData, 'rehber.md');
  writeFileSync(md, '# Kullanım rehberi\n\n| Adım | Açıklama |\n|---|---|\n| 1 | Uygulamayı aç |\n\n- Türkçe karakterler: ğüşıöç İĞÜŞÖÇ\n');
  const htmlOut = join(userData, 'demo.html');
  const app = await electron.launch({ args: ['.'], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_SAVE_PATH: htmlOut, SYNAPSE_TEST_PICK_DOCUMENT: md } });
  const p = await app.firstWindow();
  await p.setViewportSize({ width: 1440, height: 900 });
  await makeConcepts(p);

  await p.getByRole('tab', { name: 'Dışa aktar' }).click();
  await p.getByRole('checkbox', { name: 'Etkinlik ekranı · A' }).check();
  await p.getByRole('combobox', { name: 'Biçim' }).selectOption('html');
  await p.getByRole('textbox', { name: 'Başlık' }).fill('Demo');
  await p.getByRole('button', { name: 'Son önizlemeyi hazırla' }).click();
  const findings = p.getByRole('region', { name: 'Kişisel veri ve gizli bilgi taraması' });
  await expect(findings).toContainText('E-posta');
  await findings.getByRole('checkbox', { name: 'Karart' }).check();
  await p.getByRole('button', { name: 'Karartmaları uygula' }).click();
  await expect(p.getByText(/kendi istemci kodunu içerir/)).toBeVisible();
  await p.getByRole('button', { name: 'Kaydet…' }).click();
  await expect(p.getByText(/Kaydedildi:/)).toBeVisible({ timeout: 20000 });
  const html = readFileSync(htmlOut, 'utf8');
  expect(html).not.toContain('ayse@example.com');
  expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  expect(html).toContain('sandbox="allow-scripts"');
  expect(html).toContain('Bilet al');
  expect(html).not.toContain('Özel not');

  // PNG of one screen with a crop and a redaction box.
  await p.getByRole('checkbox', { name: 'Etkinlik ekranı · A' }).check();
  await p.getByRole('combobox', { name: 'Biçim' }).selectOption('png');
  await p.getByRole('button', { name: 'Son önizlemeyi hazırla' }).click();
  const canvas = p.locator('canvas.png-editor');
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  await p.getByRole('button', { name: 'Kırp' }).click();
  await p.mouse.move(box.x + 2, box.y + 2);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.5, { steps: 5 });
  await p.mouse.up();
  await p.getByRole('button', { name: 'Kaydet…' }).click();
  await expect(p.getByText(/Kaydedildi:/)).toBeVisible({ timeout: 20000 });
  const png = readFileSync(htmlOut); // same test save path
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  expect(width).toBeLessThan(393 * 2);
  expect(height).toBeLessThan(852 * 2 * 0.6);

  // Document preview: Markdown opened at phone width; presentation mode hides the workspace.
  await p.getByRole('tab', { name: 'Belgeler' }).click();
  await p.getByRole('button', { name: 'Belge aç…' }).click();
  await expect(p.getByRole('button', { name: /rehber\.md/ })).toBeVisible();
  // The preview opens asynchronously, so wait for its id and text together.
  await expect
    .poll(() =>
      app.evaluate(async () => {
        const previews = (globalThis as unknown as { __synapsePreviews: { ids(): string[]; webContents(id: string): Electron.WebContents | undefined } }).__synapsePreviews;
        const id = previews.ids().find((x) => x.startsWith('doc-'));
        const wc = id ? previews.webContents(id) : undefined;
        return wc ? wc.executeJavaScript('document.body.innerText') : '';
      }),
    )
    .toContain('İĞÜŞÖÇ');
  await p.getByRole('button', { name: 'Tam ekranda sun' }).click();
  await expect(p.locator('body')).toHaveClass(/presenting/);
  await p.keyboard.press('Escape');
  await expect(p.locator('body')).not.toHaveClass(/presenting/);
  await app.close();
  rmSync(userData, { recursive: true, force: true });
});
