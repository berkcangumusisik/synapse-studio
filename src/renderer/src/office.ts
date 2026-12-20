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


export type Spot = 'user' | 'claudeDesk' | 'codexDesk' | 'meetingLeft' | 'meetingRight' | 'bench' | 'lounge1' | 'lounge2' | 'lounge3' | 'visitClaude' | 'visitCodex' | 'visitUser';

export interface Person extends Desk {
  spot: Spot;
  /** A short sign above the head: what the person is doing there. */
  sign: 'none' | 'question' | 'done' | 'stop' | 'note';
}

/**
 * Where everyone stands on the office floor, from the same real states as the desks:
 * builders sit at their desks, reviewers hand findings over at the builder's desk, competing planners meet
 * at the table, Synapse walks to your desk when it needs you, and idle agents wait in the lounge.
 */
export function deriveScene(tasks: Task[], latest: Record<string, TaskEvent>, now = Date.now()): Person[] {
  const desks = deriveDesks(tasks, latest);
  const people: Record<Desk['id'], Person> = {
    claude: { ...desks[0]!, spot: 'lounge1', sign: 'none' },
    codex: { ...desks[1]!, spot: 'lounge2', sign: 'none' },
    synapse: { ...desks[2]!, spot: 'lounge3', sign: 'none' },
  };
  const recent = [...tasks].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  for (const task of recent) {
    const swap = task.mode?.strategy === 'cross-swap';
    const builder = swap ? 'codex' : 'claude';
    const reviewer = swap ? 'claude' : 'codex';
    const builderDesk = builder === 'claude' ? 'claudeDesk' : 'codexDesk';
    const reviewerDesk = reviewer === 'claude' ? 'claudeDesk' : 'codexDesk';
    const visitBuilder = builder === 'claude' ? 'visitClaude' : 'visitCodex';
    switch (task.state) {
      case 'planning':
        if (['arena', 'debate', 'consensus'].includes(task.mode?.strategy ?? '')) {
          people.claude = { ...people.claude, spot: 'meetingLeft', activity: 'thinking', task };
          people.codex = { ...people.codex, spot: 'meetingRight', activity: 'thinking', task };
        } else people.claude = { ...people.claude, spot: 'claudeDesk', task };
        break;
      case 'implementing':
        people[builder] = { ...people[builder], spot: builderDesk };
        break;
      case 'fixing':
        people[builder] = { ...people[builder], spot: builderDesk };
        // The reviewer walks over with the findings.
        people[reviewer] = { ...people[reviewer], spot: visitBuilder, activity: 'reviewing', sign: 'note', task };
        break;
      case 'reviewing':
        people[reviewer] = { ...people[reviewer], spot: reviewerDesk };
        break;
      case 'preflight':
      case 'testing':
        people.synapse = { ...people.synapse, spot: 'bench' };
        break;
      case 'awaiting_approval':
      case 'needs_decision':
      case 'blocked':
        people.synapse = { ...people.synapse, spot: 'visitUser', sign: 'question' };
        break;
      case 'ready':
        if (now - Date.parse(task.updatedAt) < 3 * 60 * 1000) people.synapse = { ...people.synapse, spot: 'visitUser', sign: 'done', task };
        break;
      default:
    }
  }
  for (const p of Object.values(people)) if (p.activity === 'denied') p.sign = 'stop';
  return [people.claude, people.codex, people.synapse];
}
