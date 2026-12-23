// Listens to a running React Native app through Metro's debugging connection, the one React Native DevTools uses.
// An app accepts one debugger at a time, so this never reconnects after another tool has taken over, and it only
// listens: nothing is evaluated or changed in the app. What it hears stays on this computer.
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { AppError, AppErrorWatch } from '@shared/app-errors';

type Json = Record<string, unknown>;
interface Frame {
  file: string;
  lineNumber: number;
  column: number;
  methodName: string;
}
interface Target {
  title?: string;
  deviceName?: string;
  webSocketDebuggerUrl?: string;
}
export interface WatchTarget {
  repoId: string;
  root: string;
  /** http://127.0.0.1:port of this project's bundler. */
  metro: string;
  device: { kind: 'ios' | 'android'; name: string };
}

const MAX_ERRORS = 50;
const RETRY_MS = 1500;
/** About a minute: long enough for a slow first bundle, then it says so instead of trying forever. */
const MAX_TRIES = 40;

const isLoopback = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host);

/** The app's debugging address on the wanted device, only ever on this project's own bundler. */
export function pickTarget(targets: Target[], device: WatchTarget['device'], metro: string): string | null {
  const port = new URL(metro).port;
  const usable = targets.flatMap((t) => {
    try {
      const url = new URL(t.webSocketDebuggerUrl ?? '');
      if (url.protocol !== 'ws:' || !isLoopback(url.hostname) || url.port !== port) return [];
      url.hostname = '127.0.0.1';
      return [{ name: t.deviceName ?? /\(([^()]*)\)\s*$/.exec(t.title ?? '')?.[1] ?? '', url: url.href }];
    } catch {
      return [];
    }
  });
  const exact = usable.filter((t) => t.name === device.name);
  if (exact.length) return exact.at(-1)!.url;
  // Android reports the system image ("sdk_gphone64_arm64 - 15 - API 35"), not the name of the emulator.
  return device.kind === 'android' ? (usable.filter((t) => / - API \d+|sdk_|emulator/i.test(t.name)).at(-1)?.url ?? null) : null;
}

const textOf = (arg: Json): string => {
  if (typeof arg.value === 'string') return arg.value;
  if (arg.value !== undefined) return JSON.stringify(arg.value);
  return typeof arg.description === 'string' ? arg.description : String(arg.type ?? '');
};

/** console.error's arguments as one text, with %s and friends filled in. */
export function formatArgs(args: Json[]): string {
  const [first, ...rest] = args.map(textOf);
  if (first === undefined) return '';
  let used = 0;
  const text = first.replace(/%[sdifoOjc%]/g, (m) => (m === '%%' ? '%' : used < rest.length ? (m === '%c' ? (used++, '') : rest[used++]!) : m));
  return [text, ...rest.slice(used)].filter(Boolean).join(' ');
}

/** "at name (http://…:1:2)" lines of an error's text, with zero-based columns as Metro expects. */
export function framesFromText(text: string): Frame[] {
  return [...text.matchAll(/^\s*at (?:(.*?) \()?((?:https?|file):\/\/.*?|\/[^\s)]*?):(\d+):(\d+)\)?$/gm)].map((m) => ({ methodName: m[1] ?? '', file: m[2]!, lineNumber: Number(m[3]), column: Number(m[4]) - 1 }));
}

const withoutStack = (text: string) =>
  text
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split('\n')
    .filter((line) => !/^\s*(at |in )\S/.test(line) && !/^\s*(This error is located at|Call Stack|Component Stack):?\s*$/i.test(line))
    .join('\n')
    .trim();

