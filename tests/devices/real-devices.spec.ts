// Real Android Emulator and iOS Simulator inside Synapse: boot from the UI, live screen, Android input,
// device recording, shut down. Uses no model and no network.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo } from '../helpers/fixtures';

const SHOTS = join('test-results', 'screenshots');
// Device test windows stay visible on purpose only when SYNAPSE_DEVICES_VISIBLE=1.

test('boot a real Android emulator and iOS simulator, see them live, tap Android, record, shut down', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'synapse-dev-'));
  const fakes = createFakeAgents();
  fakes.configure({ claude: { writes: [{ path: 'title.txt', content: 'big\n' }], doneText: 'Tamam.' } });
  const repo = createRepo('android');
  const out = join(userData, 'android.mp4');
  const app = await electron.launch({ args: ['.'], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_SAVE_PATH: out, SYNAPSE_TEST_PICK_FOLDER: repo } });
  const p = await app.firstWindow();
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.getByRole('button', { name: /^Türkçe/ }).click();
  await p.getByRole('button', { name: 'Repo bağla' }).click();
  await p.getByRole('button', { name: 'Yerel klasör seç…' }).click();
  await expect(p.getByRole('textbox', { name: /^Test komutu/ })).toBeVisible();
  await p.getByRole('tab', { name: 'Önizleme' }).click();
  // Real devices live in the device menu of the preview toolbar.
  const openPicker = async () => {
    if (!(await p.getByRole('dialog', { name: 'Önizleme kaynakları' }).isVisible())) await p.getByRole('button', { name: /^Cihaz:/ }).click();
  };
  await openPicker();
  await p.getByRole('dialog', { name: 'Önizleme kaynakları' }).getByRole('button', { name: 'Yeniden denetle' }).click();

  // Android (headless: its screen and input live inside Synapse).
  const android = p.getByTestId('device-Pixel_7');
  await expect(android).toBeVisible({ timeout: 30000 });
  await android.getByRole('button', { name: 'Başlat' }).click();
  await expect.poll(async () => (await openPicker(), await android.textContent()), { timeout: 300000 }).toContain('çalışıyor');
  await p.keyboard.press('Escape');
  const frame = p.getByTestId('device-frame');
  await expect(frame).toBeVisible({ timeout: 60000 });
  await p.waitForTimeout(2000);
  await p.screenshot({ path: join(SHOTS, '16-android-live-tr.png') });
  // Only a short drag on the home screen: the app list would show the user's own apps in pictures and recordings.
  const box = (await frame.boundingBox())!;
  const menu = p.getByRole('dialog', { name: 'Cihaz seçenekleri' });
  await p.getByRole('button', { name: 'Cihaz seçenekleri' }).click();
  await expect(menu.getByRole('button', { name: /Simülatör penceresini aç/ })).toHaveCount(0);
  await menu.getByRole('button', { name: 'Ekranı kaydet' }).click();
  await p.waitForTimeout(1500);
  await p.mouse.move(box.x + box.width / 2, box.y + box.height * 0.5);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height * 0.45, { steps: 4 });
  await p.mouse.up();
  await p.waitForTimeout(2500);
  // As narrow as beside the error panel, the row still holds every recording button.
  await p.setViewportSize({ width: 1000, height: 900 });
  const bar = p.getByRole('toolbar', { name: /Pixel/ });
  await expect.poll(() => bar.evaluate((el) => el.clientWidth)).toBeLessThan(500);
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth && el.clientHeight < 36)).toBe(true);
  // The whole phone stays in view, also when the bars above it wrap.
  const inside = () => frame.evaluate((el) => el.getBoundingClientRect().bottom <= el.parentElement!.getBoundingClientRect().bottom);
  expect(await inside()).toBe(true);
  await p.getByRole('button', { name: 'Ana ekran' }).click();
  await p.waitForTimeout(1500);
  await p.screenshot({ path: join(SHOTS, '17a-android-narrow-tr.png') });
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.getByRole('button', { name: 'Ana ekran' }).click();
  await p.waitForTimeout(2000);
  await p.getByRole('button', { name: 'Kaydı durdur' }).click();
  await expect(p.getByRole('button', { name: 'MP4 olarak kaydet…' })).toBeVisible({ timeout: 120000 });
  await p.getByRole('button', { name: 'MP4 olarak kaydet…' }).click();
  await expect(p.getByText(/Kaydedildi:/)).toBeVisible({ timeout: 60000 });
  expect(statSync(out).size).toBeGreaterThan(10_000);

  // Editing on screen works the same on Android: its own picture, marked, goes out with the request.
  await p.getByRole('button', { name: 'Ekrandan düzenle' }).click();
  const picture = (await p.getByTestId('mark-picture').boundingBox())!;
  await p.mouse.click(picture.x + picture.width / 2, picture.y + picture.height / 3);
  await p.keyboard.type('Bunu büyüt');
  await p.screenshot({ path: join(SHOTS, '17b-android-mark-tr.png') });
  await p.keyboard.press('Enter');
  await expect(p.getByRole('img', { name: 'İşaretlenen ekran görüntüsü' })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => fakes.calls().find((c) => c.kind === 'image')?.mediaType).toBe('image/jpeg');

  await openPicker();
  await android.getByRole('button', { name: 'Kapat' }).click();
  await expect.poll(async () => (await openPicker(), await android.textContent()), { timeout: 60000 }).toContain('kapalı');

  // iOS (screen live here; interaction through the Simulator window).
  // A simulator that is off, so a device the user is already using is never touched.
  const sims = JSON.parse(execFileSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], { encoding: 'utf8' })) as { devices: Record<string, { udid: string; name: string; state: string }[]> };
  const off = Object.values(sims.devices).flat().find((d) => /^iPhone \d+$/.test(d.name) && d.state === 'Shutdown')!;
  await openPicker();
  await p.getByRole('button', { name: /Tümünü göster/ }).click();
  const ios = p.getByTestId(`device-${off.udid}`);
  await ios.getByRole('button', { name: 'Başlat' }).click();
  await expect.poll(async () => (await openPicker(), await ios.textContent()), { timeout: 300000 }).toContain('çalışıyor');
  await p.keyboard.press('Escape');
  await expect(p.getByTestId('device-frame')).toBeVisible({ timeout: 60000 });
  await p.getByRole('button', { name: 'Cihaz seçenekleri' }).click();
  await expect(menu).toContainText('iOS cihazını Simulator penceresinden kontrol edin.');
  await p.waitForTimeout(2000);
  await p.screenshot({ path: join(SHOTS, '18-ios-live-tr.png') });
  await p.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await openPicker();
  await ios.getByRole('button', { name: 'Kapat' }).click();
  await expect.poll(async () => (await openPicker(), await ios.textContent()), { timeout: 60000 }).toContain('kapalı');
  await app.close();
  rmSync(userData, { recursive: true, force: true });
});
