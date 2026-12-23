// Repository, task and event types shared by core and renderer.
import type { AgentId } from './agents';
import type { ResponseLanguage } from './types';
import type { DeveloperRole, TaskMode } from './modes';

export interface Repository {
  id: string;
  path: string;
  name: string;
  baseBranch: string;
  testCommand: string | null;
  /** Starts the project's local dev server (preview). */
  devCommand: string | null;
  addedAt: string;
}

/**
 * Task lifecycle. "planned" ends a Plan-only task with no repository writes.
 * "blocked" waits for the user (e.g. a failed preflight); "needs_decision" follows the review cap.
 */
export type TaskState =
  | 'draft'
  | 'planning'
  | 'awaiting_approval'
  | 'planned'
  | 'preflight'
  | 'blocked'
  | 'implementing'
  | 'reviewing'
  | 'fixing'
  | 'needs_decision'
  | 'testing'
  | 'ready'
  | 'failed'
  | 'cancelled'
  // Direct chat: waiting for a message, answering, and waiting for an edit permission.
  | 'chat'
  | 'chatting'
  | 'chat_waiting';

/** A group of files one implementer owns; folders end with "/". Paths are absolute. */
export interface Workstream {
  name: string;
  /** The specialist who does this part. */
  role?: DeveloperRole;
  paths: string[];
}

export const ACTIVE_STATES: readonly TaskState[] = ['planning', 'preflight', 'implementing', 'reviewing', 'fixing', 'testing', 'chatting', 'chat_waiting'];
/** States that wait for the user. */
export const PENDING_STATES: readonly TaskState[] = ['awaiting_approval', 'needs_decision', 'chat_waiting'];
export const CHAT_STATES: readonly TaskState[] = ['chat', 'chatting', 'chat_waiting'];

export interface Task {
  id: string;
  title: string;
  prompt: string;
  state: TaskState;
  repoIds: string[];
  branch: string | null;
  responseLanguage: ResponseLanguage;
  reviewRound: number;
  /** Empty for a single implementer. */
  workstreams: Workstream[];
  /** Set when the app stopped mid-task; Resume continues from here. */
  interruptedPhase: 'implementing' | 'fixing' | 'reviewing' | 'testing' | null;
  mode: TaskMode;
  /** Arena/debate/consensus: the competing plans; the chosen one is in the task's plan. */
  altPlans: { agent: AgentId | 'merged'; text: string }[];
  createdAt: string;
  updatedAt: string;
  fixture: boolean;
}

export type Severity = 'critical' | 'major' | 'minor' | 'nit';

export interface ReviewFinding {
  severity: Severity;
  file: string;
  line: number | null;
  evidence: string;
  impact: string;
  fix: string;
}

export type PreflightProblemCode =
  | 'not_a_repository'
  | 'operation_in_progress'
  | 'detached_head'
  | 'base_missing'
  | 'dirty_on_other_commit'
  | 'dirty_on_other_branch'
  | 'dirty_on_task_branch'
  | 'dirty_cannot_switch'
  | 'branch_failed';

export interface PreflightProblem {
  code: PreflightProblemCode;
  detail?: string;
}

export interface PreflightResult {
  repo: string;
  ok: boolean;
  problems: PreflightProblem[];
  action: 'create' | 'switch' | 'reuse' | 'none';
  dirty: string[];
  baseCommit?: string;
  head?: string;
}

export interface ContextPacket {
  agent: AgentId;
  billing: string | null;
  folders: string[];
  prompt: string;
  replyLanguage: string;
  mode?: TaskMode;
  models?: { claude: string; codex: string };
  /** Paths only; the agent reads them itself if it needs to. */
  suggestedFiles?: { repo: string; path: string }[];
  /** Memory entries included in the prompt, shown so the user can see exactly what goes out. */
  memories?: { id: string; kind: string; text: string }[];
}

/** One line of an edit shown in the chat: context, added or removed. */
export interface EditLine {
  type: ' ' | '+' | '-' | '@';
  text: string;
}

export interface EditPreview {
  lines: EditLine[];
  added: number;
  removed: number;
  /** The file does not exist yet. */
  created: boolean;
  truncated: boolean;
}

export type EditDecision = 'allow' | 'allow_all' | 'deny';

export type TaskEventData =
  | { kind: 'user_message'; text: string; /** Name of an image sent with it. */ image?: string }
  | { kind: 'context_packet'; packet: ContextPacket }
  | { kind: 'agent_text'; agent: AgentId; text: string; stream?: string }
  | { kind: 'tool'; agent: AgentId; name: string; summary: string; decision: 'allow' | 'deny'; stream?: string }
  | { kind: 'workstreams'; streams: Workstream[] }
  | { kind: 'external_edit'; path: string; owned: boolean }
  | { kind: 'resumed'; phase: string }
  | { kind: 'alt_plan'; agent: AgentId | 'merged'; text: string }
  | { kind: 'critique'; agent: AgentId; text: string }
  | { kind: 'answer'; agent: AgentId; text: string }
  /** An edit in a direct chat. `auto`: the chat accepts edits, so no permission was asked. */
  | { kind: 'edit'; id: string; tool: string; path: string; preview: EditPreview; auto: boolean }
  /** `expired`: the turn ended before the user decided; nothing was written. */
  /** Files put back to how they were before a message. `skipped` were changed by someone else since. */
  | { kind: 'rewind'; restored: string[]; skipped: string[] }
  | { kind: 'edit_answer'; id: string; decision: EditDecision | 'expired'; feedback?: string }
  | { kind: 'plan'; text: string }
  | { kind: 'preflight'; results: PreflightResult[] }
  | { kind: 'branch'; repo: string; branch: string; action: string }
  | { kind: 'review'; round: number; summary: string; findings: ReviewFinding[] }
  | { kind: 'tests'; repo: string; command: string; exitCode: number | null; output: string }
  | { kind: 'usage'; agent: AgentId; input: number; output: number; cacheRead: number; cacheWrite: number }
  | { kind: 'state'; from: TaskState; to: TaskState }
  | { kind: 'stopped'; agent: AgentId; reason: string }
  | { kind: 'error'; message: string };

export interface TaskEvent {
  id: number;
  taskId: string;
  at: string;
  data: TaskEventData;
}

export interface RepoDiff {
  repo: string;
  name: string;
  diff: string;
  files: string[];
  truncated: boolean;
}
