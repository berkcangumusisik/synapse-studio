// M3 end to end: project index, search, memory in the context packet, workstreams and memory backup.
import { _electron as electron, expect, test } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo, git } from '../helpers/fixtures';

const SHOTS = join('test-results', 'screenshots');

test('index, search, memory and workstreams', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
  const fakes = createFakeAgents();
  const repo = createRepo('etkinlik');
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src/EventList.tsx'), 'export function EventList() { return "Etkinlik listesi"; }\n');
  writeFileSync(join(repo, '.env'), 'API_SECRET=never-index-me\n');
  git(repo, 'add', 'src');
  git(repo, 'commit', '-q', '-m', 'list');
  const plan = '1. Liste ve API ayrı\n\n```synapse-workstreams\n{"workstreams":[{"name":"Arayüz","files":["src/"]},{"name":"API","files":["api.ts"]}]}\n```';
  fakes.configure({ claude: { plan } });
  const backup = join(userData, 'memory-backup.json');
  const app = await electron.launch({
    args: ['.'],
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_PICK_FOLDER: repo, SYNAPSE_TEST_SAVE_PATH: backup },
  });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: /^Türkçe/ }).click();
  await page.getByRole('button', { name: 'Repo bağla' }).click();
  await page.getByRole('button', { name: 'Yerel klasör seç…' }).click();

  await page.getByRole('tab', { name: 'Proje' }).click();
  await expect(page.getByText(/\d+ dosya, \d+ dosya atlandı/)).toBeVisible();
  await page.getByRole('searchbox').or(page.getByRole('textbox', { name: 'Repolarda ara' })).fill('Etkinlik listesi');
  await page.getByRole('button', { name: 'Repolarda ara' }).click();
  await expect(page.locator('.hit').first()).toContainText('src/EventList.tsx');
  await page.getByRole('textbox', { name: 'Repolarda ara' }).fill('never-index-me');
  await page.getByRole('button', { name: 'Repolarda ara' }).click();
  await expect(page.getByText('Sonuç yok.')).toBeVisible();

  await page.getByRole('button', { name: 'Harita oluştur' }).click();
  await expect(page.getByTestId('map-counts')).toContainText('sembol');
  await page.getByRole('button', { name: 'Denetle', exact: true }).click();
  await page.getByRole('combobox', { name: 'Repo' }).last().selectOption({ label: repo.split('/').pop()! });
  await page.getByRole('textbox', { name: 'Not' }).fill('Bileşen adları PascalCase olsun.');
  await page.getByRole('button', { name: 'Ekle', exact: true }).click();
  await expect(page.locator('.memory')).toContainText('Bileşen adları PascalCase olsun.');
  await page.getByRole('button', { name: 'Yedek al' }).click();
  await expect(page.getByText(/Yedek kaydedildi/)).toBeVisible();
  expect(existsSync(backup)).toBe(true);
  expect(readFileSync(backup, 'utf8')).toContain('PascalCase');
  await page.screenshot({ path: join(SHOTS, '07-project-tr.png') });

  await page.getByRole('tab', { name: 'Sohbet' }).click();
  await page.getByRole('radio', { name: 'Görev' }).click();
  await page.getByRole('textbox', { name: 'Mesaj' }).fill('Etkinlik listesine filtre ekle');
  await page.getByRole('button', { name: 'Görev oluştur' }).click();
  const packet = page.getByRole('region', { name: 'Gönderilecek context' });
  await expect(packet).toContainText('Bileşen adları PascalCase olsun.');
  await expect(packet).toContainText('src/EventList.tsx');
  await page.getByRole('button', { name: 'Gönder ve planla' }).click();
  await expect(page.getByRole('region', { name: 'Paralel çalışma' })).toContainText('Arayüz');
  await page.screenshot({ path: join(SHOTS, '08-workstreams-tr.png') });
  // What was sent is exactly what the packet showed, including the memory.
  const turn = fakes.calls().find((c) => c.agent === 'claude' && c.kind === 'turn')!;
  expect(String(turn.text)).toContain('Bileşen adları PascalCase olsun.');
  expect(String(turn.text)).not.toContain('never-index-me');
  await app.close();
  rmSync(userData, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});
