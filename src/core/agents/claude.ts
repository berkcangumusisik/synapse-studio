// Claude Code over `claude -p` with stream-json in and out. Permission prompts and PreToolUse hooks are
// answered by Synapse over the CLI's own stdio control protocol (verified in spike S7): no extra process,
// no MCP server, no port. The CLI binary is run unmodified with the user's own sign-in.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';
import type { BillingCheck, LimitWindow, ProviderLimits } from '@shared/agents';
import { LIMIT_STOP_PERCENT } from '@shared/agents';
import { runCommand } from './env';

type Json = Record<string, unknown>;

export type ToolDecision = { decision: 'allow' | 'deny'; reason?: string };
export type ToolPolicy = (tool: string, input: Json) => ToolDecision;
/** Asks the user about a tool call the policy already allows. Resolves when they decide or the turn stops. */
export type AskUser = (tool: string, input: Json) => Promise<ToolDecision>;

/**
 * Setting sources loaded by agent sessions. Empty: neither the user's nor the repository's
 * .claude/settings.json is loaded, so a repository cannot run its own hooks (shell) or pre-approve tools.
 * Verified against the real CLI in the M3 smoke run.
 */
export const AGENT_SETTING_SOURCES = '';

export interface ClaudeSessionOptions {
  executable: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  mode: 'plan' | 'implement';
  policy: ToolPolicy;
  resumeSessionId?: string;
  model?: string;
  effort?: string;
  addDirs?: string[];
  /** Resume the given session into a new session id, so parallel implementers do not share one. */
  forkSession?: boolean;
  /** Called after a write tool finished (PostToolUse). */
  onWritten?: (tool: string, input: Json) => void;
  /**
   * Direct chat only. When it returns a prompt for a call the policy allows, the PreToolUse hook answers
   * "ask" and the CLI's own permission request waits for the user; hooks themselves time out, that does not.
   */
  askUser?: (tool: string, input: Json) => AskUser | null;
  /** Extra system instructions, so they never become part of the conversation. */
  systemPrompt?: string;
  /** Emit 'delta' events with text as it is written. */
  streamText?: boolean;
}

export interface ClaudeResult {
  isError: boolean;
  text: string;
  sessionId: string | null;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number } | null;
  denials: string[];
}

/**
 * Events: 'init' {model, apiKeySource, sessionId}, 'text' (string), 'delta' (string), 'tool' ({name, summary, decision}, input),
 * 'plan' (string, from ExitPlanMode), 'rate_limit' (ProviderLimits), 'result' (ClaudeResult),
 * 'stopped' {reason}, 'exit' (code).
 */
export class ClaudeSession extends EventEmitter {
  private child: ChildProcessWithoutNullStreams;
  private stderr = '';
  sessionId: string | null = null;
  private stopReason: string | null = null;

