// M3: parallel implementers with file ownership, protection against outside edits, and resume.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../../src/core/db';
import { AgentManager } from '../../src/core/agents/manager';
import { TaskEngine } from '../../src/core/tasks';
import { createGit } from '../../src/core/git';
import { agentEnv } from '../../src/core/agents/env';
import { parseWorkstreams, WriteGuard } from '../../src/core/ownership';
import type { Repository, TaskState } from '@shared/tasks';
import { createFakeAgents, createRepo, git, type FakeAgents } from '../helpers/fixtures';

let dir: string;
let store: Store;
let fakes: FakeAgents;
let agents: AgentManager;

const makeEngine = () => new TaskEngine(store, agents, createGit(() => agentEnv(fakes.path)), () => {}, () => 'tr');

async function setup(config: Parameters<FakeAgents['configure']>[0]) {
  fakes.configure(config);
  agents = new AgentManager(store, () => {}, () => Promise.resolve(fakes.path));
  await agents.refresh();
  return makeEngine();
}

async function waitFor(taskId: string, states: TaskState[], timeout = 15000) {
  const start = Date.now();
  for (;;) {
    const state = store.getTask(taskId)!.state;
    if (states.includes(state)) return state;
    if (Date.now() - start > timeout) throw new Error(`state ${state}; events ${JSON.stringify(store.listEvents(taskId).map((e) => e.data.kind))}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const workstreamPlan = (streams: { name: string; files: string[] }[]) => `1. İki parçada uygula\n\n\`\`\`synapse-workstreams\n${JSON.stringify({ workstreams: streams })}\n\`\`\``;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'synapse-parallel-'));
  store = new Store(join(dir, 'db.sqlite'));
  fakes = createFakeAgents(dir);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('parseWorkstreams', () => {
  const repo: Repository = { id: 'r', path: '/repo', name: 'app', baseBranch: 'main', testCommand: null, devCommand: null, addedAt: '' };
  it('accepts two disjoint workstreams and resolves paths', () => {
    expect(parseWorkstreams(workstreamPlan([{ name: 'UI', files: ['src/ui/'] }, { name: 'API', files: ['src/api.ts', 'package.json'] }]), [repo])).toEqual([
      { name: 'UI', role: 'frontend', paths: ['/repo/src/ui/'] },
      { name: 'API', role: 'backend', paths: ['/repo/src/api.ts', '/repo/package.json'] },
    ]);
  });
  it('gives every part a different specialist', () => {
    const plan = '```synapse-workstreams\n{"workstreams":[{"name":"A","role":"mobile","files":["a/"]},{"name":"B","role":"mobile","files":["b/"]},{"name":"C","role":"boss","files":["src/x.spec.ts"]}]}\n```';
    expect(parseWorkstreams(plan, [repo])!.map((s) => s.role)).toEqual(['mobile', 'frontend', 'tests']);
  });
  it('accepts up to the allowed number of developers', () => {
    const plan = (n: number) => workstreamPlan(Array.from({ length: n }, (_, i) => ({ name: `D${i}`, files: [`d${i}/`] })));
    expect(parseWorkstreams(plan(4), [repo])).toHaveLength(4);
    expect(parseWorkstreams(plan(5), [repo])).toBeNull();
    expect(parseWorkstreams(plan(3), [repo], 2)).toBeNull();
    expect(parseWorkstreams(plan(2), [repo], 1)).toBeNull();
  });
  it('falls back to one implementer on overlap, escapes or a single workstream', () => {
    expect(parseWorkstreams(workstreamPlan([{ name: 'A', files: ['src/'] }, { name: 'B', files: ['src/b.ts'] }]), [repo])).toBeNull();
    expect(parseWorkstreams(workstreamPlan([{ name: 'A', files: ['../x'] }, { name: 'B', files: ['b'] }]), [repo])).toBeNull();
    expect(parseWorkstreams(workstreamPlan([{ name: 'A', files: ['.env'] }, { name: 'B', files: ['b'] }]), [repo])).toBeNull();
    expect(parseWorkstreams(workstreamPlan([{ name: 'A', files: ['a'] }]), [repo])).toBeNull();
    expect(parseWorkstreams('no block', [repo])).toBeNull();
  });
});

describe('parallel implementers', () => {
  it('run concurrently on disjoint files of one branch; cross-ownership writes are refused', async () => {
    const engine = await setup({
      claude: {
        plan: workstreamPlan([{ name: 'UI', files: ['ui/'] }, { name: 'API', files: ['api.ts', 'package.json'] }]),
        delayMs: 300,
        streamWrites: {
          UI: [{ path: 'ui/list.ts', content: 'ui' }, { path: 'api.ts', content: 'stolen' }, { path: 'package.json', content: '{}' }],
          API: [{ path: 'api.ts', content: 'api' }, { path: 'ui/list.ts', content: 'stolen' }],
        },
      },
    });
    const repo = createRepo();
    const task = engine.create({ prompt: 'İki parçalı iş', repoIds: [store.addRepository({ path: repo, name: 'app', baseBranch: 'main', testCommand: null }).id], responseLanguage: 'follow' });
    engine.startPlanning(task.id);
    await waitFor(task.id, ['awaiting_approval']);
    expect(store.getTask(task.id)!.workstreams.map((s) => s.name)).toEqual(['UI', 'API']);
    await engine.approve(task.id);
    expect(await waitFor(task.id, ['ready', 'failed', 'blocked'])).toBe('ready');

    expect(readFileSync(join(repo, 'ui/list.ts'), 'utf8')).toBe('ui');
    expect(readFileSync(join(repo, 'api.ts'), 'utf8')).toBe('api');
    expect(JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).name).toBe('sample'); // single owner: API, not UI
    const calls = fakes.calls();
    const spawns = calls.filter((c) => c.agent === 'claude' && c.kind === 'spawn' && c.mode === 'default');
    expect(spawns).toHaveLength(2);
    expect(spawns.every((s) => s.fork === true && s.settingSources === '')).toBe(true);
    const writes = calls.filter((c) => c.kind === 'hook' && c.tool === 'Write' && c.stream);
    expect(writes.filter((c) => c.decision === 'deny').map((c) => `${c.stream}:${String(c.path).split('/').pop()}`).sort()).toEqual(['API:list.ts', 'UI:api.ts', 'UI:package.json']);
    // Both implementers were working at the same time.
    const firstUi = Math.min(...writes.filter((c) => c.stream === 'UI').map((c) => c.at as number));
    const firstApi = Math.min(...writes.filter((c) => c.stream === 'API').map((c) => c.at as number));
    expect(Math.abs(firstUi - firstApi)).toBeLessThan(250);
  });
});

