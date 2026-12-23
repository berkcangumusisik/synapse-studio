// Who is doing what in the team, derived only from real task states and events; nothing is simulated.
import type { Task, TaskEvent } from '@shared/tasks';
import { DEVELOPER_ROLES, guessRole, isDeveloperRole, type DeveloperRole } from '@shared/modes';

export type Activity = 'idle' | 'reading' | 'writing' | 'denied' | 'thinking' | 'reviewing' | 'testing' | 'waiting';

/** Every running Claude session is one specialist of the team. */
export const DEVELOPERS = DEVELOPER_ROLES;
export type DeveloperId = DeveloperRole;
export type PersonId = DeveloperId | 'codex' | 'synapse';
export const isDeveloper = (id: string): id is DeveloperId => isDeveloperRole(id);

export type Spot = `desk:${DeveloperId | 'codex'}` | `visit:${DeveloperId | 'codex' | 'you'}` | 'meetingLeft' | 'meetingRight' | 'bench' | `lounge:${PersonId}`;

export interface Person {
  id: PersonId;
  activity: Activity;
  spot: Spot;
  /** A short sign above the head: what the person is doing there. */
  sign: 'none' | 'question' | 'done' | 'stop' | 'note';
  task?: Task;
  /** The part of the task this developer owns, when several work in parallel. */
  stream?: string;
  detail?: string;
}

/** Key of the latest event of one developer inside a task. */
export const streamKey = (taskId: string, stream: string) => `${taskId}#${stream}`;

function fromEvent(event: TaskEvent | undefined): Pick<Person, 'activity' | 'detail'> {
  const data = event?.data;
  const short = (path: string) => path.split('/').slice(-2).join('/');
  if (data?.kind === 'edit') return { activity: 'writing', detail: short(data.path) };
  if (data?.kind !== 'tool') return { activity: 'thinking' };
  return { activity: data.decision === 'deny' ? 'denied' : /^(Write|Edit|MultiEdit|NotebookEdit|apply_patch)/.test(data.name) ? 'writing' : 'reading', detail: short(data.summary) };
}

/**
 * Builders sit at their desks, a reviewer hands findings over at the builder's desk, competing planners meet
 * at the table, whoever needs you walks to your desk, and idle people wait in the lounge.
 */
export function deriveScene(tasks: Task[], latest: Record<string, TaskEvent>, now = Date.now()): Person[] {
  const people = Object.fromEntries([...DEVELOPERS, 'codex', 'synapse'].map((id) => [id, { id, activity: 'idle', spot: `lounge:${id}`, sign: 'none' }])) as Record<PersonId, Person>;
  const free: DeveloperId[] = [...DEVELOPERS];
  const put = (id: PersonId, patch: Partial<Person>) => {
    people[id] = { ...people[id], sign: 'none', stream: undefined, detail: undefined, ...patch };
  };
  // Oldest first, so a developer keeps the same desk while newer work starts and ends.
  for (const task of [...tasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const swap = task.mode?.strategy === 'cross-swap';
    // The specialist the work was given to; without one, whoever fits the request; then anyone free.
    const lead = task.mode?.roles.find(isDeveloperRole) ?? guessRole(`${task.title} ${task.prompt}`);
    const developer = (patch: Partial<Person>, role = lead) => {
      const id = role && free.includes(role) ? role : free[0];
      if (!id) return undefined;
      free.splice(free.indexOf(id), 1);
      put(id, { spot: `desk:${id}`, task, ...patch });
      return id;
    };
    switch (task.state) {
      case 'planning':
        if (['arena', 'debate', 'consensus'].includes(task.mode?.strategy ?? '')) {
          developer({ spot: 'meetingLeft', activity: 'thinking' });
          put('codex', { spot: 'meetingRight', activity: 'thinking', task });
        } else developer({ activity: 'thinking' });
        break;
      case 'implementing':
        if (swap) put('codex', { spot: 'desk:codex', task, ...fromEvent(latest[task.id]) });
        else if (task.workstreams.length > 1) for (const s of task.workstreams) developer({ stream: s.name, ...fromEvent(latest[streamKey(task.id, s.name)]) }, s.role ?? null);
        else developer(fromEvent(latest[task.id]));
        break;
      case 'fixing':
        // The reviewer walks over with the findings.
        if (swap) {
          put('codex', { spot: 'desk:codex', task, ...fromEvent(latest[task.id]) });
          developer({ spot: 'visit:codex', activity: 'reviewing', sign: 'note' });
        } else {
          const id = developer(fromEvent(latest[task.id]));
          if (id) put('codex', { spot: `visit:${id}`, activity: 'reviewing', sign: 'note', task });
        }
        break;
      case 'reviewing':
        if (swap) developer({ activity: 'reviewing' });
        else put('codex', { spot: 'desk:codex', activity: 'reviewing', task });
        break;
      case 'chatting':
        developer(fromEvent(latest[task.id]));
        break;
      case 'chat_waiting':
        developer({ spot: 'visit:you', activity: 'waiting', sign: 'question' });
        break;
      case 'preflight':
      case 'testing':
        put('synapse', { spot: 'bench', activity: 'testing', task });
        break;
      case 'awaiting_approval':
      case 'needs_decision':
      case 'blocked':
        put('synapse', { spot: 'visit:you', activity: 'waiting', sign: 'question', task });
        break;
      case 'ready':
        if (now - Date.parse(task.updatedAt) < 3 * 60 * 1000 && people.synapse.activity === 'idle') put('synapse', { spot: 'visit:you', sign: 'done', task });
        break;
      default:
    }
  }
  for (const p of Object.values(people)) if (p.activity === 'denied') p.sign = 'stop';
  return [...DEVELOPERS.map((id) => people[id]), people.codex, people.synapse];
}
