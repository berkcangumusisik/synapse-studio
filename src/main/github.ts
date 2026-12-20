import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { agentEnv, findExecutables, resolveLoginPath } from '../core/agents/env';
import type { GitHubRepo, GitHubStatus } from '@shared/github';

// GitHub through the user's own `gh` CLI: it keeps its own sign-in, Synapse never sees a token.
// Only three things happen here: read the account name, list the account's repositories, clone one.

const NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function gh(args: string[], timeoutMs = 20_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return (async () => {
    // Tests never reach GitHub: with the sealed test PATH, gh counts as not installed.
    if (process.env.SYNAPSE_TEST_PATH) return { code: 127, stdout: '', stderr: 'gh_missing' };
    const path = await resolveLoginPath({ tools: true });
    const [exe] = await findExecutables('gh', path);
    if (!exe) return { code: 127, stdout: '', stderr: 'gh_missing' };
    return new Promise((resolve) => {
      execFile(exe.path, args, { env: { ...agentEnv(path), GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      });
    });
  })();
}

export async function githubStatus(): Promise<GitHubStatus> {
  const user = await gh(['api', 'user', '--jq', '.login']);
  if (user.code === 127) return { state: 'missing' };
  if (user.code !== 0) return { state: 'signed_out' };
  return { state: 'ready', login: user.stdout.trim() };
}

export async function githubRepos(): Promise<GitHubRepo[]> {
  const out = await gh(['api', 'user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member'], 30_000);
  if (out.code !== 0) throw new Error(out.code === 127 ? 'gh_missing' : 'gh_failed');
  const rows = JSON.parse(out.stdout) as { full_name: string; description: string | null; private: boolean; updated_at: string; language: string | null; archived: boolean }[];
  return rows
    .filter((r) => !r.archived && NAME.test(r.full_name))
    .map((r) => ({ fullName: r.full_name, description: r.description ?? '', private: r.private, updatedAt: r.updated_at, language: r.language }));
}

/** The folder new clones go into: ~/Documents/GitHub when it exists, otherwise the home folder. */
export function defaultCloneParent(): string {
  const preferred = join(homedir(), 'Documents', 'GitHub');
  return existsSync(preferred) && statSync(preferred).isDirectory() ? preferred : homedir();
}

/** Clones `owner/name` into parent/name; an existing clone at that path is reused as is. */
export async function cloneRepo(fullName: string, parent: string): Promise<string> {
  if (!NAME.test(fullName)) throw new Error('invalid_name');
  const target = join(parent, fullName.split('/')[1]!);
  if (existsSync(target)) {
    if (existsSync(join(target, '.git'))) return target;
    throw new Error('target_exists');
  }
  const out = await gh(['repo', 'clone', fullName, target, '--', '--quiet'], 15 * 60_000);
  if (out.code !== 0) throw new Error(out.stderr.trim().split('\n').pop() || 'clone_failed');
  return target;
}
