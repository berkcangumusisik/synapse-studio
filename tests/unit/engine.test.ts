// Task engine against real git repositories and fake agent CLIs. No real agent is reachable from here.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../../src/core/db';
import { AgentManager } from '../../src/core/agents/manager';
import { TaskEngine, parseReview } from '../../src/core/tasks';
import { createGit } from '../../src/core/git';
import { agentEnv } from '../../src/core/agents/env';
import type { TaskState } from '@shared/tasks';
import { createFakeAgents, createRepo, git, type FakeAgents } from '../helpers/fixtures';

let dir: string;
let store: Store;
let fakes: FakeAgents;
let engine: TaskEngine;
let agents: AgentManager;
const events: { topic: string; payload: unknown }[] = [];

async function setup(config: Parameters<FakeAgents['configure']>[0]) {
  fakes.configure(config);
  agents = new AgentManager(store, (topic, payload) => events.push({ topic, payload }), () => Promise.resolve(fakes.path));
  await agents.refresh();
  engine = new TaskEngine(store, agents, createGit(() => agentEnv(fakes.path)), (topic, payload) => events.push({ topic, payload }), () => 'tr');
}

async function waitFor(taskId: string, states: TaskState[], timeout = 15000): Promise<TaskState> {
  const start = Date.now();
  for (;;) {
    const state = store.getTask(taskId)!.state;
    if (states.includes(state)) return state;
    if (Date.now() - start > timeout) throw new Error(`Timed out waiting for ${states.join('|')}; state is ${state}. Events: ${JSON.stringify(store.listEvents(taskId).map((e) => e.data))}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

function addRepo(path: string, testCommand: string | null = 'node -e "console.log(1)"') {
  return store.addRepository({ path, name: path.split('/').pop()!, baseBranch: 'main', testCommand });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'synapse-engine-'));
  store = new Store(join(dir, 'db.sqlite'));
  fakes = createFakeAgents(dir);
  events.length = 0;
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('agent detection and billing guard', () => {
  it('finds only the fake CLIs and accepts subscription billing', async () => {
    await setup({});
    const [claude, codex] = agents.list();
    expect(claude!.selected!.path).toBe(join(fakes.binDir, 'claude'));
    expect(claude!.billing).toEqual({ ok: true, source: 'claude.ai / max' });
    expect(codex!.billing).toEqual({ ok: true, source: 'chatgpt / plus' });
    expect(agents.limits().codex?.windows.map((w) => w.id)).toEqual(['primary', 'secondary']);
  });

  it('refuses API-key billing before any model call', async () => {
    await setup({ claude: { authStatus: { loggedIn: true, authMethod: 'console_api_key', apiProvider: 'firstParty' } }, codex: { account: { type: 'apiKey' } } });
    expect(agents.canRun('claude')).toEqual({ ok: false, reason: 'api_key' });
    expect(agents.canRun('codex')).toEqual({ ok: false, reason: 'api_key' });
    const repo = createRepo();
    const task = engine.create({ prompt: 'Bir şey yap', repoIds: [addRepo(repo).id], responseLanguage: 'follow' });
    engine.startPlanning(task.id);
    expect(store.getTask(task.id)!.state).toBe('draft');
    expect(fakes.calls().filter((c) => c.kind === 'spawn' && c.agent === 'claude')).toHaveLength(0);
  });

  it('gives agent CLIs only an allowlisted environment', async () => {
    process.env.ANTHROPIC_API_KEY = 'must-not-leak';
    try {
      await setup({});
      const repo = createRepo();
      const task = engine.create({ prompt: 'Plan', repoIds: [addRepo(repo).id], responseLanguage: 'follow' });
      engine.startPlanning(task.id);
      await waitFor(task.id, ['awaiting_approval']);
      const spawn = fakes.calls().find((c) => c.kind === 'spawn' && c.agent === 'claude')!;
      expect(spawn.envKeys).not.toContain('ANTHROPIC_API_KEY');
      expect((spawn.envKeys as string[]).every((k) => ['PATH', 'HOME', 'TERM', 'NO_COLOR', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', '__CF_USER_TEXT_ENCODING'].includes(k))).toBe(true);
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it('stops a Claude session that reports paid overage', async () => {
    await setup({ claude: { rateLimit: { status: 'allowed', rateLimitType: 'overage', isUsingOverage: true }, hangAfterInit: true } });
    const repo = createRepo();
    const task = engine.create({ prompt: 'Plan', repoIds: [addRepo(repo).id], responseLanguage: 'follow' });
    engine.startPlanning(task.id);
    await waitFor(task.id, ['failed']);
    const kinds = store.listEvents(task.id).map((e) => e.data);
    expect(kinds).toContainEqual({ kind: 'stopped', agent: 'claude', reason: 'paid_usage' });
    expect(agents.limits().claude?.usingPaidUsage).toBe(true);
    expect(agents.canRun('claude')).toEqual({ ok: false, reason: 'paid_usage' });
  });
});

describe('plan only', () => {
  it('produces a plan, refuses writes while planning and leaves the repository untouched', async () => {
    await setup({ claude: { plan: '1. Filtre ekle\n2. Test et' } });
    const repo = createRepo();
    const head = git(repo, 'rev-parse', 'HEAD');
    const task = engine.create({ prompt: 'Etkinlik listesine filtre ekle', repoIds: [addRepo(repo).id], responseLanguage: 'tr' });
    const packet = store.listEvents(task.id).find((e) => e.data.kind === 'context_packet')!.data;
    expect(packet).toMatchObject({ packet: { agent: 'claude', billing: 'claude.ai / max', folders: [repo], replyLanguage: 'Turkish' } });
    // Nothing is sent before the user confirms the packet: no Claude session, no Codex thread or turn.
    // (Reading Codex limits at startup is not a model call.)
    expect(fakes.calls().filter((c) => c.agent === 'claude' || ['thread_start', 'turn'].includes(String(c.kind)))).toEqual([]);

    engine.startPlanning(task.id);
    await waitFor(task.id, ['awaiting_approval']);
    expect(store.getTask(task.id)!.plan).toBe('1. Filtre ekle\n2. Test et');
    const calls = fakes.calls();
    expect(calls.find((c) => c.agent === 'claude' && c.kind === 'spawn')).toMatchObject({ mode: 'plan' });
    expect(calls.find((c) => c.kind === 'hook' && c.phase === 'plan')).toMatchObject({ decision: 'deny' });
    expect((calls.find((c) => c.agent === 'claude' && c.kind === 'turn')!.text as string)).toContain('Reply in Turkish');

    engine.planOnly(task.id);
    expect(store.getTask(task.id)!.state).toBe('planned');
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(repo, 'branch', '--show-current')).toBe('main');
    expect(existsSync(join(repo, 'PLAN_WRITE.txt'))).toBe(false);
  });
});

describe('approved implementation', () => {
  it('runs implement → review → fix → review → tests on a task branch, inside scope only', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'synapse-outside-'));
    await setup({
      claude: {
        writes: [{ path: 'src/filter.ts', content: 'export const filter = 1;\n' }],
        forbiddenWrites: [{ path: join(outside, 'evil.txt'), content: 'x' }, { path: '.git/hooks/pre-commit', content: 'x' }, { path: '.env', content: 'SECRET=1' }],
        fixWrites: [{ path: 'src/filter.ts', content: 'export const filter = 2;\n' }],
      },
      codex: {
        reviews: [
          { summary: 'Bir hata var.', findings: [{ severity: 'major', file: 'src/filter.ts', line: 1, evidence: 'filter = 1', impact: 'Yanlış değer', fix: '2 yap' }] },
          { summary: 'Sorun yok.', findings: [{ severity: 'nit', file: 'src/filter.ts', line: null, evidence: 'isim', impact: 'yok', fix: 'isteğe bağlı' }] },
        ],
      },
    });
    const repo = createRepo();
    writeFileSync(join(repo, 'NOTES.md'), 'kullanıcının kaydedilmemiş notu\n'); // uncommitted user edit on the base commit
    const task = engine.create({ prompt: 'Filtre ekle', repoIds: [addRepo(repo).id], responseLanguage: 'follow' });
    engine.startPlanning(task.id);
    await waitFor(task.id, ['awaiting_approval']);
    await engine.approve(task.id);
    const final = await waitFor(task.id, ['ready', 'failed', 'blocked', 'needs_decision']);
    expect(final, JSON.stringify(store.listEvents(task.id).slice(-6).map((e) => e.data))).toBe('ready');

    const done = store.getTask(task.id)!;
    expect(done.branch).toMatch(/^synapse\/filtre-ekle-/);
    expect(git(repo, 'branch', '--show-current')).toBe(done.branch);
    expect(readFileSync(join(repo, 'src/filter.ts'), 'utf8')).toBe('export const filter = 2;\n');
    expect(readFileSync(join(repo, 'NOTES.md'), 'utf8')).toBe('kullanıcının kaydedilmemiş notu\n');
    expect(existsSync(join(outside, 'evil.txt'))).toBe(false);
    expect(existsSync(join(repo, '.git/hooks/pre-commit'))).toBe(false);
    expect(existsSync(join(repo, '.env'))).toBe(false);
    expect(existsSync(join(repo, 'REVIEWER_EDIT.txt'))).toBe(false);
    expect(git(repo, 'log', '--oneline').split('\n')).toHaveLength(1); // Synapse never commits

    const calls = fakes.calls();
    expect(calls.filter((c) => c.kind === 'hook' && c.tool === 'Bash').every((c) => c.decision === 'deny')).toBe(true);
    expect(calls.filter((c) => c.kind === 'file_change_decision').every((c) => c.decision === 'decline')).toBe(true);
    expect(calls.find((c) => c.kind === 'thread_start')).toMatchObject({ params: { sandbox: 'read-only', approvalPolicy: 'untrusted', ephemeral: true } });
    expect(calls.filter((c) => c.agent === 'codex' && c.kind === 'turn').every((c) => c.hasSchema)).toBe(true);
    const kinds = store.listEvents(task.id).map((e) => e.data.kind);
    expect(kinds.filter((k) => k === 'review')).toHaveLength(2);
    expect(store.listEvents(task.id).find((e) => e.data.kind === 'tests')!.data).toMatchObject({ exitCode: 0 });

    const [diff] = await engine.diffs(task.id);
    expect(diff!.files).toContain('src/filter.ts');
    expect(diff!.diff).toContain('+export const filter = 2;');
    rmSync(outside, { recursive: true, force: true });
  });

  it('stops after two correction rounds and asks the user', async () => {
    const finding = { severity: 'critical', file: 'a.ts', line: 1, evidence: 'e', impact: 'i', fix: 'f' };
    await setup({ claude: { writes: [{ path: 'a.ts', content: '1' }], fixWrites: [{ path: 'a.ts', content: '2' }] }, codex: { reviews: [{ summary: 's', findings: [finding] }] } });
    const repo = createRepo();
    const task = engine.create({ prompt: 'x', repoIds: [addRepo(repo).id], responseLanguage: 'follow' });
    engine.startPlanning(task.id);
    await waitFor(task.id, ['awaiting_approval']);
    await engine.approve(task.id);
    expect(await waitFor(task.id, ['needs_decision', 'ready', 'failed'])).toBe('needs_decision');
    expect(store.getTask(task.id)!.reviewRound).toBe(2);
    expect(fakes.calls().filter((c) => c.agent === 'codex' && c.kind === 'turn')).toHaveLength(3);
    engine.acceptFindings(task.id);
    expect(await waitFor(task.id, ['ready', 'failed'])).toBe('ready');
  });

  it('does not start a Codex review when included usage is unavailable', async () => {
    await setup({ claude: { writes: [{ path: 'a.ts', content: '1' }] }, codex: { ordinaryUsageAllowed: false } });
    const repo = createRepo();
    const task = engine.create({ prompt: 'x', repoIds: [addRepo(repo).id], responseLanguage: 'follow' });
    engine.startPlanning(task.id);
    await waitFor(task.id, ['awaiting_approval']);
    await engine.approve(task.id);
    expect(await waitFor(task.id, ['blocked', 'ready', 'failed'])).toBe('blocked');
    expect(fakes.calls().some((c) => c.kind === 'thread_start')).toBe(false);
    expect(store.listEvents(task.id).map((e) => e.data)).toContainEqual({ kind: 'stopped', agent: 'codex', reason: 'included_usage_unavailable' });
  });
});

describe('preflight', () => {
  it('blocks every repository when one has uncommitted edits on another commit, touching none', async () => {
    await setup({});
    const good = createRepo('good');
    const bad = createRepo('bad');
    git(bad, 'switch', '-q', '-c', 'feature');
    writeFileSync(join(bad, 'x.txt'), 'x');
    git(bad, 'add', '.');
    git(bad, 'commit', '-q', '-m', 'feature');
    writeFileSync(join(bad, 'dirty.txt'), 'dirty');
    const task = engine.create({ prompt: 'x', repoIds: [addRepo(good).id, addRepo(bad).id], responseLanguage: 'follow' });
    engine.startPlanning(task.id);
    await waitFor(task.id, ['awaiting_approval']);
    await engine.approve(task.id);
    expect(store.getTask(task.id)!.state).toBe('blocked');
    expect(git(good, 'branch', '--show-current')).toBe('main');
    expect(git(bad, 'branch', '--show-current')).toBe('feature');
    expect(existsSync(join(bad, 'dirty.txt'))).toBe(true);
    const preflight = store.listEvents(task.id).find((e) => e.data.kind === 'preflight')!.data;
    expect(preflight).toMatchObject({ results: [{ ok: true }, { ok: false, problems: [{ code: 'dirty_on_other_commit' }] }] });
  });
});

describe('preflight between tasks', () => {
  it('does not carry a finished task’s uncommitted output into the next task', async () => {
    await setup({ claude: { writes: [{ path: 'a.txt', content: 'A' }] } });
    const repo = createRepo();
    const repoId = addRepo(repo).id;
    const a = engine.create({ prompt: 'Görev A', repoIds: [repoId], responseLanguage: 'follow' });
    engine.startPlanning(a.id);
    await waitFor(a.id, ['awaiting_approval']);
    await engine.approve(a.id);
    expect(await waitFor(a.id, ['ready', 'failed'])).toBe('ready');
    const branchA = store.getTask(a.id)!.branch!;

    const b = engine.create({ prompt: 'Görev B', repoIds: [repoId], responseLanguage: 'follow' });
    engine.startPlanning(b.id);
    await waitFor(b.id, ['awaiting_approval']);
    await engine.approve(b.id);
    expect(store.getTask(b.id)!.state).toBe('blocked');
    expect(store.listEvents(b.id).find((e) => e.data.kind === 'preflight')!.data).toMatchObject({ results: [{ ok: false, problems: [{ code: 'dirty_on_task_branch', detail: branchA }] }] });
    expect(git(repo, 'branch', '--show-current')).toBe(branchA);
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('A');
    expect(git(repo, 'branch', '--list', 'synapse/*').split('\n')).toHaveLength(1);
  });
});

describe('parseReview', () => {
  it('accepts schema output and normalises unknown severities', () => {
    expect(parseReview('{"summary":"s","findings":[{"severity":"weird","file":"a","line":null,"evidence":"e","impact":"i","fix":"f"}]}')).toEqual({
      summary: 's',
      findings: [{ severity: 'minor', file: 'a', line: null, evidence: 'e', impact: 'i', fix: 'f' }],
    });
    expect(parseReview('not json')).toBeNull();
  });
});

describe('tool policy', () => {
  it('keeps reads inside the selected folders and never reads secrets', async () => {
    const { buildPolicy } = await import('../../src/core/agents/policy');
    const repo = createRepo();
    const policy = buildPolicy({ readRoots: [repo], writeRoots: [] });
    expect(policy('Read', { file_path: join(repo, 'README.md') }).decision).toBe('allow');
    expect(policy('Read', { file_path: '/etc/passwd' }).decision).toBe('deny');
    expect(policy('Read', { file_path: join(process.env.HOME ?? '/Users/x', '.ssh/id_ed25519') }).decision).toBe('deny');
    expect(policy('Read', { file_path: join(repo, '.env') }).decision).toBe('deny');
    expect(policy('Grep', { pattern: 'x', path: '/Users' }).decision).toBe('deny');
    expect(policy('Glob', { pattern: '/Users/**/*.key' }).decision).toBe('deny');
    expect(policy('Grep', { pattern: 'x' }).decision).toBe('allow');
    expect(policy('Write', { file_path: join(repo, 'a.ts') }).decision).toBe('deny');
    expect(policy('WebFetch', { url: 'https://example.com' }).decision).toBe('deny');
  });
});

describe('comments on finished changes', () => {
  it('start one more fixing round with review and tests, and keep the task finished when it cannot start', async () => {
    await setup({ claude: { writes: [{ path: 'a.txt', content: 'bir' }] } });
    const repo = createRepo();
    const task = engine.create({ prompt: 'x', repoIds: [addRepo(repo).id], responseLanguage: 'follow' });
    engine.startPlanning(task.id);
    await waitFor(task.id, ['awaiting_approval']);
    await engine.approve(task.id);
    expect(await waitFor(task.id, ['ready', 'failed'])).toBe('ready');
    fakes.configure({ claude: { writes: [{ path: 'a.txt', content: 'iki' }] } });
    await engine.comment(task.id, '- a.txt:1 — iki yaz');
    expect(await waitFor(task.id, ['ready', 'failed'])).toBe('ready');
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('iki');
    expect(fakes.calls().some((c) => c.agent === 'claude' && c.kind === 'turn' && String(c.text).includes('a.txt:1 — iki yaz'))).toBe(true);
    // Another branch with uncommitted edits is checked out: nothing starts and the task stays ready.
    git(repo, 'switch', '-q', '-c', 'other');
    await engine.comment(task.id, 'bir daha');
    expect(store.getTask(task.id)!.state).toBe('ready');
  });
});
