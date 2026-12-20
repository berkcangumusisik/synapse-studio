// Desk activity for the virtual office, derived only from real task states and events.
import type { Task, TaskEvent } from '@shared/tasks';

export type Activity = 'idle' | 'reading' | 'writing' | 'denied' | 'thinking' | 'reviewing' | 'testing' | 'waiting';
export type Desk = { id: 'claude' | 'codex' | 'synapse'; activity: Activity; task?: Task; detail?: string };

/** What each agent is doing, derived only from real task states and events; nothing is simulated. */
export function deriveDesks(tasks: Task[], latest: Record<string, TaskEvent>): Desk[] {
  const desks: Record<Desk['id'], Desk> = { claude: { id: 'claude', activity: 'idle' }, codex: { id: 'codex', activity: 'idle' }, synapse: { id: 'synapse', activity: 'idle' } };
  const recent = [...tasks].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  for (const task of recent) {
    const ev = latest[task.id]?.data;
    const swap = task.mode?.strategy === 'cross-swap';
    const builder = swap ? 'codex' : 'claude';
    const reviewer = swap ? 'claude' : 'codex';
    switch (task.state) {
      case 'planning':
        desks.claude = { id: 'claude', activity: 'thinking', task };
        break;
      case 'implementing':
      case 'fixing': {
        let activity: Activity = 'thinking';
        let detail: string | undefined;
        if (ev?.kind === 'tool') {
          activity = ev.decision === 'deny' ? 'denied' : /^(Write|Edit|MultiEdit|NotebookEdit|apply_patch)/.test(ev.name) ? 'writing' : 'reading';
          detail = ev.summary.split('/').slice(-2).join('/');
        }
        desks[builder] = { id: builder, activity, task, detail };
        break;
      }
      case 'reviewing':
        desks[reviewer] = { id: reviewer, activity: 'reviewing', task };
        break;
      case 'preflight':
      case 'testing':
        desks.synapse = { id: 'synapse', activity: 'testing', task };
        break;
      case 'awaiting_approval':
      case 'needs_decision':
      case 'blocked':
        desks.synapse = { id: 'synapse', activity: 'waiting', task };
        break;
      default:
    }
  }
  return [desks.claude, desks.codex, desks.synapse];
}

