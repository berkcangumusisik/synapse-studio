// The user's own terminal: a real shell in a connected repository, started only when they open one. It lives in
// the main process; the core, where agents run, has no way to reach it.
import { chmodSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { IPty } from 'node-pty';
import type { TerminalEvent, TerminalInfo } from '@shared/terminal';

const MAX_TERMINALS = 12;
const load = createRequire(import.meta.url);
const size = (n: unknown, fallback: number) => (Number.isInteger(n) ? Math.min(500, Math.max(2, n as number)) : fallback);

/** npm does not always keep the executable bit of node-pty's helper program. */
function repairHelper(): void {
  if (process.platform !== 'darwin') return;
  try {
    const helper = join(dirname(load.resolve('node-pty/package.json')), 'prebuilds', `darwin-${process.arch}`, 'spawn-helper').replace('app.asar/', 'app.asar.unpacked/');
    if (!(statSync(helper).mode & 0o100)) chmodSync(helper, 0o755);
  } catch {
    /* built from source: nothing to repair */
  }
}

/** The user's environment without the variables this app or npm added. */
function shellEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && !/^(ELECTRON_|SYNAPSE_|npm_|NODE_ENV$|VITE_|INIT_CWD$)/.test(key)) env[key] = value;
  // Tests: the same sealed PATH as the agents, so nothing real can be started by accident.
  if (process.env.SYNAPSE_TEST_PATH) env.PATH = process.env.SYNAPSE_TEST_PATH;
  return { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'SynapseStudio' };
}

export class Terminals {
  private running = new Map<string, IPty>();

  constructor(private emit: (event: TerminalEvent) => void) {}

  create(repo: { path: string; name: string }, cols: unknown, rows: unknown): TerminalInfo {
    if (this.running.size >= MAX_TERMINALS) throw new Error('too_many_terminals');
    repairHelper();
    const pty = load('node-pty') as typeof import('node-pty');
    const windows = process.platform === 'win32';
    const shell = process.env.SYNAPSE_TEST_PATH ? '/bin/sh' : windows ? (process.env.ComSpec ?? 'powershell.exe') : (process.env.SHELL ?? '/bin/sh');
    const id = randomUUID();
    const child = pty.spawn(shell, windows || process.env.SYNAPSE_TEST_PATH ? [] : ['-l'], { name: 'xterm-256color', cwd: repo.path, cols: size(cols, 80), rows: size(rows, 24), env: shellEnv() });
    this.running.set(id, child);
    child.onData((data) => this.running.has(id) && this.emit({ id, data }));
    child.onExit(({ exitCode }) => {
      if (this.running.delete(id)) this.emit({ id, exitCode });
    });
    return { id, shell: basename(shell).replace(/\.exe$/i, ''), repo: repo.name };
  }

  write(id: string, data: string): void {
    this.running.get(id)?.write(data);
  }

  resize(id: string, cols: unknown, rows: unknown): void {
    this.running.get(id)?.resize(size(cols, 80), size(rows, 24));
  }

  close(id: string): void {
    const child = this.running.get(id);
    this.running.delete(id);
    child?.kill();
  }

  closeAll(): void {
    for (const id of [...this.running.keys()]) this.close(id);
  }
}