describe('a team of four', () => {
  it('gives every developer their own session and files on one branch', async () => {
    const names = ['UI', 'API', 'Docs', 'Tests'];
    const engine = await setup({
      claude: { plan: workstreamPlan(names.map((n) => ({ name: n, files: [`${n}/`] }))), delayMs: 100, streamWrites: Object.fromEntries(names.map((n) => [n, [{ path: `${n}/x.txt`, content: n }]])) },
    });
    const repo = createRepo();
    const task = engine.create({ prompt: 'Dört parçalı iş', repoIds: [store.addRepository({ path: repo, name: 'app', baseBranch: 'main', testCommand: null }).id], responseLanguage: 'follow' });
    engine.startPlanning(task.id);
    await waitFor(task.id, ['awaiting_approval']);
    await engine.approve(task.id);
    expect(await waitFor(task.id, ['ready', 'failed', 'blocked'])).toBe('ready');
    for (const n of names) expect(readFileSync(join(repo, `${n}/x.txt`), 'utf8')).toBe(n);
    expect(fakes.calls().filter((c) => c.agent === 'claude' && c.kind === 'spawn' && c.mode === 'default')).toHaveLength(4);
    expect(new Set(store.listEvents(task.id).flatMap((e) => (e.data.kind === 'agent_text' && e.data.stream ? [e.data.stream] : [])))).toEqual(new Set(names));
  });
});

