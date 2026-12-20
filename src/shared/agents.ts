// Agent, billing and limit types shared by core and renderer.

export type AgentId = 'claude' | 'codex';

export interface ExecutableInfo {
  path: string;
  realPath: string;
  version: string | null;
}

/**
 * Billing source as reported by the CLI itself. Synapse only ever runs an agent when this is an
 * included subscription; API keys, cloud providers and paid credits are refused.
 */
export interface BillingCheck {
  ok: boolean;
  /** e.g. "claude.ai / max" or "chatgpt / plus". Never contains e-mail or account ids. */
  source: string | null;
  /** Machine-readable reason when ok is false. */
  reason?: 'not_installed' | 'not_signed_in' | 'api_key' | 'cloud_provider' | 'paid_only' | 'unknown';
}

export interface AgentStatus {
  id: AgentId;
  executables: ExecutableInfo[];
  /** The executable Synapse will run (first on the login PATH unless the user picks another). */
  selected: ExecutableInfo | null;
  billing: BillingCheck;
  checkedAt: string;
}

export interface LimitWindow {
  /** five_hour, seven_day, primary, secondary… */
  id: string;
  /** 0–100, or null when the provider did not report it. */
  usedPercent: number | null;
  resetsAt: string | null;
  windowMinutes?: number | null;
}

export interface ProviderLimits {
  provider: AgentId;
  /** "reported" values come from the provider; nothing here is estimated. */
  source: 'reported' | 'unavailable';
  observedAt: string | null;
  windows: LimitWindow[];
  /** Included (non-paid) usage still allowed, when the provider says so. */
  includedUsageAllowed: boolean | null;
  /** True when the provider reports paid overage or credits are being used. */
  usingPaidUsage: boolean;
  /** Synapse refuses new agent work when this is set. */
  blockedReason: 'limit_reached' | 'paid_usage' | 'included_usage_unavailable' | null;
}

/** Synapse stops before a window is exhausted so it never falls into paid overage or credits. */
export const LIMIT_STOP_PERCENT = 95;
