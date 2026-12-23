// Task lifecycle: plan → approval → preflight → implement (Claude, 1–4 workstreams) → review (Codex)
// → fix (≤2) → tests → evidence. Every model call passes AgentManager.canRun first, per session.
// Nothing writes to a repository before approval; nothing is ever committed by Synapse.
import { shellCommand } from './agents/env';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Locale, ResponseLanguage } from '@shared/types';
import type { AgentId } from '@shared/agents';
import type { ContextPacket, PreflightResult, RepoDiff, Repository, ReviewFinding, Task, TaskEventData, TaskState, Workstream } from '@shared/tasks';
import { ACTIVE_STATES } from '@shared/tasks';
import type { Store, TaskRecord } from './db';
import type { AgentManager } from './agents/manager';
import { ClaudeSession, type ClaudeResult, type ToolPolicy } from './agents/claude';
import { CodexAppServer, codexLimitsFromResponse, withTimeout } from './agents/codex';
import { branchSlug, diffAgainst, enterTaskBranch, preflight, type GitRunner } from './git';
import { owns, parseWorkstreams, WriteGuard } from './ownership';
import type { CodexFileChange } from './agents/codex';
import { ANSWER_INTENTS, INTENT_PROMPTS, MAX_DEVELOPERS, PRESET_SETTINGS, ROLES, type TaskMode } from '@shared/modes';
import { realpathSync } from 'node:fs';
import { buildPolicy } from './agents/policy';
import { plainMentions } from './chat';

export const MAX_REVIEW_ROUNDS = 2;
type TurnResult = { ok: true; text: string } | { ok: false; reason: string; blocked: boolean };
const LANGUAGE_NAMES: Record<Locale, string> = { tr: 'Turkish', en: 'English' };


type Emit = (topic: 'task' | 'task_event' | 'terminal', payload: unknown) => void;
type Phase = NonNullable<Task['interruptedPhase']>;

export interface EngineOptions {
  claudeModel?: string;
  claudeEffort?: string;
  codexModel?: string;
  codexEffort?: string;
}

/** Local project knowledge offered to a task. Everything it returns is shown in the context packet. */
export interface ContextProvider {
  suggestFiles(task: Task, repos: Repository[]): { repo: string; path: string }[];
  memories(task: Task, repos: Repository[]): { id: string; kind: string; text: string }[];
  taskFinished(task: TaskRecord, info: { files: { repoId: string; path: string }[]; reviewSummary: string; testsPassed: boolean | null }): void;
  /** Deterministic localization audit summary, added to Translate tasks. */
  l10nSummary?(repos: Repository[]): Promise<string>;
}

interface Running {
  claudes: Set<ClaudeSession>;
  codex?: CodexAppServer;
  tests?: ReturnType<typeof spawn>;
  guard?: WriteGuard;
  cancelled: boolean;
  paused: boolean;
}

export class TaskEngine {
  private running = new Map<string, Running>();

  constructor(
    private store: Store,
    private agents: AgentManager,
    private git: GitRunner,
    private emit: Emit,
    private interfaceLocale: () => Locale,
    private options: EngineOptions = {},
    private context?: ContextProvider,
  ) {}

  // ---- helpers -------------------------------------------------------------------------------

  private event(taskId: string, data: TaskEventData) {
    this.emit('task_event', this.store.addEvent(taskId, data));
  }

  private setState(task: TaskRecord, to: TaskState, patch: Parameters<Store['updateTask']>[1] = {}): TaskRecord {
    const next = this.store.updateTask(task.id, { ...patch, state: to });
    if (task.state !== to) this.event(task.id, { kind: 'state', from: task.state, to });
    this.emit('task', next);
    return next;
  }

  private fail(taskId: string, message: string): void {
    const task = this.store.getTask(taskId);
    if (!task) return;
    this.stopRun(taskId);
    this.event(taskId, { kind: 'error', message });
    this.setState(task, 'failed');
  }

  private stopRun(taskId: string) {
    const run = this.running.get(taskId);
    if (!run) return;
    run.cancelled = true;
    for (const c of run.claudes) c.stop('cancelled');
    run.codex?.stop();
    run.tests?.kill('SIGTERM');
    run.guard?.stop();
    this.running.delete(taskId);
  }

  private runFor(taskId: string): Running {
    let run = this.running.get(taskId);
    if (!run) {
      run = { claudes: new Set(), cancelled: false, paused: false };
      this.running.set(taskId, run);
    }
    return run;
  }

  private repos(task: Task): Repository[] {
    return task.repoIds.map((id) => this.store.getRepository(id)).filter((r): r is Repository => Boolean(r));
  }

  /** Read at every turn, so a change in the composer applies to the next agent reply only. */
  replyLanguage(_lang?: ResponseLanguage): string {
    const lang = this.store.getPreferences().responseLanguage;
    return LANGUAGE_NAMES[lang === 'follow' ? this.interfaceLocale() : lang];
  }

  private gate(taskId: string, agent: AgentId): string | null {
    const check = this.agents.canRun(agent);
    if (check.ok) return check.executable;
    this.event(taskId, { kind: 'stopped', agent, reason: check.reason });
    return null;
  }

  // ---- public actions ------------------------------------------------------------------------

  /** Creates a draft and shows exactly what the first model call will contain. Nothing is sent yet. */
  async createWithContext(input: { prompt: string; repoIds: string[]; responseLanguage: ResponseLanguage; mode?: TaskMode }): Promise<TaskRecord> {
    if (input.mode?.intent === 'translate' && this.context?.l10nSummary) {
      const repos = input.repoIds.map((id) => this.store.getRepository(id)).filter((r): r is Repository => Boolean(r));
      const summary = await this.context.l10nSummary(repos);
      return this.create({ ...input, prompt: `${input.prompt.trim()}\n\nLocalization audit (local, deterministic):\n${summary}` });
    }
    return this.create(input);
  }

