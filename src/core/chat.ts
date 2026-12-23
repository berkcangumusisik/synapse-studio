// Direct chat with Claude, like Claude Code: one conversation per chat, one CLI turn per message.
// Edits happen on the branch that is checked out, and each one waits for the user's permission unless they
// switched this chat to "accept edits". Shell stays blocked and nothing is ever committed.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import type { EditDecision, Repository, Task, TaskEvent, TaskEventData, TaskState } from '@shared/tasks';
import type { ChatPermission, DeveloperRole, Preset } from '@shared/modes';
import { DEFAULT_MODE, isDeveloperRole, PRESET_SETTINGS, ROLES } from '@shared/modes';
import type { Store, TaskRecord } from './db';
import type { AgentManager } from './agents/manager';
import { ClaudeSession, type ClaudeResult, type ToolDecision, type ToolPolicy } from './agents/claude';
import { buildPolicy } from './agents/policy';
import type { GitRunner } from './git';
import { hashFile } from './ownership';
import { applyEdit, previewEdit } from './edit-preview';
import { parseImage, type ImageData } from './attachments';

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** Task states in which other agents may be writing to a repository. */
export const TASK_WRITING: readonly TaskState[] = ['preflight', 'implementing', 'reviewing', 'fixing', 'testing'];

const MAX_CHECKPOINT = 5 * 1024 * 1024;
const targetOf = (input: Record<string, unknown>) => String(input.file_path ?? input.notebook_path ?? '');

interface Pending {
  path: string;
  input: Record<string, unknown>;
  hash: string | null;
  resolve: (decision: ToolDecision) => void;
}

interface Turn {
  /** The user message this turn answers; its checkpoints are stored under this id. */
  eventId: number;
  session: ClaudeSession;
  pending: Map<string, Pending>;
  stopped: boolean;
}

export interface ChatOptions {
  claudeModel?: string;
  claudeEffort?: string;
  /** Reviews the working tree with Codex and records the result as a chat event. */
  review?: (task: TaskRecord) => Promise<void>;
  stopReview?: (taskId: string) => void;
  /** Keeps an image so the chat can show it again; returns its name. */
  saveImage?: (image: ImageData) => string;
}

export class Chats {
  private turns = new Map<string, Turn>();
  private reviewing = new Set<string>();

  constructor(
    private store: Store,
    private agents: AgentManager,
    private git: GitRunner,
    private emit: (topic: 'task' | 'task_event' | 'chat_delta', payload: unknown) => void,
    private replyLanguage: () => string,
    private options: ChatOptions = {},
  ) {}

  private event(taskId: string, data: TaskEventData): TaskEvent {
    const event = this.store.addEvent(taskId, data);
    this.emit('task_event', event);
    return event;
  }

  private setState(taskId: string, state: TaskState): void {
    if (this.store.getTask(taskId)?.state !== state) this.emit('task', this.store.updateTask(taskId, { state }));
  }

  private repos(task: Task): Repository[] {
    return task.repoIds.map((id) => this.store.getRepository(id)).filter((r): r is Repository => Boolean(r));
  }

  private chat(taskId: string): TaskRecord {
    const task = this.store.getTask(taskId);
    if (!task || task.mode.intent !== 'chat') throw new Error('chat_not_found');
    return task;
  }

  async start(input: { text: string; repoIds: string[]; permission: ChatPermission; preset: Preset; role?: DeveloperRole; image?: string }): Promise<TaskRecord> {
    const text = input.text.trim();
    if (input.image) parseImage(input.image); // refused before a chat exists for it
    if (!text) throw new Error('empty_prompt');
    const repoIds = input.repoIds.filter((id) => this.store.getRepository(id));
    if (repoIds.length === 0) throw new Error('no_repository');
    const mode = { ...DEFAULT_MODE, intent: 'chat' as const, permission: input.permission, preset: input.preset, roles: isDeveloperRole(input.role) ? [input.role] : [] };
    let task = this.store.createTask({ title: text.split('\n')[0]!.slice(0, 80), prompt: text, repoIds, responseLanguage: 'follow', mode });
    // The Changes view compares the working tree with the commit the chat started from.
    const baseCommits: Record<string, string> = {};
    for (const repo of this.repos(task)) {
      const head = (await this.git(['rev-parse', '--verify', '--quiet', 'HEAD'], repo.path)).stdout.trim();
      if (head) baseCommits[repo.id] = head;
    }
    task = this.store.updateTask(task.id, { state: 'chat', baseCommits });
    this.emit('task', task);
    this.send(task.id, text, input.image);
    return this.store.getTask(task.id)!;
  }

