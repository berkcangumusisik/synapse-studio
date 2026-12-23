/// <reference lib="dom" />
// Records the README demo: a real run of the built app with fake agents (no model is called).
// Native preview views are not part of a page screenshot, so their snapshots are overlaid in the page.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo, git } from '../helpers/fixtures';

const OUT = join('docs', 'screenshots');
const VIDEO = join('test-results', 'demo-video');

async function overlayPreviews(app: ElectronApplication, page: Page) {
  const shots = await app.evaluate(async () => {
    const previews = (globalThis as unknown as {
      __synapsePreviews: { ids(): string[]; webContents(id: string): Electron.WebContents | undefined; bounds(id: string): { x: number; y: number; width: number; height: number; visible: boolean } | undefined };
    }).__synapsePreviews;
    const out: { id: string; x: number; y: number; width: number; height: number; data: string }[] = [];
    for (const id of previews.ids()) {
      const b = previews.bounds(id);
      const wc = previews.webContents(id);
      if (!b || !b.visible || !wc || b.width < 2) continue;
      const image = await wc.capturePage();
      out.push({ id, x: b.x, y: b.y, width: b.width, height: b.height, data: image.toDataURL() });
    }
    return out;
  });
  await page.evaluate((list) => {
    document.querySelectorAll('[data-demo-overlay]').forEach((el: Element) => el.remove());
    // Clip to the scrolling area the previews live in, as the native views are.
    const area = document.querySelector('.pv__stage, .proto-grid, .export__preview, .center__content')?.getBoundingClientRect();
    for (const s of list) {
      const img = document.createElement('img');
      img.dataset.demoOverlay = s.id;
      img.src = s.data;
      const clip = area ? `inset(${Math.max(0, area.top - s.y)}px ${Math.max(0, s.x + s.width - area.right)}px ${Math.max(0, s.y + s.height - area.bottom)}px ${Math.max(0, area.left - s.x)}px round 18px)` : 'none';
      Object.assign(img.style, { position: 'fixed', left: `${s.x}px`, top: `${s.y}px`, width: `${s.width}px`, height: `${s.height}px`, zIndex: '40', pointerEvents: 'none', borderRadius: '18px', clipPath: clip });
      document.body.appendChild(img);
    }
  }, shots);
}

