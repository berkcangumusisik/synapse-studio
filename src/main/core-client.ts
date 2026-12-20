// Starts the core utility process and correlates requests with responses.
import { utilityProcess, type UtilityProcess } from 'electron';
import { join } from 'node:path';
import type { CoreMethods, CoreMethod, CoreReadyMessage, CoreResponseMessage } from '@shared/types';

export interface CoreClient {
  request<M extends CoreMethod>(method: M, params: CoreMethods[M]['params']): Promise<CoreMethods[M]['result']>;
  stop(): void;
}

export async function startCore(options: { dbPath: string; fixtures: boolean }): Promise<CoreClient> {
  const child: UtilityProcess = utilityProcess.fork(join(import.meta.dirname, 'core.js'), [], {
    serviceName: 'Synapse Core',
    // Allowlisted environment only: the core needs nothing from the parent's environment.
    env: {
      SYNAPSE_DB_PATH: options.dbPath,
      ...(options.fixtures ? { SYNAPSE_E2E_FIXTURES: '1' } : {}),
      NODE_NO_WARNINGS: '1',
    },
    stdio: 'inherit',
  });

  let nextId = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  await new Promise<void>((resolve, reject) => {
    const onExit = (code: number) => reject(new Error(`Core process exited during startup (code ${code})`));
    child.once('exit', onExit);
    child.on('message', (msg: CoreReadyMessage | CoreResponseMessage) => {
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
