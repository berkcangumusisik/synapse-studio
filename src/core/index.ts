// Core utility process: owns the local database, agent processes and git operations.
// It has no window and opens no network port. The main process forwards allowlisted requests over parentPort.
import { basename } from 'node:path';
import type { AnyCoreMethods, CoreEventTopic, CoreRequestMessage, CoreResponseMessage, Preferences } from '@shared/types';
import { Store } from './db';
import { AgentManager } from './agents/manager';
import { TaskEngine } from './tasks';
import { createGit, currentBranch, detectTestCommand, repositoryRoot } from './git';
import { ProjectIndex } from './project-index';
import { MemoryStore } from './memory';

const dbPath = process.env.SYNAPSE_DB_PATH;
if (!dbPath) throw new Error('SYNAPSE_DB_PATH is required');

const port = process.parentPort;
const emit = (topic: CoreEventTopic, payload: unknown) => port.postMessage({ kind: 'event', topic, payload });

const store = new Store(dbPath);
const agents = new AgentManager(store, emit);
const git = createGit(() => agents.env());
const locale = () => store.getPreferences().locale ?? 'en';
const projectIndex = new ProjectIndex(store.db, git, (status) => emit('index', status));
const memory = new MemoryStore(store.db, (repoId, path) => projectIndex.hashOf(repoId, path));
const engine = new TaskEngine(store, agents, git, emit, locale, {}, {
  suggestFiles: (task, repos) => projectIndex.search(task.prompt, repos, 6).map((h) => ({ repo: h.repo, path: h.path })),
  memories: (task) => memory.forTask(task.repoIds).map((m) => ({ id: m.id, kind: m.kind, text: m.text })),
  taskFinished: (task, info) => {
    // Re-index the changed repositories first so the summary's source hashes match the files.
    void Promise.all(task.repoIds.map((id) => store.getRepository(id)).filter((r) => r !== undefined).map((r) => projectIndex.update(r!))).then(() => {
      memory.recordTaskSummary(task, info, locale());
      emit('memory', memory.list());
    });
  },
});
engine.recoverAfterRestart();
const ready = agents.refresh().catch(() => agents.list());
for (const repo of store.listRepositories()) void projectIndex.update(repo).catch(() => undefined);

type Handlers = { [M in keyof AnyCoreMethods]: (params: AnyCoreMethods[M]['params']) => AnyCoreMethods[M]['result'] | Promise<AnyCoreMethods[M]['result']> };

const handlers: Handlers = {
  'prefs.get': () => store.getPreferences(),
  'prefs.set': (patch) => store.setPreferences(patch as Partial<Preferences>),
  'core.info': () => ({ sqliteVersion: store.sqliteVersion, schemaVersion: store.schemaVersion }),
  'agents.status': async () => {
    await ready;
    return { agents: agents.list(), limits: agents.limits() };
  },
  'agents.refresh': async () => ({ agents: await agents.refresh(), limits: agents.limits() }),
  'repos.list': () => store.listRepositories(),
  'repos.add': async ({ path }) => {
    const root = await repositoryRoot(git, path);
    if (!root) throw new Error('not_a_repository');
    const base = (await currentBranch(git, root)) ?? 'main';
    const repo = store.addRepository({ path: root, name: basename(root), baseBranch: base, testCommand: detectTestCommand(root) });
    void projectIndex.update(repo).catch(() => undefined);
    return repo;
  },
  'repos.update': ({ id, ...patch }) => store.updateRepository(id, patch) ?? null,
  'repos.remove': ({ id }) => {
    store.removeRepository(id);
    projectIndex.remove(id);
    return null;
  },
  'tasks.list': () => store.listTasks(),
  'tasks.events': ({ taskId }) => store.listEvents(taskId),
  'tasks.create': (input) => engine.create(input),
  'tasks.startPlanning': ({ taskId }) => (engine.startPlanning(taskId), null),
  'tasks.revise': ({ taskId, feedback }) => (engine.revise(taskId, feedback), null),
  'tasks.planOnly': ({ taskId }) => (engine.planOnly(taskId), null),
  // Awaits preflight and branch setup only; implementation continues in the background.
  'tasks.approve': async ({ taskId }) => (await engine.approve(taskId), null),
  'tasks.cancel': ({ taskId }) => (engine.cancel(taskId), null),
  'tasks.acceptFindings': ({ taskId }) => (engine.acceptFindings(taskId), null),
  'tasks.diff': ({ taskId }) => engine.diffs(taskId),
  'tasks.resume': async ({ taskId }) => (await engine.resume(taskId), null),
  'index.status': () => store.listRepositories().map((r) => projectIndex.status(r.id)),
  'index.update': ({ repoId }) => {
    const repo = store.getRepository(repoId);
    if (!repo) throw new Error('repository_not_found');
    return projectIndex.update(repo);
  },
  'index.search': ({ query }) => projectIndex.search(query, store.listRepositories(), 30),
  'memory.list': () => memory.list(),
  'memory.create': (input) => notifyMemory(memory.create(input)),
  'memory.update': ({ id, ...patch }) => notifyMemory(memory.update(id, patch) ?? null),
  'memory.confirm': ({ id }) => notifyMemory(memory.confirm(id) ?? null),
  'memory.delete': ({ id }) => (memory.delete(id), notifyMemory(null)),
  'memory.export': () => memory.exportJson(),
};

function notifyMemory<T>(value: T): T {
  emit('memory', memory.list());
  return value;
}

port.on('message', async (event: { data: CoreRequestMessage }) => {
  const msg = event.data;
  if (msg?.kind !== 'request') return;
  let reply: CoreResponseMessage;
  try {
    const handler = handlers[msg.method] as ((p: unknown) => unknown) | undefined;
    if (!handler) throw new Error(`Unknown method: ${String(msg.method)}`);
    reply = { kind: 'response', id: msg.id, ok: true, result: await handler(msg.params) };
  } catch (err) {
    reply = { kind: 'response', id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  port.postMessage(reply);
});

process.on('exit', () => store.close());
port.postMessage({ kind: 'ready' });
