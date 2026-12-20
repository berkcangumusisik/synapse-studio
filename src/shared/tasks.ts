// Repository, task and event types shared by core and renderer.
import type { AgentId } from './agents';
import type { ResponseLanguage } from './types';
import type { TaskMode } from './modes';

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
  | 'cancelled';

/** A group of files one implementer owns; folders end with "/". Paths are absolute. */
export interface Workstream {
  name: string;
  paths: string[];
}

export const ACTIVE_STATES: readonly TaskState[] = ['planning', 'preflight', 'implementing', 'reviewing', 'fixing', 'testing'];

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

export type TaskEventData =
  | { kind: 'user_message'; text: string }
  | { kind: 'context_packet'; packet: ContextPacket }
  | { kind: 'agent_text'; agent: AgentId; text: string }
  | { kind: 'tool'; agent: AgentId; name: string; summary: string; decision: 'allow' | 'deny'; stream?: string }
  | { kind: 'workstreams'; streams: { name: string; paths: string[] }[] }
  | { kind: 'external_edit'; path: string; owned: boolean }
  | { kind: 'resumed'; phase: string }
  | { kind: 'alt_plan'; agent: AgentId | 'merged'; text: string }
  | { kind: 'critique'; agent: AgentId; text: string }
  | { kind: 'answer'; agent: AgentId; text: string }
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
