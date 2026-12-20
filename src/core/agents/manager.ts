// Detects agent CLIs, checks that they bill to an included subscription, and keeps provider limits.
import { homedir } from 'node:os';
import type { AgentId, AgentStatus, BillingCheck, ProviderLimits } from '@shared/agents';
import { LIMIT_STOP_PERCENT } from '@shared/agents';
import type { Store } from '../db';
import { agentEnv, findExecutables, resolveLoginPath } from './env';
import { claudeBilling } from './claude';
import { codexStatus } from './codex';

export type RunCheck = { ok: true; executable: string } | { ok: false; reason: string };

export class AgentManager {
  private path = '';
  private statuses = new Map<AgentId, AgentStatus>();
  private overrides: Partial<Record<AgentId, string>> = {};

  constructor(
    private store: Store,
    private emit: (topic: 'agents' | 'limits', payload: unknown) => void,
    private resolvePath: () => Promise<string> = resolveLoginPath,
  ) {}

  env(): NodeJS.ProcessEnv {
    return agentEnv(this.path);
  }

  list(): AgentStatus[] {
    return [...this.statuses.values()];
  }

  limits(): Partial<Record<AgentId, ProviderLimits>> {
    return this.store.getLimits();
  }

  select(agent: AgentId, path: string): void {
    this.overrides[agent] = path;
  }

  async refresh(): Promise<AgentStatus[]> {
    this.path = await this.resolvePath();
    const env = this.env();
    for (const id of ['claude', 'codex'] as const) {
      const executables = await findExecutables(id, this.path);
      const selected = executables.find((e) => e.path === this.overrides[id]) ?? executables[0] ?? null;
      let billing: BillingCheck = { ok: false, source: null, reason: 'not_installed' };
      if (selected) {
        try {
          if (id === 'claude') billing = await claudeBilling(selected.path, env);
          else {
            const status = await codexStatus(selected.path, homedir(), env);
            billing = status.billing;
            if (status.limits.source === 'reported') this.updateLimits(status.limits);
          }
        } catch {
          billing = { ok: false, source: null, reason: 'unknown' };
        }
      }
      this.statuses.set(id, { id, executables, selected, billing, checkedAt: new Date().toISOString() });
    }
    this.emit('agents', this.list());
    return this.list();
  }

  updateLimits(limits: ProviderLimits): void {
    this.store.setLimits(limits);
    this.emit('limits', this.limits());
  }

  /** The single gate before any model call: subscription billing and limits below the stop line. */
  canRun(agent: AgentId): RunCheck {
    const status = this.statuses.get(agent);
    if (!status?.selected) return { ok: false, reason: 'not_installed' };
    if (!status.billing.ok) return { ok: false, reason: status.billing.reason ?? 'billing' };
    const limits = this.store.getLimits()[agent];
    if (limits?.blockedReason && !limitsExpired(limits)) return { ok: false, reason: limits.blockedReason };
    return { ok: true, executable: status.selected.path };
  }
}

/** A block based on a window that has since reset no longer applies. */
export function limitsExpired(limits: ProviderLimits, now = Date.now()): boolean {
  if (limits.blockedReason !== 'limit_reached') return false;
  const blocking = limits.windows.filter((w) => (w.usedPercent ?? 0) >= LIMIT_STOP_PERCENT);
  return blocking.length > 0 && blocking.every((w) => w.resetsAt !== null && Date.parse(w.resetsAt) <= now);
}
