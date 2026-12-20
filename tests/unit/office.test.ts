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
