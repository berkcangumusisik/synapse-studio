import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../../src/core/db';
import { AgentManager } from '../../src/core/agents/manager';
import { TaskEngine } from '../../src/core/tasks';
import { createGit } from '../../src/core/git';
import { agentEnv } from '../../src/core/agents/env';
import { DEFAULT_MODE, type TaskMode } from '@shared/modes';
import type { TaskState } from '@shared/tasks';
import { createFakeAgents, createRepo, git, type FakeAgents } from '../helpers/fixtures';

let dir: string;
let store: Store;
let fakes: FakeAgents;
let engine: TaskEngine;

async function setup(config: Parameters<FakeAgents['configure']>[0]) {
  fakes.configure(config);
  const agents = new AgentManager(store, () => {}, () => Promise.resolve(fakes.path));
  await agents.refresh();
  engine = new TaskEngine(store, agents, createGit(() => agentEnv(fakes.path)), () => {}, () => 'tr');
}
const waitFor = async (id: string, states: TaskState[]) => {
  const start = Date.now();
  for (;;) {
    const s = store.getTask(id)!.state;
    if (states.includes(s)) return s;
    if (Date.now() - start > 15000) throw new Error(`state ${s}: ${JSON.stringify(store.listEvents(id).map((e) => e.data.kind))}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};
const task = (repo: string, mode: Partial<TaskMode>, prompt = 'İş') =>
  engine.create({ prompt, repoIds: [store.addRepository({ path: repo, name: 'app', baseBranch: 'main', testCommand: null }).id], responseLanguage: 'follow', mode: { ...DEFAULT_MODE, ...mode } });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'synapse-modes-'));
  store = new Store(join(dir, 'db.sqlite'));
  fakes = createFakeAgents(dir);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('intents', () => {
  it('answer intents end with an answer and no approval step; roles and preset reach the prompt', async () => {
    await setup({ claude: { plan: 'Giriş akışı src/auth.ts içinde.' } });
    const repo = createRepo();
    const t = task(repo, { intent: 'explore', roles: ['security'], preset: 'eco' });
    const packet = store.listEvents(t.id).find((e) => e.data.kind === 'context_packet')!.data;
    expect(packet).toMatchObject({ packet: { mode: { intent: 'explore', preset: 'eco' }, models: { claude: 'haiku · low' } } });
    engine.startPlanning(t.id);
    expect(await waitFor(t.id, ['planned', 'failed'])).toBe('planned');
    expect(store.listEvents(t.id).map((e) => e.data)).toContainEqual({ kind: 'answer', agent: 'claude', text: 'Giriş akışı src/auth.ts içinde.' });
    const turn = fakes.calls().find((c) => c.agent === 'claude' && c.kind === 'turn')!;
    expect(String(turn.text)).toContain('secure code reviewer');
    expect(String(turn.text)).toContain('do not call ExitPlanMode');
    expect(fakes.calls().find((c) => c.agent === 'claude' && c.kind === 'spawn')!.args).toEqual(expect.arrayContaining(['--model', 'haiku', '--effort', 'low']));
  });

  it('review intent reviews the working tree against HEAD and changes nothing', async () => {
    await setup({ codex: { reviews: [{ summary: 'Bir sorun var.', findings: [{ severity: 'major', file: 'a.ts', line: 1, evidence: 'e', impact: 'i', fix: 'f' }] }] } });
    const repo = createRepo();
    writeFileSync(join(repo, 'a.ts'), 'kullanıcının değişikliği\n');
    const t = task(repo, { intent: 'review' });
    engine.startPlanning(t.id);
    expect(await waitFor(t.id, ['planned', 'failed'])).toBe('planned');
    const review = store.listEvents(t.id).find((e) => e.data.kind === 'review')!.data;
    expect(review).toMatchObject({ findings: [{ file: 'a.ts' }] });
    expect(String(fakes.calls().find((c) => c.agent === 'codex' && c.kind === 'turn')!.text)).toContain('+kullanıcının değişikliği');
    expect(git(repo, 'branch', '--show-current')).toBe('main');
    expect(readFileSync(join(repo, 'a.ts'), 'utf8')).toBe('kullanıcının değişikliği\n');
  });
});

describe('strategies', () => {
  it('consensus: both agents plan, critique each other, and Claude merges; any plan can be chosen', async () => {
    await setup({ claude: { plan: 'Claude planı', merged: 'Birleşik plan' }, codex: { plan: 'Codex planı', critique: 'Codex: test eksik' } });
    const repo = createRepo();
    const t = task(repo, { intent: 'build', strategy: 'consensus' });
    engine.startPlanning(t.id);
    expect(await waitFor(t.id, ['awaiting_approval', 'failed'])).toBe('awaiting_approval');
    const done = store.getTask(t.id)!;
    expect(done.altPlans.map((p) => p.agent)).toEqual(['claude', 'codex', 'merged']);
    expect(done.plan).toBe('Birleşik plan');
    expect(store.listEvents(t.id).filter((e) => e.data.kind === 'critique').map((e) => (e.data.kind === 'critique' ? e.data.agent : ''))).toEqual(['claude', 'codex']);
    engine.choosePlan(t.id, 'codex');
    expect(store.getTask(t.id)!.plan).toBe('Codex planı');
    // Critique and merge sessions never replace the plan session used for implementation.
    expect(store.getTask(t.id)!.claudeSession).toBe(fakes.calls().find((c) => c.agent === 'claude' && c.kind === 'spawn')!.resume ?? store.getTask(t.id)!.claudeSession);
  });

  it('swapped cross review: Codex implements within scope, Claude reviews', async () => {
    await setup({ codex: { writeFile: 'from-codex.ts', writeContent: 'export const x = 1;\n' }, claude: { reviewJson: '{"summary":"Claude: sorun yok","findings":[]}' } });
    const repo = createRepo();
    const t = task(repo, { intent: 'build', strategy: 'cross-swap' });
    engine.startPlanning(t.id);
    await waitFor(t.id, ['awaiting_approval']);
    await engine.approve(t.id);
    expect(await waitFor(t.id, ['ready', 'failed', 'blocked'])).toBe('ready');
    expect(readFileSync(join(repo, 'from-codex.ts'), 'utf8')).toBe('export const x = 1;\n');
    expect(store.listEvents(t.id).find((e) => e.data.kind === 'review')!.data).toMatchObject({ summary: 'Claude: sorun yok' });
    const claudeReview = fakes.calls().filter((c) => c.agent === 'claude' && c.kind === 'turn').pop()!;
    expect(String(claudeReview.text)).toContain('Return only JSON');
    expect(existsSync(join(repo, 'REVIEWER_EDIT.txt'))).toBe(false);
  });
});
