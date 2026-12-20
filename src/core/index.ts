// Core utility process: owns the local database. It has no window and opens no network port.
// The main process forwards allowlisted requests to it over Electron's parentPort.
import type { CoreRequestMessage, CoreResponseMessage, CoreMethods, Preferences } from '@shared/types';
import { isCoreMethod } from '@shared/types';
import { Store } from './db';

const dbPath = process.env.SYNAPSE_DB_PATH;
if (!dbPath) throw new Error('SYNAPSE_DB_PATH is required');

const store = new Store(dbPath);
if (process.env.SYNAPSE_E2E_FIXTURES === '1') store.seedFixtureTask();

type Handler<M extends keyof CoreMethods> = (params: CoreMethods[M]['params']) => CoreMethods[M]['result'];
const handlers: { [M in keyof CoreMethods]: Handler<M> } = {
  'prefs.get': () => store.getPreferences(),
  'prefs.set': (patch) => store.setPreferences(patch as Partial<Preferences>),
  'tasks.list': () => store.listTasks(),
  'core.info': () => ({ sqliteVersion: store.sqliteVersion, schemaVersion: store.schemaVersion }),
};

const port = process.parentPort;
port.on('message', (event: { data: CoreRequestMessage }) => {
  const msg = event.data;
  if (msg?.kind !== 'request') return;
  let reply: CoreResponseMessage;
  try {
    if (!isCoreMethod(msg.method)) throw new Error(`Unknown method: ${String(msg.method)}`);
    const handler = handlers[msg.method] as (p: unknown) => unknown;
    reply = { kind: 'response', id: msg.id, ok: true, result: handler(msg.params) };
  } catch (err) {
    reply = { kind: 'response', id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  port.postMessage(reply);
});

process.on('exit', () => store.close());
port.postMessage({ kind: 'ready' });