  create(input: { prompt: string; repoIds: string[]; responseLanguage: ResponseLanguage; mode?: TaskMode }): TaskRecord {
    const prompt = input.prompt.trim();
    if (!prompt) throw new Error('empty_prompt');
    if (input.mode?.intent === 'chat') throw new Error('use_chat'); // see chat.ts
    const repoIds = input.repoIds.filter((id) => this.store.getRepository(id));
    if (repoIds.length === 0) throw new Error('no_repository');
    const title = prompt.split('\n')[0]!.slice(0, 80);
    const task = this.store.createTask({ title, prompt, repoIds, responseLanguage: input.responseLanguage, mode: input.mode });
    this.event(task.id, { kind: 'user_message', text: prompt });
    const claude = this.agents.list().find((a) => a.id === 'claude');
    const repos = this.repos(task);
    const packet: ContextPacket = {
      agent: 'claude',
      billing: claude?.billing.source ?? null,
      folders: repos.map((r) => r.path),
      prompt: this.planPrompt(task),
      replyLanguage: this.replyLanguage(task.responseLanguage),
      suggestedFiles: this.context?.suggestFiles(task, repos) ?? [],
      memories: this.context?.memories(task, repos) ?? [],
      mode: task.mode,
      models: { claude: `${this.cfg(task).claudeModel ?? 'default'} · ${this.cfg(task).claudeEffort}`, codex: `${this.cfg(task).codexModel ?? 'default'} · ${this.cfg(task).codexEffort}` },
    };
    this.event(task.id, { kind: 'context_packet', packet });
    this.emit('task', task);
    return task;
  }

  /** User confirmed the context packet: start planning (read-only). */
  startPlanning(taskId: string): void {
    const task = this.requireState(taskId, ['draft']);
    const packet = this.store.listEvents(taskId).find((e) => e.data.kind === 'context_packet')?.data;
    // The prompt that is sent is the one the user saw, verbatim.
    const prompt = packet?.kind === 'context_packet' ? packet.packet.prompt : this.planPrompt(task);
    if (task.mode.intent === 'review') return void this.runReviewOnly(task);
    this.runPlanning(task, prompt, undefined);
  }

  /** Arena, debate and consensus: use another of the competing plans. */
  choosePlan(taskId: string, agent: string): void {
    const task = this.requireState(taskId, ['awaiting_approval']);
    const chosen = task.altPlans.find((p) => p.agent === agent);
    if (!chosen) throw new Error('plan_not_found');
    const streams = parseWorkstreams(chosen.text, this.repos(task), this.developers(task)) ?? [];
    this.event(taskId, { kind: 'plan', text: chosen.text });
    const next = this.store.updateTask(taskId, { plan: chosen.text, workstreams: streams });
    this.emit('task', next);
  }

  revise(taskId: string, feedback: string): void {
    const task = this.requireState(taskId, ['awaiting_approval']);
    this.event(taskId, { kind: 'user_message', text: feedback });
    const text = `The user asks for changes to the plan:\n\n${feedback}\n\nRevise the plan. Do not modify files. Call ExitPlanMode with the full revised plan, including the synapse-workstreams block. Reply in ${this.replyLanguage(task.responseLanguage)}.`;
    this.runPlanning(task, text, task.claudeSession ?? undefined);
  }

  /** Plan only: the task ends here with no repository writes. */
  planOnly(taskId: string): void {
    const task = this.requireState(taskId, ['awaiting_approval']);
    this.setState(task, 'planned');
  }

  cancel(taskId: string): void {
    const task = this.store.getTask(taskId);
    if (!task || task.mode.intent === 'chat' || ['planned', 'ready', 'cancelled'].includes(task.state)) return;
    this.stopRun(taskId);
    // Files already changed are left as they are; the user decides what to keep.
    this.setState(task, 'cancelled', { interruptedPhase: null });
  }

  /** Approve implementation: preflight every repository first, then create task branches. */
  async approve(taskId: string): Promise<void> {
    let task = this.requireState(taskId, ['awaiting_approval', 'blocked']);
    if (task.interruptedPhase) return this.resume(taskId);
    if (!(await this.prepareBranches(task))) return;
    task = this.store.getTask(taskId)!;
    void this.runImplementers(task, 'implementing', this.implementPrompt(task));
  }

  /** Continue an interrupted or paused task on its existing branch. Codex reviews restart from scratch. */
  async resume(taskId: string): Promise<void> {
    let task = this.requireState(taskId, ['blocked']);
    const phase = task.interruptedPhase;
    if (!phase) throw new Error('nothing_to_resume');
    if (!(await this.prepareBranches(task))) return;
    task = this.store.getTask(taskId)!;
    this.event(taskId, { kind: 'resumed', phase });
    if (phase === 'implementing' || phase === 'fixing') {
      const text = [
        'You were interrupted. Continue implementing the approved plan on the current branch.',
        'Read the files you already changed first; do not redo finished work. Files changed by someone else while you were away are protected: if you need them, say so instead of editing.',
        ...this.implementRules(task),
      ].join('\n');
      void this.runImplementers(task, phase, text);
    } else if (phase === 'reviewing') void this.runReview(task);
    else void this.runTests(task);
  }

  /** After the review cap: accept remaining findings and continue to tests. */
  acceptFindings(taskId: string): void {
    const task = this.requireState(taskId, ['needs_decision']);
    void this.runTests(task);
  }