/** Syntax errors name their own place: "/repo/src/a.tsx: Unexpected token (12:5)". */
export function placeFromText(text: string): { file: string; line: number } | null {
  const m = /(\/[^\s:]+\.(?:[cm]?[jt]sx?|json)): [\s\S]*?\((\d+):\d+\)/.exec(text.replace(/\u001b\[[0-9;]*m/g, ''));
  return m ? { file: m[1]!, line: Number(m[2]) } : null;
}

const real = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** Path inside the repository, or null for libraries, generated code and anything outside. */
export function ownFile(root: string, file: string): string | null {
  const base = real(root);
  const full = isAbsolute(file) ? file : join(base, file);
  const rel = relative(base, existsSync(full) ? real(full) : full).split(sep).join('/');
  if (!rel || rel.startsWith('..') || /(^|\/)(node_modules|\.expo|\.git)\//.test(rel) || !existsSync(full)) return null;
  return rel;
}

export class AppErrors {
  private watches = new Map<string, { target: WatchTarget; socket: WebSocket | null; timer?: ReturnType<typeof setTimeout>; tries: number; status: AppErrorWatch }>();

  constructor(private emit: (status: AppErrorWatch) => void) {}

  list(): AppErrorWatch[] {
    return [...this.watches.values()].map((w) => w.status);
  }

  watch(target: WatchTarget): AppErrorWatch {
    this.stop(target.repoId);
    const status: AppErrorWatch = { repoId: target.repoId, device: target.device.name, state: 'connecting', errors: [] };
    this.watches.set(target.repoId, { target, socket: null, tries: 0, status });
    void this.connect(target.repoId);
    this.emit(status);
    return status;
  }

  stop(repoId: string): void {
    const watch = this.watches.get(repoId);
    if (!watch) return;
    this.watches.delete(repoId);
    clearTimeout(watch.timer);
    watch.socket?.close();
    this.emit({ ...watch.status, state: 'off', errors: [] });
  }

  stopAll(): void {
    for (const id of [...this.watches.keys()]) this.stop(id);
  }

  dismiss(repoId: string, id: string | null): void {
    this.update(repoId, (s) => ({ ...s, errors: id ? s.errors.filter((e) => e.id !== id) : [] }));
  }

  private update(repoId: string, change: (status: AppErrorWatch) => AppErrorWatch): void {
    const watch = this.watches.get(repoId);
    if (!watch) return;
    watch.status = change(watch.status);
    this.emit(watch.status);
  }

  private retry(repoId: string): void {
    const watch = this.watches.get(repoId);
    if (!watch) return;
    if (++watch.tries > MAX_TRIES) return this.update(repoId, (s) => ({ ...s, state: 'lost' }));
    clearTimeout(watch.timer);
    watch.timer = setTimeout(() => void this.connect(repoId), RETRY_MS);
  }

  private async connect(repoId: string): Promise<void> {
    const watch = this.watches.get(repoId);
    if (!watch) return;
    let url: string | null = null;
    try {
      const response = await fetch(`${watch.target.metro}/json/list`, { signal: AbortSignal.timeout(3000), redirect: 'error' });
      url = pickTarget((await response.json()) as Target[], watch.target.device, watch.target.metro);
    } catch {
      /* the bundler is starting or gone: try again */
    }
    if (this.watches.get(repoId) !== watch) return; // stopped or replaced meanwhile
    if (!url) return this.retry(repoId);

    const socket = new WebSocket(url);
    watch.socket = socket;
    socket.onopen = () => {
      // Enabling the console also repeats what the app logged before this moment.
      socket.send(JSON.stringify({ id: 1, method: 'Runtime.enable', params: {} }));
      watch.tries = 0;
      this.update(repoId, (s) => ({ ...s, state: 'watching', errors: [] }));
    };
    socket.onmessage = (event) => {
      if (watch.socket !== socket || typeof event.data !== 'string') return;
      try {
        this.onMessage(repoId, JSON.parse(event.data) as Json);
      } catch {
        /* not a message this listener understands */
      }
    };
    socket.onclose = (event) => {
      if (this.watches.get(repoId) !== watch || watch.socket !== socket) return;
      watch.socket = null;
      if (/NEW_DEBUGGER/.test(event.reason)) return this.update(repoId, (s) => ({ ...s, state: 'replaced' }));
      // The app reloaded or closed: wait for it to come back.
      this.update(repoId, (s) => ({ ...s, state: 'connecting' }));
      this.retry(repoId);
    };
  }

  private onMessage(repoId: string, message: Json): void {
    const params = (message.params ?? {}) as Json;
    // A new run of the app: errors of the old one no longer apply.
    if (message.method === 'Runtime.executionContextsCleared') return this.update(repoId, (s) => ({ ...s, errors: [] }));
    if (message.method === 'Runtime.exceptionThrown') {
      const details = (params.exceptionDetails ?? {}) as Json;
      const exception = (details.exception ?? {}) as Json;
      const text = typeof exception.description === 'string' ? exception.description : typeof exception.value === 'string' ? exception.value : String(details.text ?? '');
      void this.add(repoId, text, details.stackTrace as Json | undefined);
    } else if (message.method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      void this.add(repoId, formatArgs((params.args as Json[] | undefined) ?? []), params.stackTrace as Json | undefined);
    }
  }

  private async add(repoId: string, text: string, stackTrace: Json | undefined): Promise<void> {
    const watch = this.watches.get(repoId);
    const message = withoutStack(text).slice(0, 4000);
    if (!watch || !message) return;
    // The error's own stack says where it was made; the call stack only says who printed it.
    const inText = framesFromText(text);
    const called = ((stackTrace?.callFrames as Json[] | undefined) ?? []).map((f) => ({ file: String(f.url ?? ''), lineNumber: Number(f.lineNumber ?? 0) + 1, column: Number(f.columnNumber ?? 0), methodName: String(f.functionName ?? '') }));
    const frames = await this.symbolicate(watch.target, (inText.length ? inText : called).slice(0, 40));
    if (this.watches.get(repoId) !== watch) return;
    const place = placeFromText(text);
    const placed = place && ownFile(watch.target.root, place.file);
    const file = placed ?? frames[0]?.file ?? null;
    const line = placed ? place.line : (frames[0]?.line ?? null);
    // React Native reports one crash several times; the first line and the place tell them apart.
    const id = createHash('sha1').update(`${message.split('\n')[0]!.replace(/^(Uncaught |Error: |\[.*?\] )+/, '')}|${file}:${line}`).digest('hex').slice(0, 16);
    const at = new Date().toISOString();
    this.update(repoId, (s) => {
      const known = s.errors.find((e) => e.id === id);
      const error: AppError = known ? { ...known, count: known.count + 1, at } : { id, message, count: 1, at, file, line, frames: frames.slice(0, 6) };
      return { ...s, errors: [error, ...s.errors.filter((e) => e.id !== id)].slice(0, MAX_ERRORS) };
    });
  }

  /** Bundle positions → the project's own files, through Metro's source maps. */
  private async symbolicate(target: WatchTarget, stack: Frame[]): Promise<AppError['frames']> {
    // Only addresses of this bundler are sent back to it.
    const own = stack.filter((f) => {
      try {
        const url = new URL(f.file);
        return isLoopback(url.hostname) && url.port === new URL(target.metro).port;
      } catch {
        return false;
      }
    });
    if (own.length === 0) return [];
    try {
      const response = await fetch(`${target.metro}/symbolicate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stack: own }), signal: AbortSignal.timeout(20_000), redirect: 'error' });
      const result = (await response.json()) as { stack?: { file?: string | null; lineNumber?: number | null; methodName?: string; collapse?: boolean }[] };
      return (result.stack ?? []).flatMap((f) => {
        const file = f.file && f.lineNumber ? ownFile(target.root, f.file) : null;
        return file ? [{ file, line: f.lineNumber!, name: f.methodName ?? '' }] : [];
      });
    } catch {
      return [];
    }
  }
}
