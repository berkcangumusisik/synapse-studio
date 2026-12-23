// File ownership for parallel implementers inside one task, and detection of edits made outside Synapse.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, watch, type FSWatcher } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import type { Repository, Workstream } from '@shared/tasks';
import { DEVELOPER_ROLES, guessRole, isDeveloperRole, MAX_DEVELOPERS, type DeveloperRole } from '@shared/modes';

/** Files that must never be split between implementers. */
const SINGLE_OWNER = /(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|Cargo\.toml|go\.mod|go\.sum|Podfile\.lock|Gemfile\.lock|poetry\.lock|uv\.lock)$/;

/**
 * Reads the planner's `synapse-workstreams` block. Returns null (one implementer) unless the plan
 * splits cleanly into 2 to `max` workstreams with no overlapping path. Paths may be files or folders ending in "/".
 */
export function parseWorkstreams(plan: string, repos: Repository[], max = MAX_DEVELOPERS): Workstream[] | null {
  const match = /```synapse-workstreams\s*\n([\s\S]*?)```/.exec(plan);
  if (!match) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(match[1]!);
  } catch {
    return null;
  }
  const list = (raw as { workstreams?: unknown }).workstreams;
  if (!Array.isArray(list) || list.length < 2 || list.length > max) return null;
  const streams: Workstream[] = [];
  const wanted: (DeveloperRole | null)[] = [];
  for (const item of list) {
    const name = typeof item?.name === 'string' ? item.name.trim().slice(0, 60) : '';
    const files = Array.isArray(item?.files) ? (item.files as unknown[]).filter((f): f is string => typeof f === 'string' && f.trim() !== '') : [];
    if (!name || files.length === 0) return null;
    const paths: string[] = [];
    for (const file of files) {
      const abs = resolveDeclared(file.trim(), repos);
      if (!abs) return null;
      paths.push(abs);
    }
    streams.push({ name, paths });
    wanted.push(isDeveloperRole(item.role) ? item.role : guessRole([name, ...files].join(' ')));
  }
  for (let i = 0; i < streams.length; i++)
    for (let j = i + 1; j < streams.length; j++)
      for (const a of streams[i]!.paths) for (const b of streams[j]!.paths) if (overlaps(a, b)) return null;
  // Every part gets a different specialist: the planner's choice first, then whoever is still free.
  const taken = new Set<DeveloperRole>();
  const own = wanted.map((role) => (role && !taken.has(role) ? (taken.add(role), role) : null));
  return streams.map((stream, i) => {
    const role = own[i] ?? DEVELOPER_ROLES.find((r) => !taken.has(r))!;
    taken.add(role);
    return { ...stream, role };
  });
}

/** Declared path → absolute path inside one of the repositories; folders keep a trailing slash. */
function resolveDeclared(path: string, repos: Repository[]): string | null {
  if (isAbsolute(path) || path.includes('..') || path.startsWith('.git/') || /(^|\/)\.env/.test(path)) return null;
  const folder = path.endsWith('/');
  let repo = repos[0]!;
  let rest = path;
  if (repos.length > 1) {
    const named = repos.find((r) => path.startsWith(`${r.name}/`));
    if (!named) return null;
    repo = named;
    rest = path.slice(named.name.length + 1);
  }
  const abs = join(repo.path, rest);
  return folder ? `${abs.replace(/\/+$/, '')}/` : abs;
}

function overlaps(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.endsWith('/') && b.startsWith(a)) return true;
  if (b.endsWith('/') && a.startsWith(b)) return true;
  // A single-owner file inside a folder owned by someone else also conflicts.
  return false;
}

export function owns(stream: Workstream, file: string): boolean {
  return stream.paths.some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p));
}

/** Single-owner files may only be written by the workstream that explicitly declares them. */
export function singleOwnerViolation(streams: Workstream[], stream: Workstream, file: string): boolean {
  return SINGLE_OWNER.test(file) && !stream.paths.includes(file) && streams.some((s) => s !== stream && owns(s, file));
}

export function hashFile(path: string): string | null {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Tracks what Synapse expects every touched file to contain. An agent's write is allowed only when the
 * file still matches what Synapse last saw; anything else means a person or another program edited it.
 */
export class WriteGuard {
  private expected = new Map<string, string | null>();
  /** Files a person or another program changed during the run. Agents may not write them again. */
  private tainted = new Set<string>();
  private inflight = new Map<string, number>();
  private watchers: FSWatcher[] = [];
  private stopped = false;
  private readonly startedAt = Date.now();

  constructor(
    private roots: string[],
    private onExternal: (path: string, owned: boolean) => void,
    private isOwned: (path: string) => boolean,
  ) {}

  /** Before an allowed write: true if the file is still as Synapse last knew it. */
  beforeWrite(path: string): boolean {
    if (this.tainted.has(path)) return false;
    const current = hashFile(path);
    if (this.expected.has(path)) {
      if (this.expected.get(path) !== current) {
        this.tainted.add(path);
        return false;
      }
    } else if (current !== null && statSync(path).mtimeMs > this.startedAt) {
      // First sight, but changed after the run started without passing through an agent write.
      this.tainted.add(path);
      return false;
    }
    this.expected.set(path, current);
    this.inflight.set(path, (this.inflight.get(path) ?? 0) + 1);
    return true;
  }

  /** After the agent's write completed (PostToolUse). */
  afterWrite(path: string): void {
    this.expected.set(path, hashFile(path));
    const n = (this.inflight.get(path) ?? 1) - 1;
    if (n <= 0) this.inflight.delete(path);
    else this.inflight.set(path, n);
  }

  /** Watches the repositories while agents run; unexplained changes are reported, never undone. */
  watch(): void {
    for (const root of this.roots) {
      try {
        const watcher = watch(root, { recursive: true }, (_event, name) => {
          if (!name) return;
          const file = join(root, name.toString());
          const rel = relative(root, file);
          if (rel.split('/')[0] === '.git') return;
          setTimeout(() => this.check(file), 150);
        });
        this.watchers.push(watcher);
      } catch {
        /* watching is best effort; the hash check before each write still applies */
      }
    }
  }

  private check(file: string): void {
    // A check still waiting when the phase ended would judge the next phase's writes by old expectations.
    if (this.stopped) return;
    if (this.inflight.has(file)) return;
    // Atomic writes go through a temporary sibling (e.g. "a.ts.tmp.<pid>.<hex>") that is renamed away.
    const temp = /^(.*)\.tmp\.\d+\.[0-9a-f]+$/i.exec(file);
    if (temp && (this.inflight.has(temp[1]!) || this.expected.has(temp[1]!))) return;
    // A file that appeared and vanished before we looked was transient, not an edit to protect.
    if (!existsSync(file) && !this.expected.has(file)) return;
    // Folder events (created by an agent's write or by anyone) carry no content to protect.
    try {
      if (statSync(file).isDirectory()) return;
    } catch {
      /* deleted: handled below as a change to a known file */
    }
    const current = existsSync(file) ? hashFile(file) : null;
    if (this.expected.has(file)) {
      if (this.expected.get(file) === current) return;
    } else {
      // Unknown file: only report changes that happened during the run.
      try {
        if (current !== null && statSync(file).mtimeMs <= this.startedAt) return;
      } catch {
        return;
      }
    }
    if (this.tainted.has(file)) return;
    this.tainted.add(file);
    this.onExternal(file, this.isOwned(file));
  }

  stop(): void {
    this.stopped = true;
    for (const w of this.watchers) w.close();
    this.watchers = [];
  }
}
