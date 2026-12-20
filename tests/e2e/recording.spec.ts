// M6 acceptance: a 20-second portrait walkthrough from an event list to a detail screen, paused during setup,
// resumed and exported. The paused interval and an unrelated window on top must not appear in the MP4.
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo, git } from '../helpers/fixtures';

const SHOTS = join('test-results', 'screenshots');
const inPreview = (app: ElectronApplication, id: string, js: string) =>
  app.evaluate((_e, [id, js]) => {
    const wc = (globalThis as unknown as { __synapsePreviews: { webContents(id: string): Electron.WebContents | undefined } }).__synapsePreviews.webContents(id);
    return wc ? wc.executeJavaScript(js) : null;
  }, [id, js] as const);

/** Mean colour of frames sampled every 0.5 s. */
function frameColours(file: string): { r: number; g: number; b: number }[] {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'fps=2,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const out = [];
  for (let i = 0; i + 2 < raw.length; i += 3) out.push({ r: raw[i]!, g: raw[i + 1]!, b: raw[i + 2]! });
  return out;
}

test('acceptance: 20 s portrait walkthrough, paused during setup, exported as H.264 MP4', async () => {
  test.setTimeout(180_000);
  const userData = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
  const fakes = createFakeAgents();
  const repo = createRepo('kayit');
  mkdirSync(join(repo, 'public'));
  // List screen is blue, detail screen is yellow, so frames can be told apart by colour.
  writeFileSync(
    join(repo, 'server.js'),
    `const page = '<!doctype html><meta name=viewport content="width=device-width"><style>body{margin:0;font:20px system-ui;transition:background .3s}.list{background:#2a6fdb;color:#fff;min-height:100vh}.detail{background:#f2c200;min-height:100vh}a{color:inherit;display:block;padding:24px;border-bottom:1px solid #fff4}</style><body class=list><div id=v><h1 style="padding:24px;margin:0">Etkinlikler</h1><a href="#d" id=item onclick="document.body.className=\\'detail\\';v.innerHTML=\\'<h1 style=padding:24px>Caz Gecesi</h1><p style=padding:0_24px>21 Aralık</p>\\'">Caz Gecesi</a><a>Sergi</a></div></body>';
require('http').createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(page); }).listen(0, '127.0.0.1', function () { console.log('Local: http://localhost:' + this.address().port + '/'); });`,
  );
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'app');
  const out = join(userData, 'walkthrough.mp4');
  const app = await electron.launch({ args: ['.'], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_PICK_FOLDER: repo, SYNAPSE_TEST_SAVE_PATH: out } });
  const p = await app.firstWindow();
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.getByRole('button', { name: /^Türkçe/ }).click();
  await p.getByRole('button', { name: 'Repo bağla' }).click();
  await p.getByRole('button', { name: 'Yerel klasör seç…' }).click();
  await p.getByRole('tab', { name: 'Önizleme' }).click();
  await p.getByRole('textbox', { name: /Dev server komutu/ }).fill('node server.js');
  await p.getByRole('button', { name: 'Başlat' }).click();
  await expect(p.getByText(/Çalışıyor · http/)).toBeVisible({ timeout: 20000 });
  await expect.poll(() => inPreview(app, 'preview-0', 'document.body.className')).toBe('list');

  // Show the capture boundary first, then start.
  await p.getByRole('button', { name: '● Kaydet' }).click();
  await expect(p.getByText('Çerçevedeki önizleme kaydedilecek.')).toBeVisible();
  await expect(p.locator('.preview-grid--armed')).toBeVisible();
  await p.screenshot({ path: join(SHOTS, '13-recording-armed-tr.png') });
  await p.getByRole('button', { name: 'Kaydı başlat' }).click();
  await expect(p.getByRole('button', { name: 'Duraklat' })).toBeVisible();

  // An unrelated window on top of the preview: must never be recorded.
  await app.evaluate(({ BrowserWindow }) => {
    const w = new BrowserWindow({ width: 300, height: 300, x: 500, y: 300, alwaysOnTop: true, frame: false, backgroundColor: '#ff0000', show: false, focusable: false, webPreferences: { sandbox: true } });
    w.setOpacity(process.env.SYNAPSE_TEST_QUIET === '1' ? 0.01 : 1);
    w.showInactive();
    void w.loadURL('data:text/html,<body style="background:red"></body>');
    // Kept short so it does not linger on the developer's screen; it overlaps the preview while recording.
    setTimeout(() => !w.isDestroyed() && w.destroy(), 3000);
  });

  await p.waitForTimeout(8000); // list screen
  await p.getByRole('button', { name: 'Duraklat' }).click();
  // "Setup" while paused: a green state that must not appear in the recording.
  await inPreview(app, 'preview-0', 'document.body.style.background="#00c000"; document.querySelector(".list") && (document.body.className="setup")');
  await p.waitForTimeout(3000);
  await inPreview(app, 'preview-0', 'document.body.style.background=""; document.body.className="list"');
  await p.waitForTimeout(400);
  await p.getByRole('button', { name: 'Devam et' }).click();
  await p.waitForTimeout(4000); // list again
  await inPreview(app, 'preview-0', 'document.getElementById("item").click()'); // real tap → detail screen
  await p.waitForTimeout(8000); // detail screen
  await p.getByRole('button', { name: 'Kaydı durdur' }).click();
  await expect(p.getByTestId('rec-video')).toBeVisible();
  await expect(p.getByTestId('rec-length')).toContainText(/Uzunluk: (19|2\d)/, { timeout: 15000 });
  await p.screenshot({ path: join(SHOTS, '14-recording-review-tr.png') });
  await p.getByRole('button', { name: 'MP4 olarak kaydet…' }).click();
  await expect(p.getByText(/Kaydedildi:/)).toBeVisible({ timeout: 60000 });
  await app.close();

  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,profile,width,height:format=duration', '-of', 'json', out], { encoding: 'utf8' }));
  const stream = probe.streams[0];
  expect(stream.codec_name).toBe('h264');
  expect(stream.height).toBeGreaterThan(stream.width); // portrait kept
  const duration = Number(probe.format.duration);
  expect(duration).toBeGreaterThan(18.5);
  expect(duration).toBeLessThan(22);
  expect(JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'json', out], { encoding: 'utf8' })).streams).toEqual([]); // no audio

  const colours = frameColours(out);
  const isGreen = (c: { r: number; g: number; b: number }) => c.g > 120 && c.r < 80 && c.b < 80;
  const isRed = (c: { r: number; g: number; b: number }) => c.r > 150 && c.g < 60 && c.b < 60;
  const isBlue = (c: { r: number; g: number; b: number }) => c.b > c.r + 40;
  const isYellow = (c: { r: number; g: number; b: number }) => c.r > 150 && c.g > 120 && c.b < 90;
  expect(colours.filter(isGreen)).toEqual([]); // paused interval absent
  expect(colours.filter(isRed)).toEqual([]); // unrelated window absent
  expect(isBlue(colours[1]!)).toBe(true); // starts on the list
  expect(isYellow(colours.at(-2)!)).toBe(true); // ends on the detail screen
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(duration - 2), '-i', out, '-frames:v', '1', join(SHOTS, '15-recording-last-frame.png')]);
  rmSync(userData, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});