  /** The user's comments on the finished changes: another fixing round, then review and tests as usual. */
  async comment(taskId: string, comments: string): Promise<void> {
    const text = comments.trim();
    if (!text) throw new Error('empty_prompt');
    const task = this.requireState(taskId, ['ready', 'needs_decision']);
    const previous = task.state;
    if (!(await this.prepareBranches(task))) {
      // Nothing started: the task stays as finished as it was, and the event above says why.
      const now = this.store.getTask(taskId)!;
      if (now.state !== previous) this.setState(now, previous);
      return;
    }
    this.event(taskId, { kind: 'user_message', text });
    const current = this.store.getTask(taskId)!;
    void this.runImplementers(current, 'fixing', ['The user reviewed your changes and left these comments:', plainMentions(text, this.repos(current)), 'Read the affected files first, then address every comment.', ...this.implementRules(current)].join('\n\n'));
  }

  diffs(taskId: string): Promise<RepoDiff[]> {
    const task = this.store.getTask(taskId);
    if (!task) return Promise.resolve([]);
    return Promise.all(
      this.repos(task)
        .filter((r) => task.baseCommits[r.id])
        .map(async (r) => ({ repo: r.path, name: r.name, ...(await diffAgainst(this.git, r.path, task.baseCommits[r.id]!)) })),
    );
  }

  /** Tasks interrupted by a crash or quit are never resumed silently: they wait for Resume. */
  recoverAfterRestart(): void {
    for (const task of this.store.listTasks()) {
      if (!ACTIVE_STATES.includes(task.state) || task.mode.intent === 'chat') continue;
      this.event(task.id, { kind: 'error', message: 'interrupted' });
      const phase = (['implementing', 'fixing', 'reviewing', 'testing'] as const).find((p) => p === task.state) ?? null;
      this.store.updateTask(task.id, { state: task.state === 'planning' ? 'draft' : task.state === 'preflight' ? 'awaiting_approval' : 'blocked', interruptedPhase: phase });
    }
  }

  // ---- phases --------------------------------------------------------------------------------

  private requireState(taskId: string, allowed: TaskState[]): TaskRecord {
    const task = this.store.getTask(taskId);
    if (!task) throw new Error('task_not_found');
    if (!allowed.includes(task.state)) throw new Error(`invalid_state:${task.state}`);
    if (this.running.has(taskId)) throw new Error('task_busy');
    return task;
  }

  /** Effective models and limits: engine overrides (tests, smoke runs) first, then the task's preset. */
  private cfg(task: Task) {
    const p = PRESET_SETTINGS[task.mode.preset] ?? PRESET_SETTINGS.balanced;
    return {
      claudeModel: this.options.claudeModel ?? (p.claudeModel || undefined),
      claudeEffort: this.options.claudeEffort ?? p.claudeEffort,
      codexModel: this.options.codexModel,
      codexEffort: this.options.codexEffort ?? p.codexEffort,
      reviewRounds: p.reviewRounds,
    };
  }

  private developers(task: Task): number {
    return Math.min(MAX_DEVELOPERS, Math.max(1, Math.round(task.mode.developers) || 1));
  }

  private rolesText(task: Task): string[] {
    const roles = ROLES.filter((r) => task.mode.roles.includes(r.id));
    return roles.length ? ['Roles for this task:', ...roles.map((r) => `- ${r.instructions} Expected output: ${r.expectedOutput} Done when: ${r.doneWhen}`)] : [];
  }

  private planPrompt(task: Task, forAgent: AgentId = 'claude'): string {
    const repos = this.repos(task);
    const suggested = this.context?.suggestFiles(task, repos) ?? [];
    const memories = this.context?.memories(task, repos) ?? [];
    const answer = ANSWER_INTENTS.includes(task.mode.intent);
    const finish = answer
      ? ['Answer in plain text as your final message. Do not plan an implementation and do not call ExitPlanMode.']
      : [
          'Write a concise plan: goal, files to change, steps, risks and how to test.',
          'End the plan with a fenced code block in the language `synapse-workstreams` containing JSON {"workstreams":[{"name":"…","role":"frontend|backend|mobile|tests","files":["path", "folder/"]}]}.',
          repos.length > 1 ? 'Prefix each path with its repository name and a slash.' : 'Paths are relative to the repository root.',
          this.developers(task) === 1
            ? 'Use exactly one workstream.'
            : `Use one workstream, unless the work splits cleanly into 2 to ${this.developers(task)} independent groups that share no file: each group is given to its own developer, and they work in parallel. The developers are specialists (frontend, backend, mobile, tests): give each group the role that fits it and use each role once. Never split work only to use more developers. Package manifests and lockfiles belong to one group only.`,
          forAgent === 'claude' ? 'When the plan is ready, call ExitPlanMode with the full plan.' : 'Return the full plan as your final message.',
        ];
    return [
      'You are working for the user in Synapse Studio. Do not modify any files and do not run commands.',
      ...(task.mode.intent === 'chat' ? [] : [INTENT_PROMPTS[task.mode.intent]]),
      ...this.rolesText(task),
      `Repositories you may read: ${repos.map((r) => `${r.name} (${r.path}, base branch ${r.baseBranch})`).join('; ')}.`,
      ...(suggested.length ? [`Files the local index suggests may be relevant: ${suggested.map((f) => `${f.repo}/${f.path}`).join(', ')}.`] : []),
      ...(memories.length ? ['Project notes the user keeps for this work:', ...memories.map((m) => `- (${m.kind}) ${m.text}`)] : []),
      '',
      `Task: ${plainMentions(task.prompt, repos)}`,
      '',
      ...finish,
      `Reply in ${this.replyLanguage(task.responseLanguage)}.`,
    ].join('\n');
  }

  private implementRules(task: Task): string[] {
    return [
      `Edit files only inside these repositories: ${this.repos(task)
        .map((r) => r.path)
        .join(', ')}.`,
      'Shell commands are blocked; Synapse Studio runs the tests after review. Do not commit.',
      `When done, summarise what you changed. Reply in ${this.replyLanguage(task.responseLanguage)}.`,
    ];
  }

