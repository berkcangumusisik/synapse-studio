// One direct-chat turn with the user's real, signed-in Claude CLI on a throwaway repository.
// Proves what the fake cannot: "ask" from the hook reaches the host's permission request, and it waits for a person.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { Store } from '../../src/core/db';
import { AgentManager } from '../../src/core/agents/manager';
import { Chats } from '../../src/core/chat';
import { createGit } from '../../src/core/git';
import { createRepo } from '../helpers/fixtures';

const WAIT_MS = Number(process.env.SMOKE_WAIT_MS ?? 75_000); // longer than the CLI's 60 s hook timeout

it('asks before the edit, waits for the answer, streams, and resumes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'synapse-smoke-chat-'));
  const store = new Store(join(dir, 'db.sqlite'));
  const agents = new AgentManager(store, () => {});
  await agents.refresh();
  expect(agents.canRun('claude')).toMatchObject({ ok: true });
  let streamed = 0;
  const chats = new Chats(store, agents, createGit(() => agents.env()), (topic) => topic === 'chat_delta' && streamed++, () => 'Turkish', { claudeModel: 'haiku', claudeEffort: 'low' });
  const repo = createRepo('smoke');
  const record = store.addRepository({ path: repo, name: 'smoke', baseBranch: 'main', testCommand: null });
  const until = async (state: string) => {
    while (store.getTask(chat.id)!.state !== state) await new Promise((r) => setTimeout(r, 100));
  };
  const chat = await chats.start({ text: 'Repo köküne içeriği "merhaba" olan hello.txt dosyasını ekle. Tek cümleyle cevap ver.', repoIds: [record.id], permission: 'ask', preset: 'eco' });
  await until('chat_waiting');
  await new Promise((r) => setTimeout(r, WAIT_MS));
  expect(store.getTask(chat.id)!.state).toBe('chat_waiting');
  expect(existsSync(join(repo, 'hello.txt'))).toBe(false);
  const edit = store.listEvents(chat.id).map((e) => e.data).find((e) => e.kind === 'edit');
  if (edit?.kind !== 'edit') throw new Error('no edit card');
  console.log('[smoke] card', JSON.stringify(edit));
  chats.answer(chat.id, edit.id, 'allow');
  await until('chat');
  console.log('[smoke]', JSON.stringify(store.listEvents(chat.id).map((e) => e.data).filter((e) => e.kind !== 'edit')), 'deltas', streamed);
  expect(readFileSync(join(repo, 'hello.txt'), 'utf8').trim()).toBe('merhaba');
  expect(streamed).toBeGreaterThan(0);
  chats.send(chat.id, 'Az önce hangi dosyayı ekledin? Yalnızca adını yaz.');
  await until('chat');
  const last = store.listEvents(chat.id).map((e) => e.data).filter((e) => e.kind === 'agent_text').at(-1);
  console.log('[smoke] resumed:', JSON.stringify(last));
  expect(JSON.stringify(last)).toContain('hello.txt');
  store.close();
  rmSync(dir, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});