async function shot(app: ElectronApplication, page: Page, name: string) {
  await overlayPreviews(app, page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
}

test('README demo', async () => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const userData = mkdtempSync(join(tmpdir(), 'synapse-demo-'));
  const fakes = createFakeAgents();
  const variant = (key: string, accent: string) =>
    `<!doctype html><html lang="en"><body style="margin:0;font:15px system-ui;background:#0f1115;color:#f4f4f5"><header style="padding:22px 18px 10px"><small style="color:${accent}">VARIANT ${key}</small><h1 style="margin:4px 0 0;font-size:24px">Events this week</h1></header>${['Jazz night', 'Design meetup', 'Open air cinema', 'Street food fest']
      .map((t, i) => `<div style="margin:10px 14px;padding:14px;border-radius:14px;background:#1a1d24;border-left:4px solid ${accent}"><b>${t}</b><div style="color:#9ca3af;font-size:13px">Fri ${18 + i}:00 · Kadıköy</div></div>`)
      .join('')}</body></html>`;
  const filter = "export type Category = 'music' | 'talks' | 'film';\n\nexport function filterEvents<T extends { category: Category }>(events: T[], active: Category | null): T[] {\n  return active ? events.filter((e) => e.category === active) : events;\n}\n";
  const team = [
    { name: 'Filter bar', role: 'frontend', files: ['src/FilterBar.tsx'] },
    { name: 'Events API', role: 'backend', files: ['src/filter.ts'] },
    { name: 'Filter tests', role: 'tests', files: ['src/filter.test.ts'] },
  ];
  const config = {
    claude: {
      planIntro: 'Reading `EventList.tsx` and `types.ts` to plan the change.',
      doneText: 'Done. The filter works on its own and keeps the list unchanged when nothing is selected.',
      plan: `1. Add a **FilterBar** with category chips\n2. Filter events with a small pure function\n3. Cover it with unit tests\n\n\`\`\`synapse-workstreams\n${JSON.stringify({ workstreams: team })}\n\`\`\``,
      streamWrites: {
        'Filter bar': [{ path: 'src/FilterBar.tsx', content: "import type { Category } from './filter';\n\nconst ALL: Category[] = ['music', 'talks', 'film'];\n\nexport function FilterBar({ onPick }: { onPick: (c: Category) => void }) {\n  return ALL.map((c) => <button key={c} onClick={() => onPick(c)}>{c}</button>);\n}\n", thenWaitMs: 7000 }],
        'Events API': [{ path: 'src/filter.ts', content: filter, thenWaitMs: 7000 }],
        'Filter tests': [{ path: 'src/filter.test.ts', content: "import { expect, it } from 'vitest';\nimport { filterEvents } from './filter';\n\nit('keeps everything without a category', () => {\n  expect(filterEvents([], null)).toEqual([]);\n});\n", thenWaitMs: 7000 }],
      },
      variantWrites: { A: [{ path: 'index.html', content: variant('A', '#d97757') }], B: [{ path: 'index.html', content: variant('B', '#5b6cf0') }] },
    },
    codex: {
      reviews: [{ summary: 'No blocking issues. One small naming suggestion.', findings: [{ severity: 'nit', file: 'src/filter.ts', line: 3, evidence: 'Generic name T', impact: 'Readability', fix: 'Rename to E for event' }] }],
      writeFile: 'index.html',
      writeContent: variant('C', '#10a37f'),
    },
  };
  fakes.configure(config);
  const repo = createRepo('events-app');
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(
    join(repo, 'src/EventList.tsx'),
    "import { useState } from 'react';\nimport type { Event } from './types';\n\n/** Upcoming events, newest first. */\nexport function EventList({ events }: { events: Event[] }) {\n  const [query, setQuery] = useState('');\n  const shown = events.filter((e) => e.title.toLowerCase().includes(query.toLowerCase()));\n  return (\n    <section className=\"events\">\n      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder=\"Search events\" />\n      {shown.map((e) => (\n        <article key={e.id}>\n          <h3>{e.title}</h3>\n          <time dateTime={e.date}>{new Date(e.date).toLocaleDateString()}</time>\n        </article>\n      ))}\n    </section>\n  );\n}\n",
  );
  writeFileSync(join(repo, 'src/types.ts'), "export interface Event {\n  id: string;\n  title: string;\n  date: string;\n}\n");
  writeFileSync(
    join(repo, 'server.js'),
    `const s = require('http').createServer((q, r) => { r.setHeader('content-type','text/html; charset=utf-8'); r.end(${JSON.stringify(variant('', '#d97757').replace('VARIANT ', 'LIVE'))}); }).listen(0, '127.0.0.1', () => console.log('Local: http://localhost:' + s.address().port + '/'));`,
  );
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'app');

  const app = await electron.launch({
    args: ['.'],
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_PICK_FOLDER: repo },
    recordVideo: { dir: VIDEO, size: { width: 1440, height: 900 } },
  });
  const p = await app.firstWindow();
  await p.setViewportSize({ width: 1440, height: 900 });
  const pause = (ms = 900) => p.waitForTimeout(ms);

  await pause(600);
  await p.getByRole('button', { name: /^English/ }).click();
  await pause();
  await p.getByRole('button', { name: 'Connect repository' }).click();
  await pause(500);
  await p.getByRole('button', { name: 'Choose local folder…' }).click();
  await pause();
  // Open a file: VS Code colours and Seti icons.
  // The demo machine has node but not npm on the sealed PATH.
  const tests = p.getByRole('textbox', { name: /^Test command/ });
  await tests.fill(`node -e "console.log('12 tests passed')"`);
  await p.getByRole('button', { name: 'Save' }).click();
  await p.getByRole('button', { name: 'src', exact: true }).click();
  await pause(500);
  await p.getByRole('button', { name: 'EventList.tsx' }).click();
  await pause(1400);
  await shot(app, p, 'editor');

  // A task: context, plan, approval, implementation, review, tests.
  await p.getByRole('radio', { name: 'Task' }).click();
  await p.getByRole('textbox', { name: 'Message' }).pressSequentially('Add category filters to the event list', { delay: 25 });
  await pause(500);
  await p.getByRole('button', { name: 'Create task' }).click();
  await pause(1200);
  await p.getByRole('button', { name: 'Send and plan' }).click();
  await expect(p.getByRole('region', { name: 'Plan', exact: true })).toBeVisible();
  await pause(1400);
  await shot(app, p, 'plan');
  await p.getByRole('button', { name: 'Approve implementation' }).click();
  // The specialists work in parallel; the office follows them.
  await p.getByRole('tab', { name: 'Office' }).click();
  await p.getByRole('tab', { name: /^Agents/ }).click();
  await pause(5200);
  await shot(app, p, 'office');
  await p.getByRole('tab', { name: 'Chat', exact: true }).click();
  await expect(p.getByText(/uncommitted|not committed|commit/i).first()).toBeVisible({ timeout: 30_000 });
  await pause(1500);
  await shot(app, p, 'workbench-dark');
  await p.getByRole('tab', { name: 'Changes' }).click();
  await pause(1500);
  await shot(app, p, 'changes');

  // A direct chat with one developer: the edit waits for permission.
  fakes.configure({ ...config, claude: { ...config.claude, doneText: 'Renamed `T` to `E`. Nothing else changed:\n\n- same behaviour\n- same tests', writes: [{ path: 'src/filter.ts', content: filter.replace('<T extends', '<E extends').replaceAll('T[]', 'E[]') }] } });
  const send = (command: string) => app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0]!.webContents.send('menu:command', c), command);
  await send('quick-open');
  await pause(400);
  await p.keyboard.type('filter', { delay: 60 });
  await expect(p.locator('.palette__option', { hasText: 'src' }).first()).toBeVisible();
  await pause(700);
  await p.locator('.palette__option', { hasText: /^filter\.ts/ }).click();
  await expect(p.locator('.view-lines')).toContainText('filterEvents');
  await pause(900);
  // Select the function and ask for a change, as in Cursor.
  await p.locator('.view-line', { hasText: 'export function' }).click({ position: { x: 4, y: 8 } });
  await p.keyboard.press('Shift+ArrowDown');
  await p.keyboard.press('Shift+ArrowDown');
  await pause(500);
  await send('inline-edit');
  await p.getByRole('textbox', { name: 'What should change in this code?' }).pressSequentially('Rename the generic T to E', { delay: 35 });
  await pause(500);
  await shot(app, p, 'ask');
  await p.keyboard.press('Enter');
  const review = p.getByRole('region', { name: /^Proposed change/ });
  await expect(review.locator('.view-lines').last()).toContainText('filterEvents');
  await pause(1900);
  await shot(app, p, 'chat');
  await review.getByRole('button', { name: 'Accept' }).click();
  await expect(p.getByText('same behaviour')).toBeVisible();
  await pause(1200);

  // The user's own shell.
  await p.getByRole('button', { name: 'Show terminal' }).click();
  await expect(p.getByTestId('shell').locator('.xterm-rows')).toContainText('$');
  await p.keyboard.type('git status --short\n', { delay: 40 });
  await pause(1500);
  await shot(app, p, 'terminal');
  await p.getByRole('button', { name: 'Hide terminal' }).click();

  // Preview the dev server on a phone, two locales side by side.
  await p.getByRole('tab', { name: 'Preview' }).click();
  await pause(600);
  await p.getByRole('textbox', { name: /^Dev server command/ }).fill('node server.js');
  await p.getByRole('button', { name: 'Start' }).click();
  await expect(p.getByText(/Running · http/)).toBeVisible({ timeout: 20_000 });
  await pause(1500);
  await shot(app, p, 'preview');

  // Three prototypes.
  await p.getByRole('tab', { name: 'Prototypes' }).click();
  await pause(600);
  await p.getByRole('textbox', { name: 'Brief' }).fill('Weekly events screen');
  await p.getByRole('combobox', { name: /Provider C/ }).selectOption('codex');
  await p.getByRole('button', { name: 'Create set' }).click();
  await pause(600);
  await p.getByRole('button', { name: /Send and generate/ }).click();
  await expect(p.getByTestId('variant-C')).toContainText(/Ready/i, { timeout: 30_000 });
  await pause(1800);
  await shot(app, p, 'prototypes');

  await p.getByRole('tab', { name: 'Project' }).click();
  await pause(1500);
  await shot(app, p, 'project');
  await app.close();
  const video = await p.video()?.path();
  if (video) copyFileSync(video, join('docs', 'media', 'demo.webm'));
});
