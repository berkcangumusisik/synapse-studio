// Core utility process: owns the local database, agent processes and git operations.
// It has no window and opens no network port. The main process forwards allowlisted requests over parentPort.
import { basename, dirname, join } from 'node:path';
import type { AnyCoreMethods, CoreEventTopic, CoreRequestMessage, CoreResponseMessage, Preferences } from '@shared/types';
import { Store } from './db';
import { AgentManager } from './agents/manager';
import { TaskEngine } from './tasks';
import { Chats, TASK_WRITING } from './chat';
import { createGit, currentBranch, detectDevCommand, detectTestCommand, repositoryRoot } from './git';
import { DevServers, detectLocales } from './dev-servers';
import { Prototypes } from './prototypes';
import { audit } from './l10n-audit';
import { buildProjectMap } from './project-map';
import type { ExportItem, ExportSection } from '@shared/export';
import { ProjectIndex, SECRET_PATTERN } from './project-index';
import { listDir, readText, writeText } from './files';
import { MemoryStore } from './memory';
import { searchText } from './text-search';
import { detectMobile } from './mobile';
import { AppErrors } from './app-errors';
import { Attachments } from './attachments';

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
  l10nSummary: async (repos) => {
    const lines: string[] = [];
    for (const repo of repos) {
      const listed = await git(['ls-files', '-co', '--exclude-standard', '-z'], repo.path);
      const report = audit(repo.path, listed.stdout.split('\0').filter(Boolean));
      lines.push(`${repo.name}: ${Object.entries(report.counts).map(([k, n]) => `${k} ${n}`).join(', ') || 'no issues'}`);
      for (const i of report.issues.filter((x) => x.severity !== 'nit').slice(0, 40)) lines.push(`- [${i.kind}] ${i.file}${i.line ? `:${i.line}` : ''} ${i.locale ?? ''} ${i.key ?? ''} ${i.message}`.trim());
    }
    return lines.join('\n');
  },
  taskFinished: (task, info) => {
    // Re-index the changed repositories first so the summary's source hashes match the files.
    void Promise.all(task.repoIds.map((id) => store.getRepository(id)).filter((r) => r !== undefined).map((r) => projectIndex.update(r!))).then(() => {
      memory.recordTaskSummary(task, info, locale());
      emit('memory', memory.list());
    });
  },
});
engine.recoverAfterRestart();
const attachments = new Attachments(join(dirname(dbPath), 'attachments'));
const chats = new Chats(store, agents, git, emit, () => engine.replyLanguage(), { review: (task) => engine.reviewChat(task), stopReview: (id) => engine.stopChatReview(id), saveImage: (image) => attachments.save(image) });
chats.recoverAfterRestart();
const devServers = new DevServers(() => agents.env(), (status) => emit('servers', status));
const appErrors = new AppErrors((status) => emit('app_errors', status));
function repoOrThrow(id: string) {
  const repo = store.getRepository(id);
  if (!repo) throw new Error('unknown_repository');
  return repo;
}

