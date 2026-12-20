// Local dev servers for previews. Started only on request, bound to the loopback interface where the
// project allows it, and stopped (whole process group) on request or when the app quits.
import { shellCommand } from './agents/env';
import { spawn, type ChildProcess } from 'node:child_process';
import type { DevServerStatus } from '@shared/preview';
import type { Repository } from '@shared/tasks';

const URL_PATTERN = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})(\/[^\s'"]*)?/i;
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** Only loopback URLs are ever opened in a preview. */
export function loopbackUrl(line: string): string | null {
  const match = URL_PATTERN.exec(line.replace(ANSI, ''));
  if (!match) return null;
  return `http://127.0.0.1:${match[1]}${match[2] ?? '/'}`;
}

export class DevServers {
  private processes = new Map<string, ChildProcess>();
  private statuses = new Map<string, DevServerStatus>();

  constructor(
    private env: () => NodeJS.ProcessEnv,
    private emit: (status: DevServerStatus) => void,
  ) {}

  list(): DevServerStatus[] {
    return [...this.statuses.values()];
  }

  private update(status: DevServerStatus) {
    this.statuses.set(status.repoId, status);
    this.emit(status);
  }

  start(repo: Repository): DevServerStatus {
    const running = this.statuses.get(repo.id);
    if (running && (running.state === 'starting' || running.state === 'running')) return running;
    if (!repo.devCommand) throw new Error('no_dev_command');
    const child = spawn(...shellCommand(repo.devCommand), {
      cwd: repo.path,
      env: { ...this.env(), BROWSER: 'none', HOST: '127.0.0.1', FORCE_COLOR: '0' },
      detached: process.platform !== 'win32', // own process group, so the whole tree stops together
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.processes.set(repo.id, child);
    let output = '';
    let status: DevServerStatus = { repoId: repo.id, state: 'starting', url: null, command: repo.devCommand, output: '' };
    this.update(status);
    const timer = setTimeout(() => {
      if (status.state === 'starting') this.update((status = { ...status, state: 'error', output: `${output}\n[no local URL printed within 90 s]` }));
    }, 90_000);
    const onData = (d: Buffer) => {
      output = (output + d.toString()).slice(-8000);
      const url = status.url ?? loopbackUrl(d.toString());
      status = { ...status, output, ...(url && status.state === 'starting' ? { state: 'running' as const, url } : {}) };
      this.update(status);
    };
    child.stdout!.on('data', onData);
    child.stderr!.on('data', onData);
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      this.processes.delete(repo.id);
      const requested = this.statuses.get(repo.id)?.state === 'stopping';
      this.update((status = { ...status, state: requested || code === 0 || signal ? 'stopped' : 'error', url: null }));
    });
    return status;
  }

  stop(repoId: string): void {
    const child = this.processes.get(repoId);
    const status = this.statuses.get(repoId);
    if (!child || !status) return;
    this.update({ ...status, state: 'stopping' });
    try {
      process.kill(-child.pid!, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
    setTimeout(() => {
      if (this.processes.has(repoId)) {
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {
          /* already gone */
        }
      }
    }, 5000);
  }

  stopAll(): void {
    for (const id of this.processes.keys()) this.stop(id);
  }
}

/** Locales the project itself supports, found from its translation file layout. */
export function detectLocales(paths: string[]): string[] {
  const found = new Set<string>();
  const add = (code: string) => {
    const [lang, region] = code.replace('_', '-').split('-');
    if (!lang || !/^[a-z]{2,3}$/i.test(lang)) return;
    found.add(region ? `${lang.toLowerCase()}-${region.replace(/^r/, '').toUpperCase()}` : lang.toLowerCase());
  };
  for (const p of paths) {
    let m: RegExpExecArray | null;
    if ((m = /(?:^|\/)(?:locales?|i18n|lang|langs|translations|messages|l10n)\/([a-z]{2,3}(?:[-_][A-Za-z]{2,4})?)(?:\.(?:json|ya?ml|po|ts|js)$|\/)/i.exec(p))) add(m[1]!);
    else if ((m = /(?:^|\/)(?:app|intl|messages)_([a-z]{2,3}(?:_[A-Z]{2})?)\.arb$/i.exec(p))) add(m[1]!);
    else if ((m = /(?:^|\/)values-([a-z]{2,3}(?:-r[A-Z]{2})?)\/strings\.xml$/.exec(p))) add(m[1]!.replace('-r', '-'));
    else if ((m = /(?:^|\/)([a-z]{2,3}(?:-[A-Z]{2})?)\.lproj\//.exec(p))) add(m[1]!);
    else if ((m = /\.([a-z]{2}(?:-[A-Z]{2})?)\.resx$/.exec(p))) add(m[1]!);
  }
  return [...found].sort();
}
