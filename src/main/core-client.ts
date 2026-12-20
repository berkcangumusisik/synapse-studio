// Starts the core utility process and correlates requests with responses.
import { utilityProcess, type UtilityProcess } from 'electron';
import { join } from 'node:path';
import type { AnyCoreMethod, AnyCoreMethods, CoreEventMessage, CoreReadyMessage, CoreResponseMessage } from '@shared/types';

export interface CoreClient {
  request<M extends AnyCoreMethod>(method: M, params: AnyCoreMethods[M]['params']): Promise<AnyCoreMethods[M]['result']>;
  stop(): void;
}

export async function startCore(options: { dbPath: string; onEvent: (event: CoreEventMessage) => void }): Promise<CoreClient> {
  const child: UtilityProcess = utilityProcess.fork(join(import.meta.dirname, 'core.js'), [], {
    serviceName: 'Synapse Core',
    // Allowlisted environment only. Agent CLIs later get an even narrower one (see core/agents/env.ts).
    env: {
      ...pickEnv(['HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'PATH']),
      ...(process.env.SYNAPSE_TEST_PATH ? { SYNAPSE_TEST_PATH: process.env.SYNAPSE_TEST_PATH } : {}),
      SYNAPSE_DB_PATH: options.dbPath,
      NODE_NO_WARNINGS: '1',
    },
    stdio: 'inherit',
  });

  let nextId = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  await new Promise<void>((resolve, reject) => {
    const onExit = (code: number) => reject(new Error(`Core process exited during startup (code ${code})`));
    child.once('exit', onExit);
    child.on('message', (msg: CoreReadyMessage | CoreResponseMessage | CoreEventMessage) => {
      if (msg.kind === 'event') {
        options.onEvent(msg);
        return;
      }
      if (msg.kind === 'ready') {
        child.off('exit', onExit);
        resolve();
        return;
      }
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.ok) entry.resolve(msg.result);
      else entry.reject(new Error(msg.error));
    });
  });

  child.on('exit', () => {
    for (const entry of pending.values()) entry.reject(new Error('Core process exited'));
    pending.clear();
  });

  return {
    request(method, params) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
        child.postMessage({ kind: 'request', id, method, params });
      });
    },
    stop() {
      child.kill();
    },
  };
}

function pickEnv(keys: string[]): Record<string, string> {
  return Object.fromEntries(keys.filter((k) => process.env[k]).map((k) => [k, process.env[k]!]));
}