  private implementPrompt(task: TaskRecord): string {
    return ['The user approved the plan. Implement it now.', ...this.rolesText(task), ...(task.mode.strategy === 'cross-swap' ? [`Approved plan:\n${task.plan ?? ''}`] : []), ...this.implementRules(task)].join('\n');
  }

  private async prepareBranches(task: TaskRecord): Promise<boolean> {
    const repos = this.repos(task);
    const busy = this.store
      .listTasks()
      .find((t) => t.id !== task.id && ['preflight', 'implementing', 'reviewing', 'fixing', 'testing', 'chatting', 'chat_waiting'].includes(t.state) && t.repoIds.some((id) => task.repoIds.includes(id)));
    if (busy) {
      // One checkout holds one branch: a task needing another branch in the same repository waits.
      this.event(task.id, { kind: 'error', message: `queue:${busy.title}` });
      return false;
    }
    const previous = task.state;
    task = this.setState(task, 'preflight');
    const branch = task.branch ?? `synapse/${branchSlug(task.title)}-${task.id.slice(0, 6)}`;
    const results: PreflightResult[] = [];
    for (const repo of repos) results.push(await preflight(this.git, repo.path, repo.baseBranch, branch));
    this.event(task.id, { kind: 'preflight', results });
    if (results.some((r) => !r.ok)) {
      this.setState(task, previous === 'blocked' ? 'blocked' : 'blocked', { branch });
      return false;
    }
    const baseCommits: Record<string, string> = { ...task.baseCommits };
    for (let i = 0; i < repos.length; i++) {
      const repo = repos[i]!;
      const check = results[i]!;
      const entered = await enterTaskBranch(this.git, check, repo.baseBranch, branch);
      if (!entered.ok) {
        // Partial setup: report precisely what happened; nothing is rolled back silently.
        this.event(task.id, { kind: 'preflight', results: [{ ...check, ok: false, problems: [{ code: 'branch_failed', detail: entered.error }], action: 'none' }] });
        this.setState(task, 'blocked', { branch, baseCommits });
        return false;
      }
      if (check.baseCommit && !baseCommits[repo.id]) baseCommits[repo.id] = check.baseCommit;
      this.event(task.id, { kind: 'branch', repo: repo.name, branch, action: check.action });
    }
    this.store.updateTask(task.id, { branch, baseCommits });
    return true;
  }

  private scopePolicy(task: Task, allowWrites: boolean, stream: Workstream | null, streams: Workstream[], guard: WriteGuard | null): ToolPolicy {
    const roots = this.repos(task).map((r) => r.path);
    return buildPolicy({ readRoots: roots, writeRoots: allowWrites ? roots : [], stream, streams, guard, readOnlyReason: 'Planning is read-only.' });
  }

  private startClaude(
    task: TaskRecord,
    opts: { mode: 'plan' | 'implement'; text: string; resume?: string; fork?: boolean; stream?: Workstream | null; streams?: Workstream[]; guard?: WriteGuard | null; ephemeral?: boolean },
    onDone: (result: ClaudeResult, plan: string | null, session: ClaudeSession) => void,
    onLost: (reason: string) => void,
  ): ClaudeSession | null {
    const executable = this.gate(task.id, 'claude'); // checked for every session, not once per task
    if (!executable) return null;
    const repos = this.repos(task);
    const run = this.runFor(task.id);
    const label = opts.stream?.name;
    const session = new ClaudeSession({
      executable,
      cwd: repos[0]!.path,
      env: this.agents.env(),
      mode: opts.mode,
      policy: this.scopePolicy(task, opts.mode === 'implement', opts.stream ?? null, opts.streams ?? [], opts.guard ?? null),
      resumeSessionId: opts.resume,
      forkSession: opts.fork,
      addDirs: repos.slice(1).map((r) => r.path),
      model: this.cfg(task).claudeModel,
      effort: this.cfg(task).claudeEffort,
      onWritten: (_tool, input) => {
        const target = String(input.file_path ?? input.notebook_path ?? '');
        if (target) opts.guard?.afterWrite(target);
      },
    });
    run.claudes.add(session);
    let plan: string | null = null;
    let finished = false;

    session.on('init', ({ sessionId }: { sessionId: string | null }) => {
      if (sessionId && opts.mode === 'plan' && !opts.ephemeral) this.store.updateTask(task.id, { claudeSession: sessionId });
    });
    session.on('text', (t: string) => this.event(task.id, { kind: 'agent_text', agent: 'claude', text: t, ...(label ? { stream: label } : {}) }));
    session.on('tool', (t: { name: string; summary: string; decision: 'allow' | 'deny' }) => this.event(task.id, { kind: 'tool', agent: 'claude', ...t, ...(label ? { stream: label } : {}) }));
    session.on('plan', (p: string) => (plan = p));
    session.on('rate_limit', (limits) => this.agents.updateLimits(limits));
    session.on('stopped', ({ reason }: { reason: string }) => {
      if (reason !== 'cancelled' && reason !== 'paused') this.event(task.id, { kind: 'stopped', agent: 'claude', reason });
    });
    session.on('result', (result: ClaudeResult) => {
      finished = true;
      if (result.usage) this.event(task.id, { kind: 'usage', agent: 'claude', ...result.usage });
      session.end();
      run.claudes.delete(session);
      if (!run.cancelled) onDone(result, plan, session);
    });
    session.on('exit', (code: number | null, stopReason: string | null, stderr: string) => {
      run.claudes.delete(session);
      if (!finished && !run.cancelled) onLost(stopReason ?? `claude_exit_${code}: ${stderr}`);
    });
    session.send(opts.text);
    return session;
  }