  send(taskId: string, message: string, dataUrl?: string): void {
    const task = this.chat(taskId);
    const text = message.trim();
    if (!text) throw new Error('empty_prompt');
    if (this.turns.has(taskId) || this.reviewing.has(taskId)) throw new Error('task_busy');
    const image = dataUrl ? parseImage(dataUrl) : undefined;
    const name = image && this.options.saveImage?.(image);
    const note = this.rewindNote(taskId);
    const { id } = this.event(taskId, { kind: 'user_message', text, ...(name ? { image: name } : {}) });
    this.runTurn(task, id, note + plainMentions(text, this.repos(task)), image);
  }

  private runTurn(task: TaskRecord, eventId: number, text: string, image?: ImageData, resume = task.claudeSession): void {
    const taskId = task.id;
    const repos = this.repos(task);
    const check = this.agents.canRun('claude'); // before every message, not once per chat
    if (!check.ok) return void this.event(taskId, { kind: 'stopped', agent: 'claude', reason: check.reason });
    if (repos.length === 0) return void this.event(taskId, { kind: 'error', message: 'no_repository' });

    const preset = PRESET_SETTINGS[task.mode.preset] ?? PRESET_SETTINGS.balanced;
    const session = new ClaudeSession({
      executable: check.executable,
      cwd: repos[0]!.path,
      env: this.agents.env(),
      mode: task.mode.permission === 'plan' ? 'plan' : 'implement',
      policy: this.policy(taskId, repos),
      askUser: (tool) => (WRITE_TOOLS.has(tool) && this.permission(taskId) === 'ask' ? (name, input) => this.askEdit(taskId, name, input) : null),
      resumeSessionId: resume ?? undefined,
      addDirs: repos.slice(1).map((r) => r.path),
      model: this.options.claudeModel ?? (preset.claudeModel || undefined),
      effort: this.options.claudeEffort ?? preset.claudeEffort,
      systemPrompt: this.systemPrompt(task, repos),
      streamText: true,
      onWritten: (_tool, input) => {
        const path = targetOf(input);
        if (path) this.store.setCheckpointResult(taskId, eventId, path, hashFile(path));
      },
    });
    const turn: Turn = { eventId, session, pending: new Map(), stopped: false };
    this.turns.set(taskId, turn);
    this.setState(taskId, 'chatting');
    let plan: string | null = null;
    let stopReason: string | null = null;
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      this.expire(taskId, turn);
      this.turns.delete(taskId);
      this.setState(taskId, 'chat');
    };
    session.on('init', ({ sessionId }: { sessionId: string | null }) => {
      if (sessionId) this.store.updateTask(taskId, { claudeSession: sessionId });
    });
    session.on('delta', (chunk: string) => this.emit('chat_delta', { taskId, chunk }));
    session.on('text', (t: string) => this.event(taskId, { kind: 'agent_text', agent: 'claude', text: t }));
    session.on('tool', (tool: { name: string; summary: string; decision: 'allow' | 'deny' }, input: Record<string, unknown>) => {
      if (tool.decision === 'allow' && WRITE_TOOLS.has(tool.name)) {
        // Accepted without asking: still kept and shown, with the same diff as a permission card.
        this.checkpoint(taskId, eventId, input);
        this.recordEdit(taskId, tool.name, input, true);
      } else if (tool.name !== 'ExitPlanMode') this.event(taskId, { kind: 'tool', agent: 'claude', ...tool });
    });
    session.on('plan', (p: string) => (plan = p));
    session.on('rate_limit', (limits) => this.agents.updateLimits(limits));
    session.on('stopped', ({ reason }: { reason: string }) => {
      stopReason = reason;
      if (reason !== 'cancelled') this.event(taskId, { kind: 'stopped', agent: 'claude', reason });
    });
    session.on('result', (result: ClaudeResult) => {
      session.end();
      if (done) return;
      if (plan) this.event(taskId, { kind: 'plan', text: plan });
      if (result.usage) this.event(taskId, { kind: 'usage', agent: 'claude', ...result.usage });
      if (result.isError && !stopReason) this.event(taskId, { kind: 'error', message: result.text || 'claude_error' });
      finish();
    });
    session.on('exit', (code: number | null, _reason: string | null, stderr: string) => {
      if (done) return;
      const lost = resume && !turn.stopped && !stopReason && /No conversation found/i.test(stderr);
      if (!turn.stopped && !stopReason && !lost) this.event(taskId, { kind: 'error', message: `claude_exit_${code}: ${stderr}` });
      finish();
      // The CLI no longer has this session (it cleans up old ones): continue in a new one.
      if (!lost) return;
      this.event(taskId, { kind: 'error', message: 'session_lost' });
      this.runTurn(this.store.updateTask(taskId, { claudeSession: null }), eventId, text, image, null);
    });
    // A message that starts with "/" would be read as a CLI command.
    session.send(text.startsWith('/') ? `The user wrote:\n${text}` : text, image);
  }

  private permission(taskId: string): ChatPermission {
    return this.store.getTask(taskId)?.mode.permission ?? 'ask';
  }

  /** Read at every call, so switching the mode applies to the edit the agent tries next. */
  private policy(taskId: string, repos: Repository[]): ToolPolicy {
    const roots = repos.map((r) => r.path);
    const writable = buildPolicy({ readRoots: roots, writeRoots: roots });
    const readOnly = buildPolicy({ readRoots: roots, writeRoots: [], readOnlyReason: 'This chat is in plan mode, which is read-only. Present a plan instead.' });
    return (tool, input) => {
      if (this.permission(taskId) === 'plan') return readOnly(tool, input);
      const verdict = writable(tool, input);
      if (verdict.decision === 'allow' && WRITE_TOOLS.has(tool)) {
        const busy = this.store.listTasks().find((t) => TASK_WRITING.includes(t.state) && t.repoIds.some((id) => repos.some((r) => r.id === id)));
        if (busy) return { decision: 'deny', reason: `The task "${busy.title}" is working in this repository. Tell the user to wait for it or cancel it.` };
      }
      return verdict;
    };
  }

  private systemPrompt(task: TaskRecord, repos: Repository[]): string {
    const role = ROLES.find((r) => r.id === task.mode.roles[0]);
    return [
      'You are chatting with a developer inside Synapse Studio, a desktop app.',
      ...(role ? [`You are the ${role.id} specialist of their team. ${role.instructions} Still help with anything else they ask.`] : []),
      `Work only inside these repositories: ${repos.map((r) => `${r.name} (${r.path})`).join('; ')}.`,
      'Edit files with the edit tools; the user sees each change as a diff and may allow or refuse it. If they refuse, follow their feedback and do not retry the same edit.',
      'Find files yourself with Glob and Grep. Shell commands are blocked: ask the user only for commands that must really run, such as tests. Never commit.',
      `Reply in ${this.replyLanguage()}.`,
    ].join('\n');
  }

  private recordEdit(taskId: string, tool: string, input: Record<string, unknown>, auto: boolean): { id: string; path: string } {
    const path = targetOf(input);
    const id = randomUUID();
    this.event(taskId, { kind: 'edit', id, tool, path, preview: previewEdit(path, input), auto });
    return { id, path };
  }

  private askEdit(taskId: string, tool: string, input: Record<string, unknown>): Promise<ToolDecision> {
    const turn = this.turns.get(taskId);
    if (!turn || turn.stopped) return Promise.resolve({ decision: 'deny', reason: 'The user stopped this turn.' });
    const { id, path } = this.recordEdit(taskId, tool, input, false);
    this.setState(taskId, 'chat_waiting');
    return new Promise((resolve) => turn.pending.set(id, { path, input, hash: hashFile(path), resolve }));
  }

  answer(taskId: string, id: string, decision: EditDecision, feedback?: string): void {
    const turn = this.turns.get(taskId);
    const pending = turn?.pending.get(id);
    if (!turn || !pending) throw new Error('permission_expired');
    turn.pending.delete(id);
    const note = feedback?.trim() || undefined;
    this.event(taskId, { kind: 'edit_answer', id, decision, ...(note ? { feedback: note } : {}) });
    if (decision === 'allow_all') this.setOptions(taskId, { permission: 'accept' });
    if (decision === 'deny') pending.resolve({ decision: 'deny', reason: note ? `The user refused this edit and said: ${note}` : 'The user refused this edit. Ask what they want instead.' });
    // The diff the user approved must still be the change that gets written.
    else if (hashFile(pending.path) !== pending.hash) pending.resolve({ decision: 'deny', reason: 'The file changed while the user was deciding. Read it again and propose the edit again.' });
    else {
      this.checkpoint(taskId, turn.eventId, pending.input);
      pending.resolve({ decision: 'allow' });
    }
    if (turn.pending.size === 0) this.setState(taskId, 'chatting');
  }

  /** Remembers a file as it is right before an allowed edit. */
  private checkpoint(taskId: string, eventId: number, input: Record<string, unknown>): void {
    const path = targetOf(input);
    let before: Buffer | null = null;
    if (existsSync(path)) {
      before = readFileSync(path);
      if (before.length > MAX_CHECKPOINT) return; // too large to keep; such a file is simply not offered back
    }
    // The expected result, in case the turn stops before the CLI reports the write.
    const after = applyEdit(before?.toString('utf8') ?? '', input);
    this.store.addCheckpoint(taskId, eventId, path, before, after === null ? null : createHash('sha256').update(after).digest('hex'));
  }

  proposal(taskId: string, id: string): { path: string; before: string; after: string } | null {
    const pending = this.turns.get(taskId)?.pending.get(id);
    if (!pending) return null;
    const before = existsSync(pending.path) ? readFileSync(pending.path, 'utf8') : '';
    const after = applyEdit(before, pending.input);
    return after === null || before.length + after.length > MAX_CHECKPOINT ? null : { path: pending.path, before, after };
  }

  /**
   * Puts files back to how they were before a message. A file is touched only when it still holds exactly what
   * Claude left; anything the user or another program changed since stays as it is and is reported.
   */
  rewind(taskId: string, eventId: number): { restored: string[]; skipped: string[] } {
    const task = this.chat(taskId);
    if (this.turns.has(taskId) || this.reviewing.has(taskId)) throw new Error('task_busy');
    const busy = this.store.listTasks().find((t) => (TASK_WRITING.includes(t.state) || this.turns.has(t.id)) && t.repoIds.some((id) => task.repoIds.includes(id)));
    if (busy) throw new Error(`repo_busy:${busy.title}`);
    const files = new Map<string, { before: Buffer | null; afterHash: string | null }>();
    for (const c of this.store.checkpointsFrom(taskId, eventId)) files.set(c.path, { before: files.has(c.path) ? files.get(c.path)!.before : c.before, afterHash: c.afterHash });
    const restored: string[] = [];
    const skipped: string[] = [];
    const allowed = buildPolicy({ readRoots: [], writeRoots: this.repos(task).map((r) => r.path) });
    for (const [path, { before, afterHash }] of files) {
      const current = hashFile(path);
      const original = before === null ? null : createHash('sha256').update(before).digest('hex');
      if (current !== original) {
        if (current !== afterHash || allowed('Write', { file_path: path }).decision !== 'allow') {
          skipped.push(path);
          continue;
        }
        if (before === null) rmSync(path);
        else {
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, before);
        }
        restored.push(path);
      }
      this.store.removeCheckpoints(taskId, eventId, path);
    }
    this.event(taskId, { kind: 'rewind', restored, skipped });
    return { restored, skipped };
  }

  /** Claude's memory still holds the undone edits, so the next message says what was put back. */
  private rewindNote(taskId: string): string {
    const events = this.store.listEvents(taskId).map((e) => e.data);
    const since = events.slice(events.map((e) => e.kind).lastIndexOf('user_message') + 1);
    const files = [...new Set(since.flatMap((e) => (e.kind === 'rewind' ? e.restored : [])))];
    return files.length ? `Note: the user undid your earlier edits to these files. Read them again before relying on their content: ${files.join(', ')}.\n\n` : '';
  }

  /** Nothing may stay clickable, and the CLI must never wait for an answer that cannot come. */
  private expire(taskId: string, turn: Turn): void {
    for (const [id, pending] of turn.pending) {
      this.event(taskId, { kind: 'edit_answer', id, decision: 'expired' });
      pending.resolve({ decision: 'deny', reason: 'The user stopped this turn.' });
    }
    turn.pending.clear();
  }

  stop(taskId: string): void {
    if (this.reviewing.has(taskId)) return this.options.stopReview?.(taskId);
    const turn = this.turns.get(taskId);
    if (!turn) return;
    turn.stopped = true;
    this.expire(taskId, turn);
    turn.session.stop('cancelled'); // 'exit' finishes the turn
  }

  setOptions(taskId: string, patch: { permission?: ChatPermission; preset?: Preset }): void {
    const task = this.chat(taskId);
    const mode = { ...task.mode, ...(patch.permission ? { permission: patch.permission } : {}), ...(patch.preset ? { preset: patch.preset } : {}) };
    this.emit('task', this.store.updateTask(taskId, { mode }));
  }

  /** Codex reads the working tree and reports; it never writes. Only on the user's click. */
  async review(taskId: string): Promise<void> {
    const task = this.chat(taskId);
    if (this.turns.has(taskId) || this.reviewing.has(taskId)) throw new Error('task_busy');
    this.reviewing.add(taskId);
    this.setState(taskId, 'reviewing');
    try {
      await this.options.review?.(task);
    } finally {
      this.reviewing.delete(taskId);
      this.setState(taskId, 'chat');
    }
  }

  /** A turn cut off by a quit or crash: its open permission requests can no longer be answered. */
  recoverAfterRestart(): void {
    for (const task of this.store.listTasks()) {
      if (task.mode.intent !== 'chat' || task.state === 'chat') continue;
      const events = this.store.listEvents(task.id).map((e) => e.data);
      const answered = new Set(events.flatMap((e) => (e.kind === 'edit_answer' ? [e.id] : [])));
      for (const e of events) if (e.kind === 'edit' && !e.auto && !answered.has(e.id)) this.store.addEvent(task.id, { kind: 'edit_answer', id: e.id, decision: 'expired' });
      this.store.addEvent(task.id, { kind: 'error', message: 'interrupted' });
      this.store.updateTask(task.id, { state: 'chat' });
    }
  }
}

/**
 * "@src/a.ts" names a file for Claude to read under this app's rules. The CLI would otherwise paste the file's
 * content into the message itself, secrets included, so the "@" is removed from existing files.
 */
export function plainMentions(text: string, repos: Pick<Repository, 'path'>[]): string {
  return text.replace(/(^|[\s(])@([^\s@]+)/g, (match, before: string, target: string) => {
    const path = target.replace(/[),.;!?]+$/, '').replace(/:\d+(-\d+)?$/, '');
    return path && repos.some((r) => existsSync(isAbsolute(path) ? path : join(r.path, path))) ? `${before}${target}` : match;
  });
}