describe('outside edits', () => {
  it('pauses the task and never overwrites a file a person changed during the run', async () => {
    const engine = await setup({ claude: { writes: [{ path: 'a.ts', content: 'agent-1', thenWaitMs: 1200 }, { path: 'b.ts', content: 'agent-2' }] } });
    const repo = createRepo();
    writeFileSync(join(repo, 'b.ts'), 'original');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'b');
    const task = engine.create({ prompt: 'x', repoIds: [store.addRepository({ path: repo, name: 'app', baseBranch: 'main', testCommand: null }).id], responseLanguage: 'follow' });
    engine.startPlanning(task.id);
    await waitFor(task.id, ['awaiting_approval']);
    await engine.approve(task.id);
    await waitFor(task.id, ['implementing']);
    await new Promise((r) => setTimeout(r, 400));
    writeFileSync(join(repo, 'b.ts'), 'person edited this'); // while the agent is working
    expect(await waitFor(task.id, ['blocked', 'ready', 'failed'])).toBe('blocked');
    expect(store.getTask(task.id)!.interruptedPhase).toBe('implementing');
    expect(readFileSync(join(repo, 'b.ts'), 'utf8')).toBe('person edited this');
    expect(store.listEvents(task.id).map((e) => e.data)).toContainEqual(expect.objectContaining({ kind: 'external_edit', path: join(repo, 'b.ts'), owned: true }));
  });
});

describe('a finished phase', () => {
  it('no longer judges files, even when a check was already waiting', async () => {
    const repo = createRepo();
    const seen: string[] = [];
    const guard = new WriteGuard([repo], (path) => seen.push(path), () => true);
    const file = join(repo, 'a.ts');
    guard.beforeWrite(file);
    writeFileSync(file, '1');
    guard.afterWrite(file);
    (guard as unknown as { check(f: string): void }).check(file);
    guard.stop();
    writeFileSync(file, 'the next phase');
    (guard as unknown as { check(f: string): void }).check(file);
    expect(seen).toEqual([]);
  });
});

describe('atomic writes', () => {
  it('does not mistake an agent’s temporary write file for an outside edit', async () => {
    const engine = await setup({ claude: { atomicWrites: true, writes: [{ path: 'hello.txt', content: 'merhaba' }, { path: 'src/b.ts', content: 'b', thenWaitMs: 400 }] } });
    const repo = createRepo();
    const task = engine.create({ prompt: 'x', repoIds: [store.addRepository({ path: repo, name: 'app', baseBranch: 'main', testCommand: null }).id], responseLanguage: 'follow' });
    engine.startPlanning(task.id);
    await waitFor(task.id, ['awaiting_approval']);
    await engine.approve(task.id);
    expect(await waitFor(task.id, ['ready', 'blocked', 'failed'])).toBe('ready');
    expect(store.listEvents(task.id).some((e) => e.data.kind === 'external_edit')).toBe(false);
    expect(readFileSync(join(repo, 'hello.txt'), 'utf8')).toBe('merhaba');
  });
});

describe('resume', () => {
  it('continues an interrupted implementation on the same branch after a restart', async () => {
    let engine = await setup({ claude: { hangInImplement: true } });
    const repo = createRepo();
    const task = engine.create({ prompt: 'Devam testi', repoIds: [store.addRepository({ path: repo, name: 'app', baseBranch: 'main', testCommand: null }).id], responseLanguage: 'follow' });
    engine.startPlanning(task.id);
    await waitFor(task.id, ['awaiting_approval']);
    await engine.approve(task.id);
    await waitFor(task.id, ['implementing']);
    const branch = store.getTask(task.id)!.branch;
    // Simulate the app quitting: processes die, the next start recovers.
    (engine as unknown as { stopRun(id: string): void }).stopRun(task.id);
    fakes.configure({ claude: { writes: [{ path: 'done.txt', content: 'bitti' }] } });
    engine = makeEngine();
    engine.recoverAfterRestart();
    expect(store.getTask(task.id)).toMatchObject({ state: 'blocked', interruptedPhase: 'implementing' });
    await engine.resume(task.id);
    expect(await waitFor(task.id, ['ready', 'failed', 'blocked'])).toBe('ready');
    expect(store.getTask(task.id)!.branch).toBe(branch);
    expect(git(repo, 'branch', '--list', 'synapse/*').split('\n')).toHaveLength(1);
    expect(readFileSync(join(repo, 'done.txt'), 'utf8')).toBe('bitti');
    expect(store.listEvents(task.id).map((e) => e.data)).toContainEqual({ kind: 'resumed', phase: 'implementing' });
    const resumeTurn = fakes.calls().filter((c) => c.agent === 'claude' && c.kind === 'turn').pop()!;
    expect(String(resumeTurn.text)).toContain('You were interrupted');
  });
});
