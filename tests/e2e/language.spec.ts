// End-to-end checks on the built app (run `npm run build` first; `npm run test:e2e` does).
// Each test uses a throwaway userData folder and fake agent CLIs on a sealed PATH: no real agent is reachable.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo, type FakeAgents } from '../helpers/fixtures';

const SHOTS = join('test-results', 'screenshots');

let userData: string;
let fakes: FakeAgents;
let repo: string;

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1',
    SYNAPSE_TEST_PATH: fakes.path,
    SYNAPSE_TEST_PICK_FOLDER: repo,
  };
  const app = await electron.launch({ args: ['.'], env });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 });
  return { app, page };
}

const requestLog = (app: ElectronApplication) =>
  app.evaluate(() => [...((globalThis as { __synapseRequestLog?: string[] }).__synapseRequestLog ?? [])]);

const menuLabels = (app: ElectronApplication) => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map((item) => item.label) ?? []);

/** Connect the repository and create a task that ends awaiting approval with a real plan. */
async function createPlannedTask(page: Page, prompt: string) {
  await page.getByRole('button', { name: 'Repo bağla' }).click();
  await page.getByRole('button', { name: 'Yerel klasör seç…' }).click();
  await expect(page.getByRole('navigation').getByText(repo.split('/').pop()!)).toBeVisible();
  await page.getByRole('radio', { name: 'Görev' }).click();
  await page.getByRole('textbox', { name: 'Mesaj' }).fill(prompt);
  await page.getByRole('button', { name: 'Görev oluştur' }).click();
  await expect(page.getByRole('region', { name: 'Gönderilecek context' })).toBeVisible();
  await page.getByRole('button', { name: 'Gönder ve planla' }).click();
  await expect(page.getByRole('region', { name: 'Plan', exact: true })).toBeVisible();
}