const prototypes = new Prototypes(store.db, join(dirname(dbPath), 'prototypes'), agents, (id) => store.getRepository(id), (topic, payload) => emit(topic, payload), locale);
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
    const repo = store.addRepository({ path: root, name: basename(root), baseBranch: base, testCommand: detectTestCommand(root), devCommand: detectDevCommand(root) });
    void projectIndex.update(repo).catch(() => undefined);
    return repo;
  },
  'repos.update': ({ id, ...patch }) => store.updateRepository(id, patch) ?? null,
  'files.list': async ({ repoId, path }) => listDir(repoOrThrow(repoId).path, path),
  'files.write': async ({ repoId, path, text, baseHash }) => {
    const repo = repoOrThrow(repoId);
    // A save while agents write here would look like an outside edit and pause their task.
    const busy = store.listTasks().find((task) => TASK_WRITING.includes(task.state) && task.repoIds.includes(repoId));
    if (busy) return { ok: false, reason: 'repo_busy', detail: busy.title };
    return writeText(repo.path, String(path), String(text), String(baseHash));
  },
  'files.paths': async ({ repoId }) => {
    const listed = await git(['ls-files', '-co', '--exclude-standard', '-z'], repoOrThrow(repoId).path);
    return listed.stdout.split('\0').filter((p) => p && !SECRET_PATTERN.test(p)).slice(0, 50_000);
  },
  'files.read': async ({ repoId, path }) => readText(repoOrThrow(repoId).path, path),
  'repos.remove': ({ id }) => {
    appErrors.stop(id);
    store.removeRepository(id);
    projectIndex.remove(id);
    return null;
  },
  'tasks.list': () => store.listTasks(),
  'tasks.events': ({ taskId }) => store.listEvents(taskId),
  // Actions that may call a model wait for the first agent check, so a fast click never races it.
  'tasks.create': async (input) => (await ready, engine.createWithContext(input)),
  'tasks.startPlanning': async ({ taskId }) => (await ready, engine.startPlanning(taskId), null),
  'tasks.revise': async ({ taskId, feedback }) => (await ready, engine.revise(taskId, feedback), null),
  'tasks.planOnly': ({ taskId }) => (engine.planOnly(taskId), null),
  // Awaits preflight and branch setup only; implementation continues in the background.
  'tasks.approve': async ({ taskId }) => (await ready, await engine.approve(taskId), null),
  'tasks.cancel': ({ taskId }) => (engine.cancel(taskId), null),
  'tasks.acceptFindings': ({ taskId }) => (engine.acceptFindings(taskId), null),
  'tasks.choosePlan': ({ taskId, agent }) => (engine.choosePlan(taskId, agent), null),
  'tasks.diff': ({ taskId }) => engine.diffs(taskId),
  'tasks.resume': async ({ taskId }) => (await ready, await engine.resume(taskId), null),
  'chat.start': async (input) => (await ready, chats.start(input)),
  'chat.send': async ({ taskId, text, image }) => (await ready, chats.send(taskId, text, image), null),
  'chat.image': ({ name }) => attachments.read(String(name)),
  'chat.stop': ({ taskId }) => (chats.stop(taskId), null),
  'chat.answer': ({ taskId, id, decision, feedback }) => (chats.answer(taskId, id, decision, feedback), null),
  'chat.options': ({ taskId, ...patch }) => (chats.setOptions(taskId, patch), null),
  'chat.proposal': ({ taskId, id }) => chats.proposal(taskId, id),
  'chat.rewind': ({ taskId, eventId }) => chats.rewind(taskId, Number(eventId)),
  'tasks.comment': async ({ taskId, text }) => (await ready, await engine.comment(taskId, String(text)), null),
  // Returns at once; the review arrives as an event.
  'chat.review': async ({ taskId }) => {
    await ready;
    void chats.review(taskId).catch(() => undefined);
    return null;
  },
  'index.status': () => store.listRepositories().map((r) => projectIndex.status(r.id)),
  'index.update': ({ repoId }) => {
    const repo = store.getRepository(repoId);
    if (!repo) throw new Error('repository_not_found');
    return projectIndex.update(repo);
  },
  'index.search': ({ query }) => projectIndex.search(query, store.listRepositories(), 30),
  'search.text': (query) => searchText(git, store.listRepositories(), query),
  'memory.list': () => memory.list(),
  'memory.create': (input) => notifyMemory(memory.create(input)),
  'memory.update': ({ id, ...patch }) => notifyMemory(memory.update(id, patch) ?? null),
  'memory.confirm': ({ id }) => notifyMemory(memory.confirm(id) ?? null),
  'memory.delete': ({ id }) => (memory.delete(id), notifyMemory(null)),
  'memory.export': () => memory.exportJson(),
  'servers.list': () => devServers.list(),
  'servers.start': ({ repoId }) => {
    const repo = store.getRepository(repoId);
    if (!repo) throw new Error('repository_not_found');
    return devServers.start(repo);
  },
  'servers.stop': ({ repoId }) => (devServers.stop(repoId), null),
  'project.map': async ({ repoId }) => {
    const repo = store.getRepository(repoId);
    if (!repo) throw new Error('repository_not_found');
    const listed = await git(['ls-files', '-co', '--exclude-standard', '-z'], repo.path);
    return buildProjectMap(repo.path, listed.stdout.split('\0').filter(Boolean));
  },
  'l10n.audit': async ({ repoId }) => {
    const repo = store.getRepository(repoId);
    if (!repo) throw new Error('repository_not_found');
    const listed = await git(['ls-files', '-co', '--exclude-standard', '-z'], repo.path);
    return audit(repo.path, listed.stdout.split('\0').filter(Boolean));
  },
  'errors.list': () => appErrors.list(),
  'errors.watch': async ({ repoId, device }) => {
    const repo = repoOrThrow(repoId);
    const app = await detectMobile(repo.path, repo.devCommand);
    if (!app?.metro) return null;
    return appErrors.watch({ repoId, root: repo.path, metro: app.metro, device: { kind: device.kind === 'android' ? 'android' : 'ios', name: String(device.name) } });
  },
  'errors.stop': ({ repoId }) => (appErrors.stop(repoId), null),
  'errors.dismiss': ({ repoId, id }) => (appErrors.dismiss(repoId, id), null),
  'mobile.detect': ({ repoId }) => {
    const repo = repoOrThrow(repoId);
    return detectMobile(repo.path, repo.devCommand);
  },
  'locales.detect': ({ repoId }) =>
    detectLocales((store.db.prepare('SELECT path FROM index_files WHERE repo_id = ?').all(repoId) as { path: string }[]).map((r) => r.path)),
  'prototypes.list': () => prototypes.list(),
  'prototypes.create': (input) => prototypes.create(input),
  'prototypes.generate': async ({ id }) => (await ready, prototypes.generate(id), null),
  'prototypes.regenerate': async ({ id, key, feedback }) => (await ready, prototypes.regenerate(id, key, feedback), null),
  'prototypes.combine': async ({ id, instructions }) => (await ready, prototypes.combine(id, instructions), null),
  'prototypes.note': ({ id, key, text }) => prototypes.note(id, key, text),
  'prototypes.choose': ({ id, key }) => prototypes.choose(id, key),
  'prototypes.stop': ({ id }) => (prototypes.stop(id), null),
  'prototypes.delete': ({ id }) => (prototypes.delete(id), null),
  'prototypes.entry': ({ id, key }) => prototypes.entry(id, key),
  'prototypes.root': () => prototypes.rootPath,
  'export.content': ({ items }) => exportContent(items),
};