  private runPlanning(task: TaskRecord, text: string, resume: string | undefined): void {
    task = this.setState(task, 'planning');
    const started = this.startClaude(
      task,
      { mode: 'plan', text, resume },
      (result, plan) => {
        this.running.delete(task.id);
        const current = this.store.getTask(task.id)!;
        const planText = plan ?? (result.isError ? null : result.text.trim() || null);
        if (!planText) return this.fail(task.id, result.text || 'no_plan');
        if (ANSWER_INTENTS.includes(current.mode.intent)) {
          // Ask, explore, research…: the answer is the result; nothing to approve or write.
          this.event(task.id, { kind: 'answer', agent: 'claude', text: planText });
          this.setState(current, 'planned', { plan: planText });
          return;
        }
        if (['arena', 'debate', 'consensus'].includes(current.mode.strategy)) return void this.competePlans(current, planText);
        const streams = parseWorkstreams(planText, this.repos(current), this.developers(current)) ?? [];
        this.event(task.id, { kind: 'plan', text: planText });
        if (streams.length) this.event(task.id, { kind: 'workstreams', streams });
        this.setState(current, 'awaiting_approval', { plan: planText, workstreams: streams });
      },
      (reason) => this.fail(task.id, reason),
    );
    if (!started) {
      this.running.delete(task.id);
      this.setState(task, 'draft');
    }
  }

  /** Runs one implementer, or one per workstream in parallel, then hands over to review. */
  private async runImplementers(task: TaskRecord, phase: 'implementing' | 'fixing', text: string): Promise<void> {
    if (task.mode.strategy === 'cross-swap') return this.runCodexImplementer(task, phase, text);
    const streams: (Workstream | null)[] = phase === 'implementing' && task.workstreams.length > 1 ? task.workstreams : [null];
    task = this.setState(task, phase, { interruptedPhase: null });
    const run = this.runFor(task.id);
    const roots = this.repos(task).map((r) => r.path);
    const guard = new WriteGuard(
      roots,
      (path, owned) => {
        this.event(task.id, { kind: 'external_edit', path, owned });
        // A person is editing files the agents work on: pause instead of racing them.
        if (owned && !run.paused) this.pause(task.id, phase);
      },
      (path) => (task.workstreams.length > 1 ? task.workstreams.some((s) => owns(s, path)) : roots.some((r) => path.startsWith(`${r}/`))),
    );
    run.guard = guard;
    guard.watch();

    let pending = streams.length;
    let failed = false;
    const done = () => {
      if (--pending > 0 || failed || run.cancelled) return;
      guard.stop();
      void this.runReview(this.store.getTask(task.id)!);
    };
    const lost = (reason: string) => {
      if (failed || run.paused) return;
      failed = true;
      guard.stop();
      this.fail(task.id, reason);
    };
    for (const stream of streams) {
      const streamText = stream
        ? `${text}\n\n${stream.role ? `You are the team's ${stream.role} specialist. ${roleInstructions(stream.role)}\n\n` : ''}Your workstream: "${stream.name}". You may write only these paths: ${stream.paths.join(', ')}. Other developers handle the rest in parallel; do not touch their files.`
        : text;
      const started = this.startClaude(
        task,
        { mode: 'implement', text: streamText, resume: task.claudeSession ?? undefined, fork: true, stream, streams: streams.filter((s): s is Workstream => s !== null), guard },
        (result) => (result.isError ? lost(result.text || 'implementation_failed') : done()),
        lost,
      );
      if (!started) {
        failed = true;
        guard.stop();
        this.stopRun(task.id);
        this.setState(this.store.getTask(task.id)!, 'blocked', { interruptedPhase: phase });
        return;
      }
    }
  }

  private pause(taskId: string, phase: Phase) {
    const run = this.running.get(taskId);
    if (!run) return;
    run.paused = true;
    for (const c of run.claudes) c.stop('paused');
    run.guard?.stop();
    this.running.delete(taskId);
    this.setState(this.store.getTask(taskId)!, 'blocked', { interruptedPhase: phase });
  }

  private async runReview(task: TaskRecord): Promise<void> {
    task = this.setState(task, 'reviewing', { interruptedPhase: null });
    const diffs = await this.diffs(task.id);
    const prompt = this.reviewPrompt(task, diffs);
    // Cross review: the agent that did not implement reviews. Both reviewers are read-only.
    const swap = task.mode.strategy === 'cross-swap';
    const result = swap
      ? await this.claudeText(task, `${prompt}\n\nReturn only JSON: {"summary": string, "findings": [{"severity": "critical"|"major"|"minor"|"nit", "file": string, "line": number|null, "evidence": string, "impact": string, "fix": string}]}`)
      : await this.codexTurn(task, prompt, { sandbox: 'read-only', outputSchema: REVIEW_SCHEMA });
    const run = this.running.get(task.id);
    if (run?.cancelled) return;
    if (!result.ok) {
      this.running.delete(task.id);
      if (result.blocked) return void this.setState(this.store.getTask(task.id)!, 'blocked', { interruptedPhase: 'reviewing' });
      return this.fail(task.id, `review_failed: ${result.reason}`);
    }
    const parsed = parseReview(result.text);
    if (!parsed) return this.fail(task.id, 'review_unparseable');
    const current = this.store.getTask(task.id)!;
    this.event(task.id, { kind: 'review', round: current.reviewRound, summary: parsed.summary, findings: parsed.findings });
    lastReviewSummary.set(task.id, parsed.summary);
    if (current.mode.intent === 'review') {
      this.running.delete(task.id);
      return void this.setState(current, 'planned');
    }
    const blocking = parsed.findings.filter((f) => f.severity === 'critical' || f.severity === 'major');
    if (blocking.length === 0) return void this.runTests(current);
    if (current.reviewRound >= this.cfg(current).reviewRounds) {
      this.running.delete(task.id);
      this.setState(current, 'needs_decision');
      return;
    }
    const next = this.store.updateTask(task.id, { reviewRound: current.reviewRound + 1 });
    const text = [
      'A reviewer found these issues in the changes on this branch (JSON):',
      JSON.stringify(blocking, null, 2),
      'Read the affected files first, then fix the critical and major findings.',
      ...this.implementRules(next),
    ].join('\n\n');
    void this.runImplementers(next, 'fixing', text);
  }

