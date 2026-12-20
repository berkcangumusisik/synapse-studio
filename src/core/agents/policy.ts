// The one tool policy every Claude session runs under. Reads stay inside the allowed folders too, so an
// agent cannot read (and send to the provider) files elsewhere on the computer, such as ~/.ssh.
import { realpathSync } from 'node:fs';
import type { Workstream } from '@shared/tasks';
import type { ToolPolicy } from './claude';
import { isInside } from '../git';
import { owns, singleOwnerViolation, type WriteGuard } from '../ownership';

const PATHLESS_TOOLS = new Set(['TodoWrite', 'Task', 'ExitPlanMode']);
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']);
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SECRET_FILE = /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|pfx)|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|\.npmrc|\.netrc|\.git-credentials)$/i;

export interface PolicyOptions {
  /** Folders the agent may read. */
  readRoots: string[];
  /** Folders the agent may write; empty means read-only. */
  writeRoots: string[];
  stream?: Workstream | null;
  streams?: Workstream[];
  guard?: WriteGuard | null;
  /** Shown to the agent when a write is refused because the session is read-only. */
  readOnlyReason?: string;
}

function pathsOf(tool: string, input: Record<string, unknown>): string[] {
  const candidates = [input.file_path, input.notebook_path, input.path];
  if (tool === 'Glob' && typeof input.pattern === 'string' && input.pattern.startsWith('/')) candidates.push(input.pattern.split('*')[0]);
  return candidates.filter((p): p is string => typeof p === 'string' && p.length > 0);
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

export function buildPolicy(options: PolicyOptions): ToolPolicy {
  const readRoots = options.readRoots.map(real);
  const writeRoots = options.writeRoots.map(real);
  const inAny = (roots: string[], p: string) => roots.some((root) => p === root || real(p) === root || isInside(root, p));
  return (tool, input) => {
    if (PATHLESS_TOOLS.has(tool)) return { decision: 'allow' };
    if (READ_TOOLS.has(tool)) {
      for (const p of pathsOf(tool, input)) {
        if (!p.startsWith('/') && !p.includes('..')) continue; // relative to the session folder
        if (SECRET_FILE.test(p)) return { decision: 'deny', reason: 'Secret files are never read by agents.' };
        if (!inAny(readRoots, p)) return { decision: 'deny', reason: 'Reading outside the selected folders is not permitted.' };
      }
      if (typeof input.file_path === 'string' && SECRET_FILE.test(input.file_path)) return { decision: 'deny', reason: 'Secret files are never read by agents.' };
      return { decision: 'allow' };
    }
    if (WRITE_TOOLS.has(tool)) {
      if (writeRoots.length === 0) return { decision: 'deny', reason: options.readOnlyReason ?? 'This session is read-only.' };
      const target = String(input.file_path ?? input.notebook_path ?? '');
      if (SECRET_FILE.test(target)) return { decision: 'deny', reason: 'Environment and key files are never edited by agents.' };
      if (!inAny(writeRoots, target)) return { decision: 'deny', reason: 'Outside the approved folders.' };
      const { stream, streams = [] } = options;
      if (stream) {
        const owner = streams.find((s) => owns(s, target));
        if (owner && owner !== stream) return { decision: 'deny', reason: `Owned by workstream "${owner.name}". Leave it to that implementer.` };
        if (!owns(stream, target) || singleOwnerViolation(streams, stream, target))
          return { decision: 'deny', reason: `Not part of your workstream "${stream.name}". Mention it in your summary instead.` };
      }
      if (options.guard && !options.guard.beforeWrite(target)) return { decision: 'deny', reason: 'This file was changed outside Synapse during the task. It is protected; do not edit it.' };
      return { decision: 'allow' };
    }
    if (tool === 'Bash') return { decision: 'deny', reason: 'Shell commands are blocked; Synapse Studio runs commands itself.' };
    return { decision: 'deny', reason: `${tool} is not permitted in Synapse Studio sessions.` };
  };
}
