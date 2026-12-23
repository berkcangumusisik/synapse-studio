// One turn with the user's real, signed-in Claude CLI: only the red frame in the picture says which button is meant.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { Store } from '../../src/core/db';
import { AgentManager } from '../../src/core/agents/manager';
import { Attachments } from '../../src/core/attachments';
import { Chats } from '../../src/core/chat';
import { createGit } from '../../src/core/git';
import tr from '../../src/shared/i18n/locales/tr.json';
import { createRepo, git } from '../helpers/fixtures';

it('finds the marked button from the picture and asks before changing it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'synapse-smoke-mark-'));
  const store = new Store(join(dir, 'db.sqlite'));
  const agents = new AgentManager(store, () => {});
  await agents.refresh();
  expect(agents.canRun('claude')).toMatchObject({ ok: true });
  const attachments = new Attachments(join(dir, 'attachments'));
  const chats = new Chats(store, agents, createGit(() => agents.env()), () => {}, () => 'Turkish', { claudeModel: 'haiku', claudeEffort: 'low', saveImage: (image) => attachments.save(image) });
  const repo = createRepo('smoke-mark');
  mkdirSync(join(repo, 'src'));
  const button = (name: string, label: string) => writeFileSync(join(repo, `src/${name}.tsx`), `export const ${name} = () => <button style={{ fontSize: 17, height: 48 }}>${label}</button>;\n`);
  button('ButtonA', 'Alışverişe dön');
  button('ButtonB', 'Siparişi tamamla');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'buttons');
  const record = store.addRepository({ path: repo, name: 'smoke-mark', baseBranch: 'main', testCommand: null });
  const image = `data:image/jpeg;base64,${readFileSync('tests/fixtures/marked-screen.jpg').toString('base64')}`;
  const text = `Bu butonun yüksekliğini 64 yap.\n\n${tr['mark.noteRegion'].replace('{where}', 'iPhone 17e')}`;
  let id = '';
  try {
    const chat = await chats.start({ text, repoIds: [record.id], permission: 'ask', preset: 'eco', image });
    id = chat.id;
    const deadline = Date.now() + 90_000;
    while (store.getTask(chat.id)!.state === 'chatting' && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    const events = store.listEvents(chat.id).map((e) => e.data);
    console.log('[smoke]', store.getTask(chat.id)!.state, JSON.stringify(events.filter((e) => e.kind !== 'user_message')), JSON.stringify(store.getLimits().claude));
    const edit = events.find((e) => e.kind === 'edit');
    if (edit?.kind !== 'edit') throw new Error('no edit card');
    expect(JSON.stringify(edit)).toContain('ButtonB.tsx');
    expect(readFileSync(join(repo, 'src/ButtonB.tsx'), 'utf8')).toContain('height: 48');
    chats.answer(chat.id, edit.id, 'allow');
    while (store.getTask(chat.id)!.state !== 'chat' && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    expect(readFileSync(join(repo, 'src/ButtonB.tsx'), 'utf8')).toContain('height: 64');
    expect(readFileSync(join(repo, 'src/ButtonA.tsx'), 'utf8')).toContain('height: 48');
  } finally {
    if (id && store.getTask(id)?.state !== 'chat') chats.stop(id);
    store.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});
