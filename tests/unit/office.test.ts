import { describe, expect, it } from 'vitest';
import { deriveDesks } from '../../src/renderer/src/office';
import { DEFAULT_MODE } from '@shared/modes';
import type { Task, TaskEvent } from '@shared/tasks';

const task = (id: string, state: Task['state'], strategy: Task['mode']['strategy'] = 'cross'): Task => ({ id, title: id, prompt: '', state, repoIds: [], branch: null, responseLanguage: 'follow', reviewRound: 0, workstreams: [], interruptedPhase: null, mode: { ...DEFAULT_MODE, strategy }, altPlans: [], createdAt: '1', updatedAt: '1', fixture: false });
const ev = (taskId: string, data: TaskEvent['data']): TaskEvent => ({ id: 1, taskId, at: '', data });

describe('office desks follow real events only', () => {
  it('shows idle desks when nothing runs', () => {
    expect(deriveDesks([], {}).map((d) => d.activity)).toEqual(['idle', 'idle', 'idle']);
  });
  it('maps writes, denials, reviews and approvals to the right agent', () => {
    expect(deriveDesks([task('a', 'implementing')], { a: ev('a', { kind: 'tool', agent: 'claude', name: 'Write', summary: 'Write /r/src/a.ts', decision: 'allow' }) })[0]).toMatchObject({ activity: 'writing', detail: 'src/a.ts' });
    expect(deriveDesks([task('a', 'implementing')], { a: ev('a', { kind: 'tool', agent: 'claude', name: 'Bash', summary: 'Bash rm', decision: 'deny' }) })[0]!.activity).toBe('denied');
    expect(deriveDesks([task('a', 'reviewing')], {})[1]!.activity).toBe('reviewing');
    expect(deriveDesks([task('a', 'reviewing', 'cross-swap')], {})[0]!.activity).toBe('reviewing');
    expect(deriveDesks([task('a', 'awaiting_approval')], {})[2]!.activity).toBe('waiting');
  });
});

describe('office floor', () => {
  it('moves people according to real task states', async () => {
    const { deriveScene } = await import('../../src/renderer/src/office');
    const at = (tasks: Task[], latest: Record<string, TaskEvent> = {}) => deriveScene(tasks, latest, 0).map((p) => `${p.id}:${p.spot}`);
    expect(at([])).toEqual(['claude:lounge1', 'codex:lounge2', 'synapse:lounge3']);
    expect(at([task('a', 'implementing')])).toContain('claude:claudeDesk');
    expect(at([task('a', 'reviewing')])).toContain('codex:codexDesk');
    expect(at([task('a', 'fixing')])).toEqual(['claude:claudeDesk', 'codex:visitClaude', 'synapse:lounge3']);
    expect(at([task('a', 'fixing', 'cross-swap')])).toEqual(['claude:visitCodex', 'codex:codexDesk', 'synapse:lounge3']);
    expect(at([task('a', 'planning', 'consensus')])).toEqual(['claude:meetingLeft', 'codex:meetingRight', 'synapse:lounge3']);
    expect(at([task('a', 'testing')])).toContain('synapse:bench');
    expect(at([task('a', 'awaiting_approval')])).toContain('synapse:visitUser');
  });
});