test.beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
  fakes = createFakeAgents();
  fakes.configure({
    claude: { plan: '1. Filtre bileşeni ekle\n2. Listeye bağla\n3. Test et', writes: [{ path: 'src/filter.ts', content: 'export const filtre = true;\n' }] },
    codex: { reviews: [{ summary: 'Engelleyici sorun yok.', findings: [{ severity: 'nit', file: 'src/filter.ts', line: 1, evidence: 'İsim Türkçe', impact: 'Yok', fix: 'İsteğe bağlı' }] }] },
  });
  repo = createRepo('etkinlik');
});
test.afterEach(() => {
  rmSync(userData, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});

test('first launch asks for a language once, before anything else', async () => {
  const { app, page } = await launch();
  await expect(page.getByRole('heading', { name: /Dilinizi seçin.*Choose your language/ })).toBeVisible();
  await expect(page.getByRole('radiogroup')).toHaveCount(0);
  await page.screenshot({ path: join(SHOTS, '01-first-launch.png') });
  await page.getByRole('button', { name: /^Türkçe/ }).click();
  await expect(page.getByRole('radiogroup', { name: 'Arayüz dili' }).first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
  expect(await menuLabels(app)).toContain('Görünüm');
  await app.close();

  const second = await launch();
  await expect(second.page.getByRole('radiogroup', { name: 'Arayüz dili' }).first()).toBeVisible();
  await expect(second.page.getByRole('heading', { name: /Dilinizi seçin/ })).toHaveCount(0);
  await second.app.close();
});

test('acceptance: switching language keeps draft, reply language and a real pending plan; preferences persist', async () => {
  const { app, page } = await launch();
  await page.getByRole('button', { name: /^Türkçe/ }).click();
  await createPlannedTask(page, 'Etkinlik listesine filtre ekle');
  // Pending approvals live on the side panel's Agents tab; the chat tab holds the composer.
  const pending = () => page.getByTestId(/^approval-/).filter({ hasText: 'Etkinlik listesine filtre ekle' });
  await page.getByRole('tab', { name: 'Ajanlar' }).click();
  await expect(pending()).toContainText('Onay bekliyor');
  await page.getByRole('tab', { name: 'Sohbet' }).click();

  await page.getByRole('combobox', { name: 'Yanıt dili' }).selectOption('tr');
  const draft = 'Taslak: İstanbul etkinliklerini ılık bir sırayla göster';
  await page.getByRole('textbox', { name: 'Mesaj' }).fill(draft);
  await page.screenshot({ path: join(SHOTS, '02-plan-awaiting-tr.png') });

  const before = (await requestLog(app)).length;
  await page.getByRole('radiogroup', { name: 'Arayüz dili' }).getByRole('radio', { name: 'English' }).click();

  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(draft);
  await expect(page.getByRole('combobox', { name: 'Reply language' })).toHaveValue('tr');
  await expect(page.getByRole('button', { name: 'Approve implementation' })).toBeVisible();
  await page.getByRole('tab', { name: 'Agents' }).click();
  await expect(page.getByRole('heading', { name: 'Pending approvals' })).toBeVisible();
  await expect(pending()).toContainText('Awaiting approval');
  await page.getByRole('tab', { name: 'Chat' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Interface language changed to English.' })).toBeVisible();
  expect(await menuLabels(app)).toContain('View');
  // The switch itself triggers nothing but the preference write: no plan approval, no model call.
  expect((await requestLog(app)).slice(before)).toEqual(['prefs.set']);
  expect(fakes.calls().filter((c) => c.agent === 'claude' && c.kind === 'turn')).toHaveLength(1);
  await page.screenshot({ path: join(SHOTS, '03-plan-awaiting-en.png') });
  await app.close();

  const second = await launch();
  await expect(second.page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(second.page.getByRole('combobox', { name: 'Reply language' })).toHaveValue('tr');
  await second.page.getByRole('tab', { name: 'Agents' }).click();
  await expect(second.page.getByTestId(/^approval-/).filter({ hasText: 'Etkinlik listesine filtre ekle' })).toContainText('Awaiting approval');
  await second.app.close();
});

test('approved task runs implement → review → tests and shows evidence, diff and limits', async () => {
  const { app, page } = await launch();
  await page.getByRole('button', { name: /^Türkçe/ }).click();
  await createPlannedTask(page, 'Etkinlik listesine filtre ekle');
  // The sealed test PATH has node but no npm, so set the repository's test command in the UI.
  const testCommand = page.getByRole('textbox', { name: `Test komutu: ${repo.split('/').pop()}` });
  await expect(testCommand).toHaveValue('npm test');
  await testCommand.fill(`node -e "console.log('testler tamam')"`);
  await page.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByRole('button', { name: 'Kaydet' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Uygulamayı onayla' }).click();
  await expect(page.getByText(/synapse\/etkinlik-listesine-filtre-ekle-.* branch'indeki değişiklikler/)).toBeVisible({ timeout: 20000 });
  // The transcript followed the whole run.
  await expect(page.locator('.timeline__list > li').last()).toBeInViewport();
  await expect(page.getByRole('region', { name: 'Codex review · 1. tur' })).toContainText('İsim Türkçe');
  await expect(page.getByRole('region', { name: 'Testler: ' + repo.split('/').pop() })).toContainText('Geçti');
  await expect(page.getByTestId('limits-codex')).toContainText('Kısa dönem');
  await expect(page.getByTestId('agent-claude')).toContainText('Abonelik: claude.ai / max');
  await page.screenshot({ path: join(SHOTS, '04-task-ready-tr.png') });

  await page.getByRole('tab', { name: 'Diff' }).click();
  await expect(page.locator('.edit__line--add').filter({ hasText: 'export const filtre = true;' })).toBeVisible();
  await page.screenshot({ path: join(SHOTS, '05-diff-tr.png') });

  // The same screens in the dark theme, chosen from the command palette.
  await page.getByRole('button', { name: /Komut paleti/ }).click();
  await page.keyboard.type('Koyu temayı');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('tab', { name: 'Sohbet' }).click();
  await page.screenshot({ path: join(SHOTS, '04b-task-ready-dark.png') });
  await app.close();
});

test('a non-subscription billing source blocks agents in the UI and sends nothing', async () => {
  fakes.configure({ claude: { authStatus: { loggedIn: true, authMethod: 'console_api_key', apiProvider: 'firstParty' } } });
  const { app, page } = await launch();
  await page.getByRole('button', { name: /^Türkçe/ }).click();
  await expect(page.getByTestId('agent-claude')).toContainText('API anahtarı üzerinden ücretlendirildiği');
  await page.getByRole('button', { name: 'Repo bağla' }).click();
  await page.getByRole('button', { name: 'Yerel klasör seç…' }).click();
  await page.getByRole('radio', { name: 'Görev' }).click();
  await page.getByRole('textbox', { name: 'Mesaj' }).fill('x');
  await page.getByRole('button', { name: 'Görev oluştur' }).click();
  await page.getByRole('button', { name: 'Gönder ve planla' }).click();
  await expect(page.getByText('Claude Code durduruldu')).toBeVisible();
  expect(fakes.calls().filter((c) => c.agent === 'claude' && c.kind === 'spawn')).toHaveLength(0);
  await page.screenshot({ path: join(SHOTS, '06-billing-blocked-tr.png') });
  await app.close();
});

test('command palette finds language commands in either language and switches', async () => {
  const { app, page } = await launch();
  await page.getByRole('button', { name: /^Türkçe/ }).click();
  await page.getByRole('button', { name: /Komut paleti/ }).click();
  const input = page.getByRole('combobox', { name: 'Komut yazın' });
  await input.fill('ingilizce');
  const options = page.getByRole('listbox', { name: 'Komut paleti' }).getByRole('option');
  await expect(options).toHaveCount(1);
  await expect(options).toHaveText('Arayüz dilini İngilizce yap');
  await input.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await app.close();
});

test('settings dialog exposes language, reply language, theme and motion', async () => {
  const { app, page } = await launch();
  await page.getByRole('button', { name: /^Türkçe/ }).click();
  await page.getByRole('button', { name: 'Ayarlar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ayarlar' });
  await expect(dialog.getByRole('radiogroup', { name: 'Arayüz dili' })).toBeVisible();
  await expect(dialog.getByTestId('storage-recordings')).toContainText('dosya');
  await dialog.getByRole('checkbox').first().check();
  await dialog.getByRole('button', { name: 'Silinecekleri göster' }).click();
  await expect(dialog.getByRole('alertdialog')).toContainText('Aşağıdaki uygulama klasörlerinden');
  await dialog.getByRole('button', { name: 'Sil' }).click();
  await dialog.getByRole('combobox', { name: 'Tema' }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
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
