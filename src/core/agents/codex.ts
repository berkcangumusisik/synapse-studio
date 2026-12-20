// Codex CLI over `codex app-server` (JSON-RPC 2.0 on stdio). Never started with --listen: no network port.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';
import type { BillingCheck, LimitWindow, ProviderLimits } from '@shared/agents';
import { LIMIT_STOP_PERCENT } from '@shared/agents';

type Json = Record<string, unknown>;

export interface CodexFileChange {
  path: string;
  kind: string;
}

export interface CodexServerRequestHandlers {
  /** Return true to accept. The reviewer role always declines. */
  onFileChange?: (changes: CodexFileChange[]) => boolean;
  onCommand?: (command: string) => boolean;
}

/** A single app-server process. Emits 'notification' (method, params) and 'exit'. */
export class CodexAppServer extends EventEmitter {
  private child: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private items = new Map<string, Json>();
  private stderr = '';

  constructor(executable: string, cwd: string, env: NodeJS.ProcessEnv, private handlers: CodexServerRequestHandlers = {}) {
    super();
    this.child = spawn(executable, ['app-server'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stderr.on('data', (d) => (this.stderr = (this.stderr + String(d)).slice(-4000)));
    this.child.on('exit', (code) => {
      for (const p of this.pending.values()) p.reject(new Error(`codex app-server exited (${code}): ${this.stderr.slice(-300)}`));
      this.pending.clear();
      this.emit('exit', code);
    });
    this.child.on('error', (err) => {
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    });
    createInterface({ input: this.child.stdout }).on('line', (line) => this.onLine(line));
  }

  private send(message: Json) {
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  private onLine(line: string) {
    let msg: Json;
    try {
      msg = JSON.parse(line) as Json;
    } catch {
      return;
    }
    const id = msg.id as number | undefined;
    const method = msg.method as string | undefined;
    if (id !== undefined && !method) {
      const p = this.pending.get(id);
      this.pending.delete(id);
      if (msg.error) p?.reject(new Error(String((msg.error as Json).message ?? 'codex error')));
      else p?.resolve(msg.result);
      return;
    }
    if (id !== undefined && method) {
      this.answerServerRequest(id, method, (msg.params ?? {}) as Json);
      return;
    }
    if (method) {
      const params = (msg.params ?? {}) as Json;
      const item = params.item as Json | undefined;
      if (item?.id && (method === 'item/started' || method === 'item/completed')) this.items.set(String(item.id), item);
      this.emit('notification', method, params);
    }
  }

  private answerServerRequest(id: number, method: string, params: Json) {
    if (method === 'item/fileChange/requestApproval') {
      // Paths are not in the request; they are on the matching item.
      const item = this.items.get(String(params.itemId));
      const changes = ((item?.changes as Json[] | undefined) ?? []).map((c) => ({ path: String(c.path), kind: String((c.kind as Json)?.type ?? '') }));
      const ok = changes.length > 0 && (this.handlers.onFileChange?.(changes) ?? false);
      this.send({ id, result: { decision: ok ? 'accept' : 'decline' } });
    } else if (method === 'item/commandExecution/requestApproval') {
      const ok = this.handlers.onCommand?.(String(params.command ?? '')) ?? false;
      this.send({ id, result: { decision: ok ? 'accept' : 'decline' } });
    } else if (method === 'item/permissions/requestApproval') {
      this.send({ id, result: { decision: 'decline' } });
    } else {
      this.send({ id, error: { code: -32601, message: 'Not supported by Synapse' } });
    }
  }

  request<T = Json>(method: string, params: unknown): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.send({ id, method, params });
    });
  }

  async initialize(): Promise<void> {
    await this.request('initialize', { clientInfo: { name: 'synapse-studio', title: 'Synapse Studio', version: '0.1.0' }, capabilities: { experimentalApi: false } });
    this.send({ method: 'initialized' });
  }

  stop() {
    this.child.kill('SIGTERM');
  }
}

export function codexBillingFromAccount(result: Json): BillingCheck {
  const account = result.account as Json | null;
  if (!account) return { ok: false, source: null, reason: 'not_signed_in' };
  const type = String(account.type);
  if (type === 'chatgpt') return { ok: true, source: `chatgpt / ${String(account.planType ?? 'unknown')}` };
  if (type === 'apiKey') return { ok: false, source: 'api key', reason: 'api_key' };
  return { ok: false, source: type, reason: 'cloud_provider' };
}

const toIso = (value: unknown): string | null => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return new Date(value > 1e12 ? value : value * 1000).toISOString();
};

export function codexLimitsFromResponse(result: Json, observedAt = new Date()): ProviderLimits {
  const snapshot = (result.rateLimits ?? null) as Json | null;
  const windows: LimitWindow[] = [];
  for (const id of ['primary', 'secondary'] as const) {
    const w = snapshot?.[id] as Json | null | undefined;
    if (w) windows.push({ id, usedPercent: typeof w.usedPercent === 'number' ? w.usedPercent : null, resetsAt: toIso(w.resetsAt), windowMinutes: (w.windowDurationMins as number | null) ?? null });
  }
  const included = typeof result.ordinaryUsageAllowed === 'boolean' ? result.ordinaryUsageAllowed : null;
  const spendReached = snapshot?.spendControlReached === true;
  const maxUsed = Math.max(-1, ...windows.map((w) => w.usedPercent ?? -1));
  const blockedReason: ProviderLimits['blockedReason'] =
    included === false ? 'included_usage_unavailable' : spendReached ? 'paid_usage' : maxUsed >= LIMIT_STOP_PERCENT ? 'limit_reached' : null;
  return {
    provider: 'codex',
    source: snapshot ? 'reported' : 'unavailable',
    observedAt: observedAt.toISOString(),
    windows,
    includedUsageAllowed: included,
    usingPaidUsage: spendReached,
    blockedReason,
  };
}

/** Reads sign-in and limits without starting a thread or calling a model. */
export async function codexStatus(executable: string, cwd: string, env: NodeJS.ProcessEnv): Promise<{ billing: BillingCheck; limits: ProviderLimits }> {
  const server = new CodexAppServer(executable, cwd, env);
  try {
    await withTimeout(server.initialize(), 15000);
    const account = await withTimeout(server.request<Json>('account/read', {}), 15000);
    const billing = codexBillingFromAccount(account);
    const limits = billing.ok
      ? codexLimitsFromResponse(await withTimeout(server.request<Json>('account/rateLimits/read', {}), 15000))
      : { provider: 'codex' as const, source: 'unavailable' as const, observedAt: null, windows: [], includedUsageAllowed: null, usingPaidUsage: false, blockedReason: null };
    return { billing, limits };
  } finally {
    server.stop();
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}
