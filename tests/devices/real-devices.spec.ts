// Real Android Emulator and iOS Simulator inside Synapse: boot from the UI, live screen, Android input,
// device recording, shut down. Uses no model and no network.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents } from '../helpers/fixtures';

const SHOTS = join('test-results', 'screenshots');
// Device test windows stay visible on purpose only when SYNAPSE_DEVICES_VISIBLE=1.

test('boot a real Android emulator and iOS simulator, see them live, tap Android, record, shut down', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'synapse-dev-'));
  const fakes = createFakeAgents();
  const out = join(userData, 'android.mp4');
  const app = await electron.launch({ args: ['.'], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_SAVE_PATH: out } });
  const p = await app.firstWindow();
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.getByRole('button', { name: /^Türkçe/ }).click();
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
  // Swipe up on the home screen opens the app drawer; then go Home again.
  const box = (await frame.boundingBox())!;
  await p.getByRole('button', { name: '● Kaydet' }).click();
  await p.waitForTimeout(1500);
  await p.mouse.move(box.x + box.width / 2, box.y + box.height * 0.8);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height * 0.25, { steps: 8 });
  await p.mouse.up();
  await p.waitForTimeout(2500);
  await p.screenshot({ path: join(SHOTS, '17-android-after-swipe-tr.png') });
  await p.getByRole('button', { name: 'Ana ekran' }).click();
  await p.waitForTimeout(2000);
  await p.getByRole('button', { name: 'Kaydı durdur' }).click();
  await expect(p.getByRole('button', { name: 'MP4 olarak kaydet…' })).toBeVisible({ timeout: 120000 });
  await p.getByRole('button', { name: 'MP4 olarak kaydet…' }).click();
  await expect(p.getByText(/Kaydedildi:/)).toBeVisible({ timeout: 60000 });
  expect(statSync(out).size).toBeGreaterThan(10_000);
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
  await expect(p.getByText(/Simulator penceresini kullanın/)).toBeVisible();
  await p.waitForTimeout(2000);
  await p.screenshot({ path: join(SHOTS, '18-ios-live-tr.png') });
  await openPicker();
  await ios.getByRole('button', { name: 'Kapat' }).click();
  await expect.poll(async () => (await openPicker(), await ios.textContent()), { timeout: 60000 }).toContain('kapalı');
  await app.close();
  rmSync(userData, { recursive: true, force: true });
});
