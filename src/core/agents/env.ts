// Finding agent CLIs and building the environment they run in.
// A GUI-launched app gets a minimal PATH, so the user's login-shell PATH is resolved once.
import { execFile } from 'node:child_process';
import { accessSync, constants, realpathSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { homedir } from 'node:os';
import type { ExecutableInfo } from '@shared/agents';

const run = (file: string, args: string[], env: NodeJS.ProcessEnv, timeout = 5000) =>
  new Promise<{ stdout: string; stderr: string; code: number | null }>((resolve) => {
    execFile(file, args, { env, timeout, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error && 'code' in error && typeof error.code === 'number' ? error.code : error ? 1 : 0;
      resolve({ stdout: String(stdout), stderr: String(stderr), code });
    });
  });

const EXTRA_DIRS = () => {
  const home = homedir();
  return ['/opt/homebrew/bin', '/usr/local/bin', join(home, '.local/bin'), join(home, '.npm-global/bin'), join(home, '.bun/bin'), join(home, '.volta/bin')];
};

let cachedPath: Promise<string> | undefined;

/** PATH from the user's login shell, plus common install locations. Never includes the parent's other variables. */
export function resolveLoginPath(options: { tools?: boolean } = {}): Promise<string> {
  // Tests pin the agents' PATH to fake CLIs so they can never reach a real agent or spend usage.
  // Media and device tools (ffmpeg, adb, xcrun) are not agents and use the real PATH.
  if (process.env.SYNAPSE_TEST_PATH && !options.tools) return Promise.resolve(process.env.SYNAPSE_TEST_PATH);
  if (process.platform === 'win32') return Promise.resolve(process.env.PATH ?? '');
  cachedPath ??= (async () => {
    const shell = process.env.SHELL || '/bin/zsh';
    const { stdout, code } = await run(
      shell,
      ['-ilc', 'printf "__SYNAPSE_PATH__%s" "$PATH"'],
      { HOME: homedir(), USER: process.env.USER, SHELL: shell, LANG: process.env.LANG ?? 'en_US.UTF-8' },
      4000,
    );
    const fromShell = code === 0 ? (stdout.split('__SYNAPSE_PATH__')[1] ?? '') : '';
    const parts = [...fromShell.split(delimiter), ...(process.env.PATH ?? '').split(delimiter), ...EXTRA_DIRS(), '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
    return [...new Set(parts.filter((p) => p.startsWith('/')))].join(delimiter);
  })();
  return cachedPath;
}

/**
 * The only environment an agent CLI receives. Nothing from the host process leaks in: no API keys,
 * base URLs, proxy tokens or host-session variables that could switch billing or authentication.
 */
export function agentEnv(path: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: path, HOME: homedir(), TERM: 'dumb', NO_COLOR: '1' };
  for (const key of ['USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR'] as const) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

/** Runs a user-configured command line through the platform's shell. */
export function shellCommand(command: string): [string, string[]] {
  return process.platform === 'win32' ? [process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', command]] : ['/bin/sh', ['-c', command]];
}

const EXTENSIONS = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').map((e) => e.toLowerCase()) : [''];

/** Every distinct executable named `name` on the PATH, in PATH order, with its version. */
export async function findExecutables(name: string, path: string): Promise<ExecutableInfo[]> {
  const seen = new Set<string>();
  const found: ExecutableInfo[] = [];
  for (const dir of path.split(delimiter).flatMap((d) => EXTENSIONS.map((ext) => [d, ext] as const))) {
    const candidate = join(dir[0], name + dir[1]);
    try {
      accessSync(candidate, constants.X_OK);
    } catch {
      continue;
    }
    let real: string;
    try {
      real = realpathSync(candidate);
    } catch {
      continue;
    }
    if (seen.has(real)) continue;
    seen.add(real);
    const { stdout, code } = await run(candidate, ['--version'], agentEnv(path));
    found.push({ path: candidate, realPath: real, version: code === 0 ? stdout.trim().split('\n')[0] ?? null : null });
  }
  return found;
}

export { run as runCommand };
