import { describe, expect, it } from 'vitest';
import { deriveScene, streamKey } from '../../src/renderer/src/office';
import { DEFAULT_MODE, type Intent } from '@shared/modes';
import type { Task, TaskEvent } from '@shared/tasks';

const task = (id: string, state: Task['state'], strategy: Task['mode']['strategy'] = 'cross', extra: Partial<Task> & { intent?: Intent } = {}): Task => ({ id, title: id, prompt: '', state, repoIds: [], branch: null, responseLanguage: 'follow', reviewRound: 0, workstreams: [], interruptedPhase: null, altPlans: [], createdAt: id, updatedAt: '1', fixture: false, ...extra, mode: { ...DEFAULT_MODE, strategy, intent: extra.intent ?? 'build' } });
const ev = (taskId: string, data: TaskEvent['data']): TaskEvent => ({ id: 1, taskId, at: '', data });
const scene = (tasks: Task[], latest: Record<string, TaskEvent> = {}) => Object.fromEntries(deriveScene(tasks, latest, 0).map((p) => [p.id, p]));
const write = (path: string) => ({ kind: 'tool' as const, agent: 'claude' as const, name: 'Write', summary: `Write ${path}`, decision: 'allow' as const });

describe('the team follows real events only', () => {
  it('everyone is idle in the lounge when nothing runs', () => {
    expect(deriveScene([], {}, 0).map((p) => `${p.id}:${p.activity}:${p.spot}`)).toEqual(['frontend', 'backend', 'mobile', 'tests', 'codex', 'synapse'].map((id) => `${id}:idle:lounge:${id}`));
  });
  it('maps writes, denials, reviews and approvals to the right agent', () => {
    expect(scene([task('a', 'implementing')], { a: ev('a', write('/r/src/a.ts')) }).frontend).toMatchObject({ activity: 'writing', detail: 'src/a.ts', spot: 'desk:frontend' });
    expect(scene([task('a', 'implementing')], { a: ev('a', { kind: 'tool', agent: 'claude', name: 'Bash', summary: 'Bash rm', decision: 'deny' }) }).frontend).toMatchObject({ activity: 'denied', sign: 'stop' });
    expect(scene([task('a', 'reviewing')]).codex).toMatchObject({ activity: 'reviewing', spot: 'desk:codex' });
    expect(scene([task('a', 'reviewing', 'cross-swap')]).frontend!.activity).toBe('reviewing');
    expect(scene([task('a', 'awaiting_approval')]).synapse).toMatchObject({ activity: 'waiting', spot: 'visit:you' });
    expect(scene([task('a', 'testing')]).synapse!.spot).toBe('bench');
  });
  it('gives every workstream its own developer and follows its own events', () => {
    const team = task('a', 'implementing', 'cross', { workstreams: [{ name: 'UI', role: 'frontend' as const, paths: [] }, { name: 'API', role: 'backend' as const, paths: [] }, { name: 'E2E', role: 'tests' as const, paths: [] }] });
    const s = scene([team], { [streamKey('a', 'API')]: ev('a', write('/r/api.ts')) });
    expect([s.frontend!.stream, s.backend!.stream, s.tests!.stream]).toEqual(['UI', 'API', 'E2E']);
    expect([s.frontend!.activity, s.backend!.activity, s.mobile!.activity]).toEqual(['thinking', 'writing', 'idle']);
  });
  it('chats take a developer each, and one that needs permission comes to you', () => {
    const s = scene([task('b', 'chat_waiting', 'cross', { intent: 'chat' }), task('a', 'chatting', 'cross', { intent: 'chat' }), task('c', 'chat', 'cross', { intent: 'chat' })]);
    expect(s.frontend).toMatchObject({ spot: 'desk:frontend', activity: 'thinking' });
    expect(s.backend).toMatchObject({ spot: 'visit:you', activity: 'waiting', sign: 'question' });
    expect(s.mobile!.activity).toBe('idle');
  });
  it('brings reviewer and builder together for fixes and rival plans to the table', () => {
    expect(scene([task('a', 'fixing')]).codex!.spot).toBe('visit:frontend');
    const swapped = scene([task('a', 'fixing', 'cross-swap')]);
    expect([swapped.frontend!.spot, swapped.codex!.spot]).toEqual(['visit:codex', 'desk:codex']);
    const rivals = scene([task('a', 'planning', 'consensus')]);
    expect([rivals.frontend!.spot, rivals.codex!.spot]).toEqual(['meetingLeft', 'meetingRight']);
  });
  it('sends work to the specialist it was given to, or the one the request fits', () => {
    const mobile = task('a', 'chatting', 'cross', { intent: 'chat' });
    mobile.mode.roles = ['mobile'];
    expect(scene([mobile]).mobile!.activity).toBe('thinking');
    expect(scene([task('b', 'planning', 'cross', { title: 'API uç noktası ekle' })]).backend!.activity).toBe('thinking');
  });
  it('more sessions than developers do not break the office', () => {
    expect(scene(['a', 'b', 'c', 'd', 'e'].map((id) => task(id, 'chatting', 'cross', { intent: 'chat' }))).tests!.activity).toBe('thinking');
  });
});