  constructor(private options: ClaudeSessionOptions) {
    super();
    const args = [
      '-p',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--verbose',
      '--permission-prompts', 'host',
      '--permission-prompt-tool', 'stdio',
      // No settings files at all: repository hooks could otherwise run shell commands.
      '--setting-sources', AGENT_SETTING_SOURCES,
      '--strict-mcp-config',
      '--permission-mode', options.mode === 'plan' ? 'plan' : 'default',
    ];
    // Taken away up front, not only refused by the policy: while the CLI has a shell it offers no Glob or Grep,
    // and Claude could not search for files at all.
    args.push('--disallowedTools', 'Bash', ...(options.mode === 'plan' ? ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'] : []));
    if (options.resumeSessionId) args.push('--resume', options.resumeSessionId);
    if (options.resumeSessionId && options.forkSession) args.push('--fork-session');
    if (options.model) args.push('--model', options.model);
    if (options.effort) args.push('--effort', options.effort);
    if (options.systemPrompt) args.push('--append-system-prompt', options.systemPrompt);
    if (options.streamText) args.push('--include-partial-messages');
    for (const dir of options.addDirs ?? []) args.push('--add-dir', dir);

    this.child = spawn(options.executable, args, { cwd: options.cwd, env: options.env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stderr.on('data', (d) => (this.stderr = (this.stderr + String(d)).slice(-4000)));
    this.child.on('error', (err) => this.emit('stopped', { reason: `spawn_failed: ${err.message}` }));
    this.child.on('exit', (code) => this.emit('exit', code, this.stopReason, this.stderr.slice(-500)));
    createInterface({ input: this.child.stdout }).on('line', (line) => this.onLine(line));

    // Register the PreToolUse hook. It runs before permission rules, so a repository's own
    // settings cannot pre-approve writes outside the task's scope.
    this.write({
      type: 'control_request',
      request_id: 'synapse-init',
      request: {
        subtype: 'initialize',
        hooks: {
          PreToolUse: [{ matcher: '.*', hookCallbackIds: ['synapse-scope'] }],
          PostToolUse: [{ matcher: 'Write|Edit|MultiEdit|NotebookEdit', hookCallbackIds: ['synapse-written'] }],
        },
      },
    });
  }

  private write(message: Json) {
    if (!this.child.stdin.destroyed) this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  /** Sends one user turn. The reply-language instruction travels in the message, never in history. */
  send(text: string, image?: { mediaType: string; data: string }) {
    const picture = image ? [{ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } }] : [];
    this.write({ type: 'user', message: { role: 'user', content: [...picture, { type: 'text', text }] } });
  }

  end() {
    this.child.stdin.end();
  }

  stop(reason: string) {
    this.stopReason = reason;
    this.emit('stopped', { reason });
    this.child.kill('SIGTERM');
  }

  private onLine(line: string) {
    let m: Json;
    try {
      m = JSON.parse(line) as Json;
    } catch {
      return;
    }
    switch (m.type) {
      case 'control_request':
        this.onControlRequest(String(m.request_id), m.request as Json);
        return;
      case 'system':
        if (m.subtype === 'init') {
          this.sessionId = (m.session_id as string) ?? null;
          this.emit('init', { model: m.model, apiKeySource: m.apiKeySource, sessionId: this.sessionId });
          // Hard billing guard: anything but the user's subscription stops the session at once.
          if (m.apiKeySource !== 'none') this.stop('paid_billing_source');
        }
        return;
      case 'rate_limit_event': {
        const limits = claudeLimitsFromInfo((m.rate_limit_info ?? {}) as Json);
        this.emit('rate_limit', limits);
        if (limits.usingPaidUsage) this.stop('paid_usage');
        else if (limits.blockedReason) this.stop(limits.blockedReason);
        return;
      }
      case 'stream_event': {
        const event = (m.event ?? {}) as Json;
        const delta = (event.delta ?? {}) as Json;
        // Subagents stream too; only the main conversation is shown live.
        if (!m.parent_tool_use_id && event.type === 'content_block_delta' && delta.type === 'text_delta') this.emit('delta', String(delta.text ?? ''));
        return;
      }
      case 'assistant': {
        const content = ((m.message as Json | undefined)?.content as Json[] | undefined) ?? [];
        for (const block of content) {
          if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) this.emit('text', block.text);
        }
        return;
      }
      case 'result': {
        const usage = m.usage as Json | undefined;
        const result: ClaudeResult = {
          isError: m.is_error === true,
          text: typeof m.result === 'string' ? m.result : '',
          sessionId: (m.session_id as string) ?? this.sessionId,
          usage: usage
            ? { input: Number(usage.input_tokens ?? 0), output: Number(usage.output_tokens ?? 0), cacheRead: Number(usage.cache_read_input_tokens ?? 0), cacheWrite: Number(usage.cache_creation_input_tokens ?? 0) }
            : null,
          denials: ((m.permission_denials as Json[] | undefined) ?? []).map((d) => String(d.tool_name)),
        };
        this.emit('result', result);
        return;
      }
      default:
    }
  }

  private onControlRequest(requestId: string, request: Json) {
    const respond = (response: Json) => this.write({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } });
    if (request.subtype === 'hook_callback' && request.callback_id === 'synapse-written') {
      const input = (request.input ?? {}) as Json;
      this.options.onWritten?.(String(input.tool_name ?? ''), (input.tool_input ?? {}) as Json);
      respond({});
      return;
    }
    if (request.subtype === 'hook_callback') {
      const input = (request.input ?? {}) as Json;
      const tool = String(input.tool_name ?? '');
      const toolInput = (input.tool_input ?? {}) as Json;
      const { decision, reason } = this.options.policy(tool, toolInput);
      if (decision === 'allow' && this.options.askUser?.(tool, toolInput)) {
        respond({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'The user decides in Synapse Studio.' } });
        return;
      }
      this.emit('tool', { name: tool, summary: summarizeTool(tool, toolInput), decision }, toolInput);
      respond({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } });
    } else if (request.subtype === 'can_use_tool') {
      const tool = String(request.tool_name ?? '');
      const toolInput = (request.input ?? {}) as Json;
      if (tool === 'ExitPlanMode' && typeof toolInput.plan === 'string') {
        // The plan is captured here; leaving plan mode is always refused. Approval happens in Synapse.
        this.emit('plan', toolInput.plan);
        respond({ behavior: 'deny', message: 'Plan received. Stop here and wait: the user reviews and approves the plan in Synapse Studio.' });
        return;
      }
      const answer = ({ decision, reason }: ToolDecision) =>
        respond(decision === 'allow' ? { behavior: 'allow', updatedInput: toolInput } : { behavior: 'deny', message: reason ?? 'Not permitted by Synapse Studio.' });
      const verdict = this.options.policy(tool, toolInput);
      const ask = verdict.decision === 'allow' ? this.options.askUser?.(tool, toolInput) : null;
      if (ask) void ask(tool, toolInput).then(answer);
      else answer(verdict);
    } else if (request.subtype !== undefined) {
      this.write({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: 'Not supported by Synapse Studio' } });
    }
  }
}

