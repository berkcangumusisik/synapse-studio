// The app error listener against a stand-in for Metro's debugging endpoints (checked by hand against the real ones).
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import { AppErrors, formatArgs, ownFile, pickTarget, placeFromText } from '../../src/core/app-errors';

const METRO = 'http://127.0.0.1:8081';
const target = (deviceName: string, url = 'ws://localhost:8081/inspector/debug?device=a&page=1') => ({ deviceName, webSocketDebuggerUrl: url });

describe('choosing the app', () => {
  it('takes the wanted device, and only this bundler on this computer', () => {
    const list = [target('iPhone 17 Pro', 'ws://localhost:8081/inspector/debug?device=a&page=1'), target('iPhone 17', 'ws://localhost:8081/inspector/debug?device=b&page=1')];
    expect(pickTarget(list, { kind: 'ios', name: 'iPhone 17' }, METRO)).toBe('ws://127.0.0.1:8081/inspector/debug?device=b&page=1');
    expect(pickTarget(list, { kind: 'ios', name: 'iPhone 16' }, METRO)).toBeNull();
    for (const url of ['ws://evil.example:8081/x', 'ws://localhost:9999/x', 'http://localhost:8081/x', 'nonsense']) expect(pickTarget([target('iPhone 17', url)], { kind: 'ios', name: 'iPhone 17' }, METRO)).toBeNull();
  });
  it('knows Android emulators by their system image, never taking an iPhone for one', () => {
    const list = [target('iPhone 17'), target('sdk_gphone64_arm64 - 15 - API 35', 'ws://localhost:8081/inspector/debug?device=c&page=1')];
    expect(pickTarget(list, { kind: 'android', name: 'Pixel 7' }, METRO)).toContain('device=c');
    expect(pickTarget([target('iPhone 17')], { kind: 'android', name: 'Pixel 7' }, METRO)).toBeNull();
  });
});

it('reads messages and the places syntax errors name', () => {
  expect(formatArgs([{ value: 'Warning: %s in %s' }, { value: 'key' }, { value: 'List' }, { type: 'object', description: 'TypeError: x' }])).toBe('Warning: key in List TypeError: x');
  expect(formatArgs([{ value: '100%' }])).toBe('100%');
  expect(placeFromText('SyntaxError: /repo/src/a.tsx: Unexpected token (12:5)\n\n  10 | x')).toEqual({ file: '/repo/src/a.tsx', line: 12 });
  expect(placeFromText('TypeError: x is not a function')).toBeNull();
});

describe('listening', () => {
  let root: string;
  let server: Server;
  let sockets: WebSocketServer;
  let app: WebSocket | null;
  let errors: AppErrors;
  let requests: unknown[];
  const until = async (check: () => boolean) => {
    const start = Date.now();
    while (!check()) {
      if (Date.now() - start > 8000) throw new Error(`timeout: ${JSON.stringify(errors.list())}`);
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  const status = () => errors.list()[0]!;
  const say = (method: string, params: object) => app!.send(JSON.stringify({ method, params }));

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'synapse-errors-')));
    for (const file of ['src/price.ts', 'src/cart.tsx', 'node_modules/react/index.js']) {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), '');
    }
    app = null;
    requests = [];
    server = createServer((req, res) => {
      const { port } = server.address() as AddressInfo;
      if (req.url === '/json/list') return res.end(JSON.stringify([{ deviceName: 'iPhone 17', webSocketDebuggerUrl: `ws://localhost:${port}/inspector/debug?device=a&page=1` }]));
      let body = '';
      req.on('data', (d: Buffer) => (body += d.toString()));
      req.on('end', () => {
        const { stack } = JSON.parse(body) as { stack: { lineNumber: number }[] };
        requests.push(stack);
        const files: Record<number, string> = { 10: 'node_modules/react/index.js', 20: 'src/price.ts', 30: 'src/cart.tsx' };
        res.end(JSON.stringify({ stack: stack.map((f) => ({ file: join(root, files[f.lineNumber] ?? 'gone.ts'), lineNumber: f.lineNumber / 10, methodName: `f${f.lineNumber}` })) }));
      });
    });
    sockets = new WebSocketServer({ server });
    sockets.on('connection', (s) => (app = s));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    errors = new AppErrors(() => {});
    errors.watch({ repoId: 'r', root, metro: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, device: { kind: 'ios', name: 'iPhone 17' } });
    await until(() => status().state === 'watching');
  });
  afterEach(() => {
    errors.stopAll();
    for (const c of sockets.clients) c.terminate();
    server.close();
    rmSync(root, { recursive: true, force: true });
  });
  const crash = (message = 'TypeError: amount of undefined') => {
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/index.bundle//&platform=ios`;
    return { exception: { description: `${message}\n    at map (${at}:10:5)\n    at total (${at}:20:31)\n    at checkout (${at}:30:7)\n    at x (http://elsewhere.example/a.js:1:1)` }, text: 'Uncaught' };
  };

  it('finds the first place in the project, merges repeats and ignores ordinary logs', async () => {
    say('Runtime.consoleAPICalled', { type: 'log', args: [{ value: 'token=secret' }] });
    say('Runtime.exceptionThrown', { exceptionDetails: crash() });
    say('Runtime.consoleAPICalled', { type: 'error', args: [{ type: 'object', description: crash().exception.description }] });
    await until(() => status().errors[0]?.count === 2);
    expect(status().errors).toHaveLength(1);
    expect(status().errors[0]).toMatchObject({ message: 'TypeError: amount of undefined', file: 'src/price.ts', line: 2, frames: [{ file: 'src/price.ts', line: 2, name: 'f20' }, { file: 'src/cart.tsx', line: 3, name: 'f30' }] });
    // Zero-based columns, and only this bundler's own addresses.
    expect(requests[0]).toMatchObject([{ lineNumber: 10, column: 4 }, { lineNumber: 20, column: 30 }, { lineNumber: 30, column: 6 }]);
    errors.dismiss('r', status().errors[0]!.id);
    expect(status().errors).toEqual([]);
  });
  it('starts clean when the app runs again, and reconnects by itself', async () => {
    say('Runtime.exceptionThrown', { exceptionDetails: crash() });
    await until(() => status().errors.length === 1);
    say('Runtime.executionContextsCleared', {});
    await until(() => status().errors.length === 0);
    const first = app;
    first!.close(1001, '[CONNECTION_LOST] Connection lost to corresponding device');
    await until(() => status().state === 'connecting');
    await until(() => status().state === 'watching' && app !== first);
  });
  it('steps aside for another debugger and does not come back uninvited', async () => {
    const first = app;
    first!.close(1000, '[NEW_DEBUGGER_OPENED] New debugger opened for the same app instance');
    await until(() => status().state === 'replaced');
    await new Promise((r) => setTimeout(r, 2000));
    expect(app).toBe(first);
    expect(status().state).toBe('replaced');
  });
  it('keeps libraries and files outside the project out', () => {
    expect(ownFile(root, join(root, 'src/price.ts'))).toBe('src/price.ts');
    for (const file of [join(root, 'node_modules/react/index.js'), '/etc/hosts', join(root, 'missing.ts')]) expect(ownFile(root, file)).toBeNull();
  });
});
