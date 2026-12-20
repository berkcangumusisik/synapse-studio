// Git operations on the user's real checkout. Synapse never stashes, resets, cleans, fetches or force-pushes.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { PreflightProblem, PreflightResult } from '@shared/tasks';

export interface GitRunner {
  (args: string[], cwd: string): Promise<{ stdout: string; stderr: string; code: number }>;
}

export function createGit(env: () => NodeJS.ProcessEnv): GitRunner {
  return (args, cwd) =>
    new Promise((resolve) => {
      execFile('git', args, { cwd, env: { ...env(), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
        const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? ((error as { code: number }).code) : 1) : 0;
        resolve({ stdout: String(stdout), stderr: String(stderr), code });
      });
    });
}

export async function repositoryRoot(git: GitRunner, path: string): Promise<string | null> {
  const { stdout, code } = await git(['rev-parse', '--show-toplevel'], path);
  return code === 0 ? realpathSync(stdout.trim()) : null;
}

export async function currentBranch(git: GitRunner, repo: string): Promise<string | null> {
  const { stdout, code } = await git(['symbolic-ref', '--short', '-q', 'HEAD'], repo);
  return code === 0 && stdout.trim() ? stdout.trim() : null;
}

async function revParse(git: GitRunner, repo: string, ref: string): Promise<string | null> {
  const { stdout, code } = await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], repo);
  return code === 0 ? stdout.trim() : null;
}

async function operationInProgress(git: GitRunner, repo: string): Promise<string | null> {
  for (const marker of ['MERGE_HEAD', 'REBASE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG']) {
    const { stdout } = await git(['rev-parse', '--git-path', marker], repo);
    const p = stdout.trim();
    if (p && existsSync(p.startsWith('/') ? p : join(repo, p))) return marker;
  }
  return null;
}

export async function dirtyFiles(git: GitRunner, repo: string): Promise<string[]> {
  const { stdout } = await git(['status', '--porcelain=v1', '-z', '--untracked-files=all'], repo);
  return stdout.split('\0').filter(Boolean).map((line) => line.slice(3));
}

/** Read-only checks. Nothing in any repository is touched until every repository passes. */
export async function preflight(git: GitRunner, repo: string, base: string, branch: string): Promise<PreflightResult> {
  const problems: PreflightProblem[] = [];
  const root = await repositoryRoot(git, repo);
  if (!root) return { repo, ok: false, problems: [{ code: 'not_a_repository' }], action: 'none', dirty: [] };

  const op = await operationInProgress(git, repo);
  if (op) problems.push({ code: 'operation_in_progress', detail: op });
  const head = await currentBranch(git, repo);
  if (!head) problems.push({ code: 'detached_head' });
  const baseCommit = await revParse(git, repo, `refs/heads/${base}`);
  if (!baseCommit) problems.push({ code: 'base_missing', detail: base });
  const headCommit = await revParse(git, repo, 'HEAD');
  const branchExists = (await revParse(git, repo, `refs/heads/${branch}`)) !== null;
  const dirty = await dirtyFiles(git, repo);

  let action: PreflightResult['action'] = 'create';
  if (head === branch) action = 'reuse';
  else if (branchExists) {
    // Resume: the task branch exists from an earlier run. Switching is safe only with a clean tree.
    action = 'switch';
    if (dirty.length) problems.push({ code: 'dirty_cannot_switch', detail: String(dirty.length) });
  } else if (dirty.length && head !== base) {
    // Uncommitted edits travel only from the base branch itself. On any other branch they may be
    // another task's output (e.g. synapse/a after task A finished) and must not leak into this task.
    problems.push(
      head?.startsWith('synapse/')
        ? { code: 'dirty_on_task_branch', detail: head }
        : { code: headCommit !== baseCommit ? 'dirty_on_other_commit' : 'dirty_on_other_branch', detail: `${dirty.length}|${head ?? ''}` },
    );
  }
  if (problems.length) action = 'none';
  return { repo, ok: problems.length === 0, problems, action, dirty, baseCommit: baseCommit ?? undefined, head: head ?? undefined };
}

/** Creates or switches to the task branch. Uncommitted user edits are carried along, never discarded. */
export async function enterTaskBranch(git: GitRunner, check: PreflightResult, base: string, branch: string): Promise<{ ok: boolean; error?: string }> {
  if (!check.ok) return { ok: false, error: 'preflight_failed' };
  if (check.action === 'reuse') return { ok: true };
  const args =
    check.action === 'switch'
      ? ['switch', branch]
      : check.dirty.length
        ? ['switch', '-c', branch] // HEAD == base (checked), so the user's edits stay in the working tree
        : ['switch', '-c', branch, base];
  const { code, stderr } = await git(args, check.repo);
  return code === 0 ? { ok: true } : { ok: false, error: stderr.trim().slice(0, 500) };
}

const MAX_DIFF_BYTES = 400_000;

/** Working tree (including untracked files) against the base commit. Large output is truncated and says so. */
export async function diffAgainst(git: GitRunner, repo: string, baseCommit: string): Promise<{ diff: string; files: string[]; truncated: boolean }> {
  const tracked = await git(['diff', '--no-color', '--no-ext-diff', baseCommit, '--'], repo);
  const names = await git(['diff', '--name-only', baseCommit, '--'], repo);
  const untracked = await git(['ls-files', '--others', '--exclude-standard', '-z'], repo);
  const untrackedFiles = untracked.stdout.split('\0').filter(Boolean);
  let diff = tracked.stdout;
  for (const file of untrackedFiles) {
    const one = await git(['diff', '--no-color', '--no-index', '--', '/dev/null', file], repo);
    diff += one.stdout;
  }
  const files = [...names.stdout.split('\n').filter(Boolean), ...untrackedFiles];
  const truncated = Buffer.byteLength(diff) > MAX_DIFF_BYTES;
  return { diff: truncated ? diff.slice(0, MAX_DIFF_BYTES) : diff, files, truncated };
}

/** ASCII branch-name slug; Turkish letters are folded (ı→i, ş→s, ğ→g…). */
export function branchSlug(title: string): string {
  const folded = title
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return folded || 'task';
}

/** True when `target` resolves inside `root` (symlinks resolved), and not inside .git. */
export function isInside(root: string, target: string): boolean {
  if (!target.startsWith('/')) return false;
  // New files and folders do not exist yet: resolve the nearest existing ancestor, then re-append.
  let existing = target;
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = join(existing, '..');
    if (parent === existing) return false;
    rest.unshift(existing.slice(parent.length).replace(/^\//, ''));
    existing = parent;
  }
  let real: string;
  try {
    real = join(realpathSync(existing), ...rest);
  } catch {
    return false;
  }
  const rel = relative(root, real);
  if (!rel || rel.startsWith('..') || rel.startsWith('/')) return false;
  return !rel.split('/').includes('.git');
}

export function detectDevCommand(repo: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
    if (pkg.scripts?.dev) return 'npm run dev';
    if (pkg.scripts?.start) return 'npm start';
  } catch {
    /* not a node project */
  }
  return null;
}

export function detectTestCommand(repo: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
    const test = pkg.scripts?.test;
    if (test && !/no test specified/.test(test)) return 'npm test';
  } catch {
    /* not a node project */
  }
  return null;
}
