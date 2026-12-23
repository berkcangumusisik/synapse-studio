// Direct chat against real git repositories and the fake Claude CLI.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TaskEventData, TaskState } from '@shared/tasks';
import type { ChatPermission } from '@shared/modes';
import { Store } from '../../src/core/db';
import { AgentManager } from '../../src/core/agents/manager';
import { TaskEngine } from '../../src/core/tasks';
import { Chats, plainMentions } from '../../src/core/chat';
import { createGit } from '../../src/core/git';
import { agentEnv } from '../../src/core/agents/env';
import { diffLines, previewEdit } from '../../src/core/edit-preview';
import { createFakeAgents, createRepo, git, type FakeAgents } from '../helpers/fixtures';

let dir: string;
let repo: string;
let store: Store;
let fakes: FakeAgents;
let engine: TaskEngine;
let chats: Chats;
let deltas: string[];

async function setup(config: Parameters<FakeAgents['configure']>[0]) {
  fakes.configure(config);
  const agents = new AgentManager(store, () => {}, () => Promise.resolve(fakes.path));
  await agents.refresh();
  const run = createGit(() => agentEnv(fakes.path));
  engine = new TaskEngine(store, agents, run, () => {}, () => 'tr');
  deltas = [];
  chats = new Chats(store, agents, run, (topic, payload) => topic === 'chat_delta' && deltas.push((payload as { chunk: string }).chunk), () => engine.replyLanguage(), {
    review: (task) => engine.reviewChat(task),
    stopReview: (id) => engine.stopChatReview(id),
  });
}
const start = (permission: ChatPermission = 'ask', text = 'README ekle') =>
  chats.start({ text, repoIds: [store.addRepository({ path: repo, name: 'app', baseBranch: 'main', testCommand: null }).id], permission, preset: 'eco' });