export function summarizeTool(tool: string, input: Json): string {
  const pathLike = input.file_path ?? input.notebook_path ?? input.path ?? input.pattern ?? input.url ?? input.command;
  return typeof pathLike === 'string' ? `${tool} ${pathLike}` : tool;
}

/** Billing as reported by `claude auth status`. Only a claude.ai subscription is accepted. */
export async function claudeBilling(executable: string, env: NodeJS.ProcessEnv): Promise<BillingCheck> {
  const { stdout, code } = await runCommand(executable, ['auth', 'status'], env, 10000);
  let status: Json;
  try {
    status = JSON.parse(stdout) as Json;
  } catch {
    return { ok: false, source: null, reason: code === 0 ? 'unknown' : 'not_signed_in' };
  }
  return claudeBillingFromStatus(status);
}

export function claudeBillingFromStatus(status: Json): BillingCheck {
  if (status.loggedIn !== true) return { ok: false, source: null, reason: 'not_signed_in' };
  const method = String(status.authMethod ?? '');
  const plan = typeof status.subscriptionType === 'string' ? status.subscriptionType : null;
  if (method === 'claude.ai' && plan) return { ok: true, source: `claude.ai / ${plan}` };
  if (/api|key|console/i.test(method)) return { ok: false, source: method, reason: 'api_key' };
  if (String(status.apiProvider ?? 'firstParty') !== 'firstParty') return { ok: false, source: String(status.apiProvider), reason: 'cloud_provider' };
  return { ok: false, source: method || null, reason: 'unknown' };
}

const toIso = (value: unknown): string | null =>
  typeof value === 'number' && Number.isFinite(value) ? new Date(value > 1e12 ? value : value * 1000).toISOString() : null;
const toPercent = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round((value <= 1 ? value * 100 : value) * 10) / 10 : null;

export function claudeLimitsFromInfo(info: Json, observedAt = new Date()): ProviderLimits {
  const windows: LimitWindow[] = [];
  const unified = (info.unifiedWindows ?? {}) as Record<string, Json | undefined>;
  for (const [id, w] of Object.entries(unified)) {
    if (w) windows.push({ id, usedPercent: toPercent(w.utilization), resetsAt: toIso(w.resetsAt) });
  }
  if (windows.length === 0 && typeof info.rateLimitType === 'string') {
    windows.push({ id: info.rateLimitType, usedPercent: toPercent(info.utilization), resetsAt: toIso(info.resetsAt) });
  }
  const usingPaid = info.isUsingOverage === true || info.rateLimitType === 'overage';
  const maxUsed = Math.max(-1, ...windows.map((w) => w.usedPercent ?? -1));
  return {
    provider: 'claude',
    source: 'reported',
    observedAt: observedAt.toISOString(),
    windows,
    includedUsageAllowed: info.status === 'rejected' ? false : info.status ? true : null,
    usingPaidUsage: usingPaid,
    blockedReason: usingPaid ? 'paid_usage' : info.status === 'rejected' ? 'included_usage_unavailable' : maxUsed >= LIMIT_STOP_PERCENT ? 'limit_reached' : null,
  };
}