  /** Review intent: review the working tree against HEAD; nothing is implemented. */
  private async runReviewOnly(task: TaskRecord): Promise<void> {
    const baseCommits: Record<string, string> = {};
    for (const repo of this.repos(task)) {
      const head = (await this.git(['rev-parse', 'HEAD'], repo.path)).stdout.trim();
      if (head) baseCommits[repo.id] = head;
    }
    void this.runReview(this.store.updateTask(task.id, { baseCommits }));
  }

  /** Codex reviews the changes made since a direct chat started. Read-only; the chat keeps its own state. */
  async reviewChat(task: TaskRecord): Promise<void> {
    const diffs = await this.diffs(task.id);
    if (!diffs.some((d) => d.diff.trim())) return this.event(task.id, { kind: 'error', message: 'no_changes' });
    const run = this.runFor(task.id);
    const result = await this.codexTurn(task, this.reviewPrompt(task, diffs), { sandbox: 'read-only', outputSchema: REVIEW_SCHEMA });
    this.running.delete(task.id);
    if (run.cancelled) return;
    const parsed = result.ok ? parseReview(result.text) : null;
    if (parsed) {
      const round = this.store.listEvents(task.id).filter((e) => e.data.kind === 'review').length;
      this.event(task.id, { kind: 'review', round, summary: parsed.summary, findings: parsed.findings });
    } else if (result.ok || !result.blocked) this.event(task.id, { kind: 'error', message: result.ok ? 'review_unparseable' : `review_failed: ${result.reason}` });
  }

  stopChatReview(taskId: string): void {
    this.stopRun(taskId);
  }

  /** One read-only Claude turn that returns text (critique, merge, review); does not replace the plan session. */
  private claudeText(task: TaskRecord, prompt: string): Promise<TurnResult> {
    return new Promise((resolve) => {
      const started = this.startClaude(
        task,
        { mode: 'plan', text: prompt, ephemeral: true },
        (result, plan) => resolve(result.isError ? { ok: false, reason: result.text || 'claude_error', blocked: false } : { ok: true, text: plan ?? result.text }),
        (reason) => resolve({ ok: false, reason, blocked: ['paid_usage', 'limit_reached', 'included_usage_unavailable', 'paid_billing_source'].includes(reason) }),
      );
      if (!started) resolve({ ok: false, reason: 'claude_unavailable', blocked: true });
    });
  }

  /** One Codex turn on the first repository. Limits are read before the model is called. */
  private async codexTurn(
    task: TaskRecord,
    prompt: string,
    opts: { sandbox: 'read-only'; outputSchema?: unknown; onFileChange?: (changes: CodexFileChange[]) => boolean; onItem?: (item: Record<string, unknown>) => void },
  ): Promise<TurnResult> {
    const executable = this.gate(task.id, 'codex');
    if (!executable) return { ok: false, reason: 'codex_unavailable', blocked: true };
    const repos = this.repos(task);
    const server = new CodexAppServer(executable, repos[0]!.path, this.agents.env(), { onFileChange: opts.onFileChange ?? (() => false), onCommand: () => false });
    const run = this.runFor(task.id);
    run.codex = server;
    let finalText = '';
    let stoppedFor: string | null = null;
    const cfg = this.cfg(task);
    try {
      await withTimeout(server.initialize(), 20000);
      const limits = codexLimitsFromResponse(await withTimeout(server.request('account/rateLimits/read', {}), 20000));
      this.agents.updateLimits(limits);
      if (limits.blockedReason) {
        this.event(task.id, { kind: 'stopped', agent: 'codex', reason: limits.blockedReason });
        server.stop();
        return { ok: false, reason: limits.blockedReason, blocked: true };
      }
      server.on('notification', (method: string, params: Record<string, unknown>) => {
        if (method === 'account/rateLimits/updated') {
          const next = codexLimitsFromResponse({ rateLimits: params.rateLimits, ordinaryUsageAllowed: limits.includedUsageAllowed });
          this.agents.updateLimits(next);
          if (next.blockedReason) {
            stoppedFor = next.blockedReason;
            server.stop();
          }
        }
        if (method === 'item/completed') {
          const item = params.item as Record<string, unknown> | undefined;
          if (item?.type === 'agentMessage' && typeof item.text === 'string') finalText = item.text;
          if (item) opts.onItem?.(item);
        }
        if (method === 'thread/tokenUsage/updated') {
          const total = ((params.tokenUsage as Record<string, unknown> | undefined)?.last ?? {}) as Record<string, number>;
          if (total.inputTokens !== undefined) this.event(task.id, { kind: 'usage', agent: 'codex', input: total.inputTokens ?? 0, output: total.outputTokens ?? 0, cacheRead: total.cachedInputTokens ?? 0, cacheWrite: 0 });
        }
      });
      const done = new Promise<void>((resolve, reject) => {
        server.on('notification', (method: string, params: Record<string, unknown>) => {
          if (method === 'turn/completed') {
            const turn = params.turn as { status?: string } | undefined;
            if (turn?.status === 'completed') resolve();
            else reject(new Error(`turn_${turn?.status ?? 'unknown'}`));
          }
        });
        server.on('exit', () => reject(new Error(stoppedFor ?? 'codex_exited')));
      });
      const thread = await withTimeout(
        server.request<{ thread: { id: string } }>('thread/start', {
          cwd: repos[0]!.path,
          // Read-only sandbox in every role: file changes happen only through approvals Synapse checks.
          approvalPolicy: 'untrusted',
          sandbox: opts.sandbox,
          ephemeral: true,
          ...(cfg.codexModel ? { model: cfg.codexModel } : {}),
          ...(cfg.codexEffort ? { config: { model_reasoning_effort: cfg.codexEffort } } : {}),
        }),
        30000,
      );
      await server.request('turn/start', { threadId: thread.thread.id, input: [{ type: 'text', text: prompt, text_elements: [] }], ...(opts.outputSchema ? { outputSchema: opts.outputSchema } : {}) });
      await withTimeout(done, 20 * 60 * 1000);
      server.stop();
      run.codex = undefined;
      return { ok: true, text: finalText };
    } catch (err) {
      server.stop();
      run.codex = undefined;
      if (stoppedFor) {
        this.event(task.id, { kind: 'stopped', agent: 'codex', reason: stoppedFor });
        return { ok: false, reason: stoppedFor, blocked: true };
      }
      return { ok: false, reason: err instanceof Error ? err.message : String(err), blocked: false };
    }
  }