const events = (id: string) => store.listEvents(id).map((e) => e.data);
const of = <K extends TaskEventData['kind']>(id: string, kind: K) => events(id).filter((e): e is Extract<TaskEventData, { kind: K }> => e.kind === kind);
async function until(id: string, state: TaskState) {
  const started = Date.now();
  while (store.getTask(id)!.state !== state) {
    if (Date.now() - started > 15000) throw new Error(`state ${store.getTask(id)!.state}: ${JSON.stringify(events(id))}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}
const spawns = () => fakes.calls().filter((c) => c.agent === 'claude' && c.kind === 'spawn');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'synapse-chat-'));
  repo = createRepo();
  store = new Store(join(dir, 'db.sqlite'));
  fakes = createFakeAgents(dir);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});

const edit = { claude: { writes: [{ path: 'notes.md', content: 'merhaba\n' }], doneText: 'Bitti.' } };

describe('direct chat', () => {
  it('writes nothing until the edit is allowed, on the current branch, and resumes the conversation', async () => {
    await setup(edit);
    const chat = await start();
    await until(chat.id, 'chat_waiting');
    const [asked] = of(chat.id, 'edit');
    expect(asked).toMatchObject({ tool: 'Write', auto: false, preview: { created: true, added: 1, removed: 0 } });
    expect(existsSync(join(repo, 'notes.md'))).toBe(false);
    chats.answer(chat.id, asked!.id, 'allow');
    await until(chat.id, 'chat');
    expect(readFileSync(join(repo, 'notes.md'), 'utf8')).toBe('merhaba\n');
    expect(git(repo, 'branch', '--show-current')).toBe('main');
    expect(git(repo, 'log', '--oneline').split('\n')).toHaveLength(1);
    expect(of(chat.id, 'agent_text').at(-1)!.text).toBe('Bitti.');
    expect(deltas.join('')).toBe('Bitti.');

    const session = store.getTask(chat.id)!.claudeSession;
    chats.send(chat.id, 'devam');
    await until(chat.id, 'chat_waiting');
    expect(spawns()[1]!.resume).toBe(session);
    expect(spawns()[1]!.args).toEqual(expect.arrayContaining(['--model', 'haiku']));
    chats.stop(chat.id);
    await until(chat.id, 'chat');
  });

  it('refusing keeps the file, passes the feedback on, and forbidden calls never ask', async () => {
    await setup({ claude: { ...edit.claude, forbiddenWrites: [{ path: '.env', content: 'x' }, { path: '/tmp/synapse-outside.txt', content: 'x' }] } });
    const chat = await start();
    await until(chat.id, 'chat_waiting');
    chats.answer(chat.id, of(chat.id, 'edit')[0]!.id, 'deny', 'Türkçe yaz');
    await until(chat.id, 'chat');
    expect(existsSync(join(repo, 'notes.md'))).toBe(false);
    expect(fakes.calls().find((c) => c.kind === 'permission')).toMatchObject({ decision: 'deny', message: expect.stringContaining('Türkçe yaz') });
    expect(of(chat.id, 'edit')).toHaveLength(1); // no card for .env, the outside path or Bash
    expect(of(chat.id, 'tool').filter((t) => t.decision === 'deny').map((t) => t.name)).toEqual(['Write', 'Write', 'Bash']);
    expect(existsSync(join(repo, '.env'))).toBe(false);
  });

  it('refuses an approved edit when the file changed in the meantime', async () => {
    await setup({ claude: { writes: [{ path: 'README.md', content: 'yeni\n' }] } });
    const chat = await start();
    await until(chat.id, 'chat_waiting');
    writeFileSync(join(repo, 'README.md'), 'benim değişikliğim\n');
    chats.answer(chat.id, of(chat.id, 'edit')[0]!.id, 'allow');
    await until(chat.id, 'chat');
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('benim değişikliğim\n');
  });

  it('allow_all accepts later edits in this chat and still shows them', async () => {
    await setup({ claude: { writes: [{ path: 'a.txt', content: 'a\n' }, { path: 'b.txt', content: 'b\n' }] } });
    const chat = await start();
    await until(chat.id, 'chat_waiting');
    chats.answer(chat.id, of(chat.id, 'edit')[0]!.id, 'allow_all');
    await until(chat.id, 'chat');
    expect(store.getTask(chat.id)!.mode.permission).toBe('accept');
    expect(of(chat.id, 'edit').map((e) => e.auto)).toEqual([false, true]);
    expect(existsSync(join(repo, 'b.txt'))).toBe(true);
  });

  it('plan mode is read-only and ends with a plan', async () => {
    await setup({ claude: { plan: '1. Oku' } });
    const chat = await start('plan');
    await until(chat.id, 'chat');
    expect(spawns()[0]!.mode).toBe('plan');
    expect(of(chat.id, 'plan')).toEqual([{ kind: 'plan', text: '1. Oku' }]);
    expect(existsSync(join(repo, 'PLAN_WRITE.txt'))).toBe(false);
  });

  it('stopping expires the open request and ends the process', async () => {
    await setup(edit);
    const chat = await start();
    await until(chat.id, 'chat_waiting');
    const id = of(chat.id, 'edit')[0]!.id;
    chats.stop(chat.id);
    await until(chat.id, 'chat');
    expect(of(chat.id, 'edit_answer')).toEqual([{ kind: 'edit_answer', id, decision: 'expired' }]);
    expect(() => chats.answer(chat.id, id, 'allow')).toThrow('permission_expired');
    expect(existsSync(join(repo, 'notes.md'))).toBe(false);
    expect(of(chat.id, 'error')).toHaveLength(0);
  });

  it('never starts a session on API-key billing', async () => {
    await setup({ claude: { ...edit.claude, authStatus: { loggedIn: true, authMethod: 'console_api_key', apiProvider: 'firstParty' } } });
    const chat = await start();
    expect(chat.state).toBe('chat');
    expect(of(chat.id, 'stopped')).toEqual([{ kind: 'stopped', agent: 'claude', reason: 'api_key' }]);
    expect(spawns()).toHaveLength(0);
  });

  it('does not write while a task works in the repository, and tasks wait for a chat turn', async () => {
    await setup(edit);
    const chat = await start();
    await until(chat.id, 'chat_waiting');
    const task = engine.create({ prompt: 'Görev', repoIds: chat.repoIds, responseLanguage: 'follow' });
    store.updateTask(task.id, { state: 'awaiting_approval', plan: 'x' });
    await engine.approve(task.id);
    expect(of(task.id, 'error')).toEqual([{ kind: 'error', message: `queue:${chat.title}` }]);
    chats.stop(chat.id);
    await until(chat.id, 'chat');
    store.updateTask(task.id, { state: 'implementing' });
    chats.send(chat.id, 'tekrar');
    await until(chat.id, 'chat');
    expect(of(chat.id, 'edit')).toHaveLength(1);
    expect(existsSync(join(repo, 'notes.md'))).toBe(false);
  });

  it('continues in a new session when the CLI lost the old one', async () => {
    await setup(edit);
    const chat = await start('accept');
    await until(chat.id, 'chat');
    fakes.configure({ claude: { ...edit.claude, lostSession: store.getTask(chat.id)!.claudeSession! } });
    chats.send(chat.id, 'devam');
    while (of(chat.id, 'agent_text').length < 2) await new Promise((r) => setTimeout(r, 15));
    await until(chat.id, 'chat');
    expect(spawns().map((s) => Boolean(s.resume))).toEqual([false, true, false]);
    expect(of(chat.id, 'error')).toEqual([{ kind: 'error', message: 'session_lost' }]); // said, not hidden
    expect(of(chat.id, 'user_message')).toHaveLength(2);
  });

  it('Codex reviews the chat changes on request', async () => {
    await setup({ ...edit, codex: { reviews: [{ summary: 'Sorun yok.', findings: [] }] } });
    const chat = await start('accept');
    await until(chat.id, 'chat');
    await chats.review(chat.id);
    expect(store.getTask(chat.id)!.state).toBe('chat');
    expect(of(chat.id, 'review')).toMatchObject([{ summary: 'Sorun yok.' }]);
  });

  it('after a restart open requests are expired and the chat can go on', async () => {
    await setup({});
    const chat = await start();
    await until(chat.id, 'chat');
    store.addEvent(chat.id, { kind: 'edit', id: 'e1', tool: 'Write', path: '/x', preview: { lines: [], added: 0, removed: 0, created: true, truncated: false }, auto: false });
    store.updateTask(chat.id, { state: 'chat_waiting' });
    engine.recoverAfterRestart();
    chats.recoverAfterRestart();
    expect(store.getTask(chat.id)!.state).toBe('chat');
    expect(of(chat.id, 'edit_answer')).toEqual([{ kind: 'edit_answer', id: 'e1', decision: 'expired' }]);
  });
});

describe('checkpoints', () => {
  const turn = async (id: string, content: string) => {
    fakes.configure({ claude: { writes: [{ path: 'README.md', content }, { path: 'src/new.ts', content }] } });
    chats.send(id, content);
    await until(id, 'chatting');
    await until(id, 'chat');
  };
  const message = (id: string, n: number) => store.listEvents(id).filter((e) => e.data.kind === 'user_message')[n]!.id;

  it('puts files back to before a message, removes files it created, and tells Claude', async () => {
    await setup({});
    const chat = await start('accept');
    await until(chat.id, 'chat');
    await turn(chat.id, 'bir\n');
    await turn(chat.id, 'iki\n');
    expect(chats.rewind(chat.id, message(chat.id, 2)).restored).toHaveLength(2);
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('bir\n');
    chats.rewind(chat.id, message(chat.id, 1));
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('# sample\n');
    expect(existsSync(join(repo, 'src/new.ts'))).toBe(false);
    expect(git(repo, 'status', '--porcelain')).toBe('');
    fakes.configure({});
    chats.send(chat.id, 'devam');
    await until(chat.id, 'chat');
    expect(String(fakes.calls().filter((c) => c.kind === 'turn').at(-1)!.text)).toMatch(/undid your earlier edits.*README\.md/s);
  });
  it('never touches a file the user changed afterwards', async () => {
    await setup({});
    const chat = await start('accept');
    await until(chat.id, 'chat');
    await turn(chat.id, 'bir\n');
    writeFileSync(join(repo, 'README.md'), 'benim\n');
    const result = chats.rewind(chat.id, message(chat.id, 1));
    expect(result.skipped.map((p) => p.split('/').pop())).toEqual(['README.md']);
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('benim\n');
    expect(existsSync(join(repo, 'src/new.ts'))).toBe(false);
  });
  it('is refused while the chat or a task is working', async () => {
    await setup(edit);
    const chat = await start();
    await until(chat.id, 'chat_waiting');
    expect(() => chats.rewind(chat.id, 1)).toThrow('task_busy');
    expect(chats.proposal(chat.id, of(chat.id, 'edit')[0]!.id)).toMatchObject({ before: '', after: 'merhaba\n' });
    chats.stop(chat.id);
    await until(chat.id, 'chat');
    store.updateTask(engine.create({ prompt: 'G', repoIds: chat.repoIds, responseLanguage: 'follow' }).id, { state: 'implementing' });
    expect(() => chats.rewind(chat.id, 1)).toThrow('repo_busy:G');
  });
  it('mentions name files without letting the CLI paste them', () => {
    const repos = [{ path: repo }];
    expect(plainMentions('bak @README.md:3-4 ve @package.json, @Injectable a@b.co', repos)).toBe('bak README.md:3-4 ve package.json, @Injectable a@b.co');
  });
});

describe('chat with a specialist', () => {
  it('passes the role to Claude as a system instruction, not as part of the message', async () => {
    await setup({});
    const id = store.addRepository({ path: repo, name: 'app', baseBranch: 'main', testCommand: null }).id;
    const chat = await chats.start({ text: 'Merhaba', repoIds: [id], permission: 'ask', preset: 'balanced', role: 'mobile' });
    await until(chat.id, 'chat');
    const args = spawns()[0]!.args as string[];
    expect(args[args.indexOf('--append-system-prompt') + 1]).toContain('mobile specialist');
    expect(fakes.calls().find((c) => c.kind === 'turn')!.text).toBe('Merhaba');
  });
});

describe('edit preview', () => {
  it('diffs lines with line numbers and a few lines of context', () => {
    const file = join(dir, 'x.ts');
    writeFileSync(file, Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
    const preview = previewEdit(file, { file_path: file, old_string: 'line 10', new_string: 'line $& ten\nextra' });
    expect(preview).toMatchObject({ added: 2, removed: 1, created: false, truncated: false });
    expect(preview.lines[0]).toEqual({ type: '@', text: '7' });
    expect(preview.lines.filter((l) => l.type !== ' ').map((l) => l.type + l.text)).toEqual(['@7', '-line 10', '+line $& ten', '+extra']);
  });
  it('keeps unchanged lines between changes', () => {
    expect(diffLines(['a', 'b', 'c'], ['x', 'b', 'y']).map((l) => l.type + l.text).sort()).toEqual([' b', '+x', '+y', '-a', '-c'].sort());
  });
});
