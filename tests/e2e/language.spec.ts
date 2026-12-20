// End-to-end checks on the built app (run `npm run build` first; `npm run test:e2e` does).
// Each test uses a throwaway userData folder, so real local data is never read or written.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SHOTS = join('test-results', 'screenshots');

async function launch(userData: string): Promise<{ app: ElectronApplication; page: Page }> {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    SYNAPSE_USER_DATA: userData,
    SYNAPSE_E2E_FIXTURES: '1',
  };
  const app = await electron.launch({ args: ['.'], env });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 });
  return { app, page };
}

const requestLog = (app: ElectronApplication) =>
  app.evaluate(() => [...((globalThis as { __synapseRequestLog?: string[] }).__synapseRequestLog ?? [])]);

const menuLabels = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map((item) => item.label) ?? []);

let userData: string;
test.beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
});
test.afterEach(() => rmSync(userData, { recursive: true, force: true }));

test('first launch asks for a language once, before anything else', async () => {
  const { app, page } = await launch(userData);
  await expect(page.getByRole('heading', { name: /Dilinizi seçin.*Choose your language/ })).toBeVisible();
  await expect(page.getByRole('radiogroup')).toHaveCount(0);
  await page.screenshot({ path: join(SHOTS, '01-first-launch.png') });

  await page.getByRole('button', { name: /^Türkçe/ }).click();
  await expect(page.getByRole('radiogroup', { name: 'Arayüz dili' }).first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
  expect(await menuLabels(app)).toContain('Görünüm');
  await app.close();

  const second = await launch(userData);
  await expect(second.page.getByRole('radiogroup', { name: 'Arayüz dili' }).first()).toBeVisible();
  await expect(second.page.getByRole('heading', { name: /Dilinizi seçin/ })).toHaveCount(0);
  await second.app.close();
});

test('acceptance: switching language keeps draft, reply language and pending plan; preferences persist', async () => {
  const { app, page } = await launch(userData);
  await page.getByRole('button', { name: /^Türkçe/ }).click();

  // Agent replies stay Turkish, independent of the interface language.
  const replyLanguage = page.getByRole('combobox', { name: 'Yanıt dili' });
  await replyLanguage.selectOption('tr');

  const draft = 'Taslak: İstanbul etkinlik listesine ılık bir filtre ekle';
  await page.getByRole('textbox', { name: 'Mesaj' }).fill(draft);

  // Test fixture: a plan awaiting approval (the real approval flow arrives in M2).
  const approval = page.getByTestId('approval-fixture-plan-1');
  await expect(approval).toContainText('Onay bekliyor');
  await expect(approval).toContainText('Test verisi');
  await page.screenshot({ path: join(SHOTS, '02-workbench-tr.png') });

  const before = (await requestLog(app)).length;
  await page.getByRole('radiogroup', { name: 'Arayüz dili' }).getByRole('radio', { name: 'English' }).click();

  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Pending approvals' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(draft);
  await expect(page.getByRole('combobox', { name: 'Reply language' })).toHaveValue('tr');
  await expect(approval).toContainText('Awaiting approval');
  await expect(page.getByRole('status')).toHaveText('Interface language changed to English.');
  expect(await menuLabels(app)).toContain('View');
  // The switch itself must not trigger anything but the preference write.
  expect((await requestLog(app)).slice(before)).toEqual(['prefs.set']);
  await page.screenshot({ path: join(SHOTS, '03-workbench-en.png') });
  await app.close();

  const second = await launch(userData);
  await expect(second.page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(second.page.getByRole('combobox', { name: 'Reply language' })).toHaveValue('tr');
  await expect(second.page.getByTestId('approval-fixture-plan-1')).toContainText('Awaiting approval');
  await second.app.close();
});

test('command palette finds language commands in either language and switches', async () => {
  const { app, page } = await launch(userData);
  await page.getByRole('button', { name: /^Türkçe/ }).click();
  await page.getByRole('button', { name: /Komut paleti/ }).click();
  const input = page.getByRole('combobox', { name: 'Bir komut yazın' });
  await input.fill('ingilizce');
  const options = page.getByRole('listbox', { name: 'Komut paleti' }).getByRole('option');
  await expect(options).toHaveCount(1);
  await expect(options).toHaveText('Arayüz dilini İngilizce yap');
  await page.screenshot({ path: join(SHOTS, '04-palette-tr.png') });
  await input.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await app.close();
});

test('settings dialog exposes language, reply language, theme and motion', async () => {
  const { app, page } = await launch(userData);
  await page.getByRole('button', { name: /^Türkçe/ }).click();
  await page.getByRole('button', { name: 'Ayarlar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ayarlar' });
  await expect(dialog.getByRole('radiogroup', { name: 'Arayüz dili' })).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Tema' }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: join(SHOTS, '05-settings-dark-tr.png') });
  // Roving focus: the checked option is the tab stop; arrow keys move and select.
  await dialog.getByRole('radio', { name: 'Türkçe' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  // The dialog's accessible name is now "Settings", so look it up without the Turkish name.
  await expect(page.getByRole('dialog').getByRole('radio', { name: 'English' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await app.close();
});