  /** Cross review swapped: Codex implements. Each patch is approved only inside scope and if unchanged. */
  private async runCodexImplementer(task: TaskRecord, phase: 'implementing' | 'fixing', text: string): Promise<void> {
    task = this.setState(task, phase, { interruptedPhase: null });
    const run = this.runFor(task.id);
    const roots = this.repos(task).map((r) => r.path);
    const policy = buildPolicy({ readRoots: roots, writeRoots: roots });
    const guard = new WriteGuard(
      roots,
      (path, owned) => {
        this.event(task.id, { kind: 'external_edit', path, owned });
        if (owned && !run.paused) {
          run.paused = true;
          run.codex?.stop();
        }
      },
      (path) => roots.some((r) => path.startsWith(`${r}/`)),
    );
    run.guard = guard;
    guard.watch();
    const resolveIn = (p: string) => {
      const abs = p.startsWith('/') ? p : `${roots[0]}/${p}`;
      try {
        return realpathSync(abs);
      } catch {
        return abs;
      }
    };
    const result = await this.codexTurn(task, text, {
      sandbox: 'read-only',
      onFileChange: (changes) => {
        const ok = changes.every((c) => policy('Write', { file_path: resolveIn(c.path) }).decision === 'allow' && guard.beforeWrite(resolveIn(c.path)));
        this.event(task.id, { kind: 'tool', agent: 'codex', name: 'apply_patch', summary: `apply_patch ${changes.map((c) => c.path).join(', ')}`, decision: ok ? 'allow' : 'deny' });
        return ok;
      },
      onItem: (item) => {
        if (item.type === 'fileChange') for (const c of (item.changes as { path: string }[] | undefined) ?? []) guard.afterWrite(resolveIn(c.path));
        if (item.type === 'agentMessage' && typeof item.text === 'string' && item.text.trim()) this.event(task.id, { kind: 'agent_text', agent: 'codex', text: item.text });
      },
    });
    guard.stop();
    if (run.cancelled) return;
    if (run.paused) {
      this.running.delete(task.id);
      return void this.setState(this.store.getTask(task.id)!, 'blocked', { interruptedPhase: phase });
    }
    if (!result.ok) {
      this.running.delete(task.id);
      if (result.blocked) return void this.setState(this.store.getTask(task.id)!, 'blocked', { interruptedPhase: phase });
      return this.fail(task.id, `implementation_failed: ${result.reason}`);
    }
    void this.runReview(this.store.getTask(task.id)!);
  }

  /** Arena: Codex writes its own plan. Debate: each critiques the other. Consensus: Claude merges them. */
  private async competePlans(task: TaskRecord, claudePlan: string): Promise<void> {
    const strategy = task.mode.strategy;
    const alt: Task['altPlans'] = [{ agent: 'claude', text: claudePlan }];
    this.event(task.id, { kind: 'alt_plan', agent: 'claude', text: claudePlan });
    const codex = await this.codexTurn(task, this.planPrompt(task, 'codex'), { sandbox: 'read-only' });
    if (this.running.get(task.id)?.cancelled) return;
    if (codex.ok && codex.text.trim()) {
      alt.push({ agent: 'codex', text: codex.text });
      this.event(task.id, { kind: 'alt_plan', agent: 'codex', text: codex.text });
      if (strategy === 'debate' || strategy === 'consensus') {
        const lang = this.replyLanguage(task.responseLanguage);
        const critiqueOfCodex = await this.claudeText(task, `Critique this plan from another agent for the same task. Be specific and short. Reply in ${lang}.\n\nTask: ${task.prompt}\n\nPlan:\n${codex.text}`);
        if (critiqueOfCodex.ok) this.event(task.id, { kind: 'critique', agent: 'claude', text: critiqueOfCodex.text });
        const critiqueOfClaude = await this.codexTurn(task, `Critique this plan from another agent for the same task. Be specific and short. Reply in ${lang}.\n\nTask: ${task.prompt}\n\nPlan:\n${claudePlan}`, { sandbox: 'read-only' });
        if (critiqueOfClaude.ok) this.event(task.id, { kind: 'critique', agent: 'codex', text: critiqueOfClaude.text });
        if (strategy === 'consensus') {
          const merged = await this.claudeText(
            task,
            [
              'Merge these two plans into one best plan, using the critiques. Keep the synapse-workstreams block at the end.',
              `Task: ${task.prompt}`,
              `Plan A (Claude):\n${claudePlan}`,
              `Plan B (Codex):\n${codex.text}`,
              critiqueOfCodex.ok ? `Critique of B:\n${critiqueOfCodex.text}` : '',
              critiqueOfClaude.ok ? `Critique of A:\n${critiqueOfClaude.text}` : '',
              `Reply in ${lang}. Return the merged plan as your final message; do not call ExitPlanMode.`,
            ].join('\n\n'),
          );
          if (merged.ok && merged.text.trim()) {
            alt.push({ agent: 'merged', text: merged.text });
            this.event(task.id, { kind: 'alt_plan', agent: 'merged', text: merged.text });
          }
        }
      }
    }
    this.running.delete(task.id);
    const chosen = alt.find((p) => p.agent === 'merged') ?? alt[0]!;
    const current = this.store.getTask(task.id)!;
    const streams = parseWorkstreams(chosen.text, this.repos(current), this.developers(current)) ?? [];
    this.event(task.id, { kind: 'plan', text: chosen.text });
    this.setState(current, 'awaiting_approval', { plan: chosen.text, workstreams: streams, altPlans: alt });
  }

