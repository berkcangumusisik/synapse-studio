// Test fixtures: fake agent CLIs on a sealed PATH, and throwaway git repositories.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export interface FakeAgents {
  binDir: string;
  /** PATH containing only the fakes, node and system basics. Real agent CLIs are unreachable. */
  path: string;
  configure(config: { claude?: Record<string, unknown>; codex?: Record<string, unknown> }): void;
  calls(): Record<string, unknown>[];
}

export function createFakeAgents(root = mkdtempSync(join(tmpdir(), 'synapse-fakes-'))): FakeAgents {
  const binDir = join(root, 'bin');
  mkdirSync(binDir, { recursive: true });
  for (const name of ['claude', 'codex']) {
    const target = join(binDir, name);
    copyFileSync(resolve('tests/fakes', `${name}.mjs`), target);
    chmodSync(target, 0o755);
  }
  const node = join(binDir, 'node');
  if (!existsSync(node)) symlinkSync(process.execPath, node);
  return {
    binDir,
    path: [binDir, '/usr/bin', '/bin'].join(':'),
    configure(config) {
      writeFileSync(join(binDir, 'fake-config.json'), JSON.stringify(config));
    },
    calls() {
      const file = join(binDir, 'calls.log');
      return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>) : [];
    },
  };
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1' } }).trim();
}

/** A real git repository on branch main with one commit. */
export function createRepo(name = 'sample'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `synapse-repo-${name}-`)));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'user.name', 'Synapse Test');
  git(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'README.md'), '# sample\n');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, scripts: { test: 'node -e "console.log(\'tests ok\')"' } }));
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}