/**
 * The allowlist: only these fields of the selected items ever reach an export. Notes, prompts, agent
 * messages, terminal output, usage, accounts, absolute paths and memory are never read here.
 */
async function exportContent(items: ExportItem[]): Promise<ExportSection[]> {
  const sections: ExportSection[] = [];
  for (const item of items) {
    if (item.kind === 'variant') {
      const set = prototypes.get(item.setId);
      const variant = set?.variants.find((v) => v.key === item.key && v.status === 'ready');
      const entry = set && variant ? prototypes.entry(set.id, variant.key) : null;
      if (set && variant && entry) sections.push({ type: 'variant', title: `${set.brief} · ${variant.key}`, direction: variant.combinedFrom ?? variant.direction, device: set.device, entry, protoLocale: set.locale });
      continue;
    }
    const task = store.getTask(item.taskId);
    if (!task) continue;
    const events = store.listEvents(task.id).map((e) => e.data);
    if (item.kind === 'task-plan' && task.plan) sections.push({ type: 'plan', title: task.title, text: task.plan.replace(/```synapse-workstreams[\s\S]*?```/g, '').trim() });
    if (item.kind === 'task-review') {
      const review = [...events].reverse().find((e) => e.kind === 'review');
      if (review?.kind === 'review') sections.push({ type: 'review', title: task.title, summary: review.summary, findings: review.findings });
    }
    if (item.kind === 'task-tests') {
      const results = events.filter((e) => e.kind === 'tests').map((e) => (e.kind === 'tests' ? { repo: e.repo, command: e.command, passed: e.command ? e.exitCode === 0 : null } : null)).filter((r): r is NonNullable<typeof r> => r !== null);
      if (results.length) sections.push({ type: 'tests', title: task.title, results });
    }
    if (item.kind === 'task-files') {
      // Paths relative to each repository; never the absolute location on this computer.
      const diffs = await engine.diffs(task.id);
      const files = diffs.flatMap((d) => d.files.map((f) => (diffs.length > 1 ? `${d.name}/${f}` : f)));
      if (files.length) sections.push({ type: 'files', title: task.title, files });
    }
  }
  return sections;
}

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

process.on('exit', () => {
  devServers.stopAll();
  store.close();
});
process.on('SIGTERM', () => {
  devServers.stopAll();
  process.exit(0);
});
port.postMessage({ kind: 'ready' });