  private reviewPrompt(task: TaskRecord, diffs: RepoDiff[]): string {
    const lang = this.replyLanguage(task.responseLanguage);
    return [
      'You are reviewing changes another coding agent made. Do not modify files and do not run commands that write.',
      `Task: ${task.prompt}`,
      `Approved plan:\n${task.plan ?? '(none)'}`,
      ...diffs.map((d) => `Diff for repository ${d.name} against its base${d.truncated ? ' (truncated)' : ''}:\n\`\`\`diff\n${d.diff}\n\`\`\``),
      'Report only real defects with evidence. Severity: critical (breaks the build, data loss or security), major (wrong behaviour), minor, nit.',
      `Use file paths relative to the repository root. Write summary, evidence, impact and fix in ${lang}. Return an empty findings list if nothing is wrong.`,
    ].join('\n\n');
  }

  private async runTests(task: TaskRecord): Promise<void> {
    task = this.setState(task, 'testing', { interruptedPhase: null });
    const run = this.runFor(task.id);
    let allPassed: boolean | null = null;
    for (const repo of this.repos(task)) {
      if (!repo.testCommand) {
        this.event(task.id, { kind: 'tests', repo: repo.name, command: '', exitCode: null, output: '' });
        continue;
      }
      const { exitCode, output } = await this.runCommand(task.id, run, repo, repo.testCommand);
      if (run.cancelled) return;
      allPassed = (allPassed ?? true) && exitCode === 0;
      this.event(task.id, { kind: 'tests', repo: repo.name, command: repo.testCommand, exitCode, output: output.slice(-20000) });
    }
    this.running.delete(task.id);
    const finished = this.setState(this.store.getTask(task.id)!, 'ready');
    if (this.context) {
      const repos = this.repos(task);
      const files = (await this.diffs(task.id)).flatMap((d) => {
        const repo = repos.find((r) => r.path === d.repo);
        return repo ? d.files.map((path) => ({ repoId: repo.id, path })) : [];
      });
      this.context.taskFinished(finished, { files, reviewSummary: lastReviewSummary.get(task.id) ?? '', testsPassed: allPassed });
    }
  }

  private runCommand(taskId: string, run: Running, repo: Repository, command: string): Promise<{ exitCode: number | null; output: string }> {
    return new Promise((resolve) => {
      const terminalId = randomUUID();
      this.emit('terminal', { taskId, terminalId, repo: repo.name, command, chunk: `$ ${command}\n` });
      const child = spawn(...shellCommand(command), { cwd: repo.path, env: { ...this.agents.env(), CI: '1' } });
      run.tests = child;
      let output = '';
      const onData = (d: Buffer) => {
        const chunk = d.toString();
        output = (output + chunk).slice(-200_000);
        this.emit('terminal', { taskId, terminalId, repo: repo.name, command, chunk });
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      const timer = setTimeout(() => child.kill('SIGTERM'), 10 * 60 * 1000);
      child.on('close', (code) => {
        clearTimeout(timer);
        run.tests = undefined;
        resolve({ exitCode: code, output });
      });
    });
  }
}

export const roleInstructions = (id: string): string => ROLES.find((r) => r.id === id)?.instructions ?? '';

const lastReviewSummary = new Map<string, string>();

export const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'findings'],
  properties: {
    summary: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['severity', 'file', 'line', 'evidence', 'impact', 'fix'],
        properties: {
          severity: { type: 'string', enum: ['critical', 'major', 'minor', 'nit'] },
          file: { type: 'string' },
          line: { type: ['integer', 'null'] },
          evidence: { type: 'string' },
          impact: { type: 'string' },
          fix: { type: 'string' },
        },
      },
    },
  },
} as const;

export function parseReview(text: string): { summary: string; findings: ReviewFinding[] } | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const raw = JSON.parse(text.slice(start, end + 1)) as { summary?: unknown; findings?: unknown };
    if (!Array.isArray(raw.findings)) return null;
    const severities = ['critical', 'major', 'minor', 'nit'];
    const findings: ReviewFinding[] = raw.findings
      .filter((f): f is Record<string, unknown> => typeof f === 'object' && f !== null)
      .map((f) => ({
        severity: (severities.includes(String(f.severity)) ? f.severity : 'minor') as ReviewFinding['severity'],
        file: String(f.file ?? ''),
        line: typeof f.line === 'number' ? f.line : null,
        evidence: String(f.evidence ?? ''),
        impact: String(f.impact ?? ''),
        fix: String(f.fix ?? ''),
      }));
    return { summary: String(raw.summary ?? ''), findings };
  } catch {
    return null;
  }
}
