// Direct chat end to end: streaming reply, inline edit permission, refusal, accept mode, stop and Codex review.
import { _electron as electron, expect, test } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo } from '../helpers/fixtures';

test('chat with a developer and decide on each edit', async () => {
  const fakes = createFakeAgents();
  const file = (content: string) => ({ claude: { writes: [{ path: 'src/a.ts', content }], doneText: '**Bitti.** `a.ts` hazır.' }, codex: { reviews: [{ summary: 'Sorun yok.', findings: [] }] } });
  fakes.configure(file('export const a = 1;\n'));
  const repo = createRepo('chat');
  const app = await electron.launch({
    args: ['.'],
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: mkdtempSync(join(tmpdir(), 'synapse-chat-e2e-')), SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_PICK_FOLDER: repo },
  });
  const p = await app.firstWindow();
  await p.getByRole('button', { name: /^Türkçe/ }).click();
  await p.getByRole('button', { name: 'Repo bağla' }).click();
  await p.getByRole('button', { name: 'Yerel klasör seç…' }).click();
  await expect(p.getByRole('textbox', { name: /^Test komutu/ })).toBeVisible();

  // Pick the developer, send with Enter: the edit waits as a card and nothing is written yet.
  const box = p.getByRole('textbox', { name: 'Mesaj' });
  await p.getByRole('combobox', { name: 'Kiminle konuşuyorsunuz' }).selectOption('backend');
  await box.fill('a dosyasını ekle');
  await box.press('Enter');
  const card = p.getByRole('region', { name: 'Düzenleme: src/a.ts' });
  await expect(card.getByText('export const a = 1;')).toBeVisible();
  expect(existsSync(join(repo, 'src/a.ts'))).toBe(false);
  await p.getByRole('tab', { name: 'Ofis' }).click();
  await expect(p.getByTestId('desk-backend')).toContainText('Sizi bekliyor');

  // Digits typed into a field are text, even as its first character; a hidden card cannot be answered either.
  const reason = p.getByRole('textbox', { name: 'Ne yapılsın? (isteğe bağlı)' });
  for (const field of [reason, box]) {
    await field.press('2');
    await field.press('1');
    await expect(field).toHaveValue('21');
    await field.fill('');
  }
  await p.getByRole('tab', { name: /^Ajanlar/ }).click();
  await p.keyboard.press('1');
  await p.getByRole('tab', { name: 'Sohbet' }).click();
  await expect(card.getByRole('button', { name: 'Evet', exact: true })).toBeVisible();
  await expect(p.getByRole('combobox', { name: 'Düzenleme izni' })).toHaveValue('ask');
  expect(existsSync(join(repo, 'src/a.ts'))).toBe(false);
  await p.keyboard.press('1');
  await expect(p.getByText('Bitti.')).toBeVisible();
  expect(readFileSync(join(repo, 'src/a.ts'), 'utf8')).toBe('export const a = 1;\n');

  // Codex reviews what changed, on request.
  await p.getByRole('button', { name: "Codex'e review ettir" }).click();
  await expect(p.getByText('Sorun yok.')).toBeVisible();

  // Refuse with feedback: the file stays as it was.
  fakes.configure(file('export const a = 2;\n'));
  await box.fill('iki yap');
  await box.press('Enter');
  await p.getByRole('textbox', { name: 'Ne yapılsın? (isteğe bağlı)' }).fill('Üç olsun');
  await p.getByRole('button', { name: 'Hayır' }).click();
  await expect(p.getByText('Reddettiniz: Üç olsun')).toBeVisible();
  await expect(p.getByText('Bitti.')).toHaveCount(2);
  expect(readFileSync(join(repo, 'src/a.ts'), 'utf8')).toBe('export const a = 1;\n');

  // Esc stops a waiting turn; the card can no longer be answered.
  await box.fill('tekrar dene');
  await box.press('Enter');
  await expect(p.getByRole('button', { name: 'Evet', exact: true })).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(p.getByText('Yanıtlanmadan durduruldu, dosya değişmedi')).toBeVisible();

  // Shift+Tab switches to accepting edits: no card, but the diff is still shown.
  await box.focus();
  await box.press('Shift+Tab');
  await expect(p.getByRole('combobox', { name: 'Düzenleme izni' })).toHaveValue('accept');
  await box.fill('uygula');
  await box.press('Enter');
  await expect(p.getByText('Bitti.')).toHaveCount(3);
  expect(readFileSync(join(repo, 'src/a.ts'), 'utf8')).toBe('export const a = 2;\n');
  // Scrolling up stops following; the place is kept.
  await p.setViewportSize({ width: 1200, height: 640 });
  await p.locator('.chat__scroll').hover();
  await p.mouse.wheel(0, -4000);
  await expect(p.getByText('a dosyasını ekle').last()).toBeInViewport();
  await p.getByRole('tab', { name: /^Ajanlar/ }).click();
  await p.getByRole('tab', { name: 'Sohbet' }).click();
  await expect(p.getByText('a dosyasını ekle').last()).toBeInViewport();
  await p.locator('.chat__scroll').hover();
  await p.mouse.wheel(0, 9000);
  await expect(p.getByText('Bitti.').last()).toBeInViewport();
  // Leaving and returning to the chat keeps the latest message in view.
  await p.getByRole('tab', { name: /^Ajanlar/ }).click();
  await p.getByRole('tab', { name: 'Sohbet' }).click();
  await expect(p.getByText('Bitti.').last()).toBeInViewport();
  await p.getByRole('tab', { name: 'Diff', exact: true }).click();
  await expect(p.locator('.diff-file')).toHaveCount(1);
  await p.screenshot({ path: join('test-results', 'screenshots', '30-chat-tr.png') });
  // Long titles and long lines of code stay inside the panel instead of pushing it out of its place.
  fakes.configure(file(`export const a = '${'x'.repeat(400)}';\n`));
  await p.getByRole('button', { name: 'Yeni sohbet' }).click();
  await box.fill(`Uzun başlık ${'kelime '.repeat(30)}`);
  await box.press('Enter');
  await expect(p.getByRole('button', { name: 'Evet', exact: true })).toBeVisible();
  expect(await p.locator('.chat__scroll').evaluate((el) => [el.scrollLeft, el.scrollWidth - el.clientWidth])).toEqual([0, 0]);
  await app.close();
});
