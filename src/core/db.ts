// Local SQLite store. Uses Node's built-in `node:sqlite` (bundled with Electron's Node), so the app
// needs no native module rebuild. FTS5 is available for the M3 index.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { Preferences } from '@shared/types';
import { DARK_THEMES, DEFAULT_PREFERENCES, LOCALES } from '@shared/types';
import type { Repository, Task, TaskEvent, TaskEventData, TaskState } from '@shared/tasks';
import type { AgentId, ProviderLimits } from '@shared/agents';
import { DEFAULT_MODE, type TaskMode } from '@shared/modes';

const MIGRATIONS: string[] = [
  `CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE tasks (
     id TEXT PRIMARY KEY,
     title TEXT NOT NULL,
     status TEXT NOT NULL,
     created_at TEXT NOT NULL,
     fixture INTEGER NOT NULL DEFAULT 0
   );`,
  `ALTER TABLE tasks ADD COLUMN prompt TEXT NOT NULL DEFAULT '';
   ALTER TABLE tasks ADD COLUMN repo_ids TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE tasks ADD COLUMN branch TEXT;
   ALTER TABLE tasks ADD COLUMN response_language TEXT NOT NULL DEFAULT 'follow';
   ALTER TABLE tasks ADD COLUMN review_round INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE tasks ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
   ALTER TABLE tasks ADD COLUMN plan TEXT;
   ALTER TABLE tasks ADD COLUMN claude_session TEXT;
   ALTER TABLE tasks ADD COLUMN base_commits TEXT NOT NULL DEFAULT '{}';
   CREATE TABLE repositories (
     id TEXT PRIMARY KEY,
     path TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL,
     base_branch TEXT NOT NULL,
     test_command TEXT,
     added_at TEXT NOT NULL
   );
   CREATE TABLE task_events (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     at TEXT NOT NULL,
     data TEXT NOT NULL
   );
   CREATE INDEX task_events_by_task ON task_events(task_id, id);
   CREATE TABLE provider_limits (provider TEXT PRIMARY KEY, data TEXT NOT NULL);`,
  `ALTER TABLE tasks ADD COLUMN workstreams TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE tasks ADD COLUMN interrupted_phase TEXT;
   CREATE TABLE memories (
     id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     repo_id TEXT,
     task_id TEXT,
     text TEXT NOT NULL,
     sources TEXT NOT NULL DEFAULT '[]',
     pinned INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE index_files (
     repo_id TEXT NOT NULL,
     path TEXT NOT NULL,
     size INTEGER NOT NULL,
     mtime REAL NOT NULL,
     hash TEXT NOT NULL,
     PRIMARY KEY (repo_id, path)
   );
   CREATE VIRTUAL TABLE index_fts USING fts5(repo_id UNINDEXED, path, content, tokenize = 'unicode61 remove_diacritics 2');
   CREATE TABLE index_state (repo_id TEXT PRIMARY KEY, status TEXT NOT NULL, files INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);`,
  `ALTER TABLE repositories ADD COLUMN dev_command TEXT;
   CREATE TABLE prototypes (
     id TEXT PRIMARY KEY,
     brief TEXT NOT NULL,
     device TEXT NOT NULL,
     locale TEXT NOT NULL,
     repo_id TEXT,
     status TEXT NOT NULL,
     variants TEXT NOT NULL,
     chosen TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );`,
  `ALTER TABLE tasks ADD COLUMN mode TEXT NOT NULL DEFAULT '{}';
   ALTER TABLE tasks ADD COLUMN alt_plans TEXT NOT NULL DEFAULT '[]';
   CREATE TABLE visual_baselines (key TEXT PRIMARY KEY, png BLOB NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, created_at TEXT NOT NULL);`,
  // Files as they were before a chat message changed them. before NULL: the file did not exist.
  `CREATE TABLE checkpoints (
     task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     event_id INTEGER NOT NULL,
     path TEXT NOT NULL,
     before BLOB,
     after_hash TEXT,
     PRIMARY KEY (task_id, event_id, path)
   );`,
];

interface TaskRow {
  id: string;
  title: string;
  status: TaskState;
  created_at: string;
  updated_at: string;
  fixture: number;
  prompt: string;
  repo_ids: string;
  branch: string | null;
  response_language: string;
  review_round: number;
  plan: string | null;
  claude_session: string | null;
  base_commits: string;
  workstreams: string;
  interrupted_phase: string | null;
  mode: string;
  alt_plans: string;
}

export interface TaskRecord extends Task {
  plan: string | null;
  claudeSession: string | null;
  baseCommits: Record<string, string>;
}

const toTask = (r: TaskRow): TaskRecord => ({
  id: r.id,
  title: r.title,
  prompt: r.prompt,
  state: r.status,
  repoIds: JSON.parse(r.repo_ids) as string[],
  branch: r.branch,
  responseLanguage: (['follow', ...LOCALES] as string[]).includes(r.response_language) ? (r.response_language as Task['responseLanguage']) : 'follow',
  reviewRound: r.review_round,
  createdAt: r.created_at,
  updatedAt: r.updated_at || r.created_at,
  fixture: r.fixture === 1,
  plan: r.plan,
  claudeSession: r.claude_session,
  baseCommits: JSON.parse(r.base_commits || '{}') as Record<string, string>,
  workstreams: JSON.parse(r.workstreams || '[]') as Task['workstreams'],
  interruptedPhase: (r.interrupted_phase as Task['interruptedPhase']) ?? null,
  mode: { ...DEFAULT_MODE, ...(JSON.parse(r.mode || '{}') as Partial<TaskMode>) },
  altPlans: JSON.parse(r.alt_plans || '[]') as Task['altPlans'],
});

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  get schemaVersion(): number {
    return (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  }

  get sqliteVersion(): string {
    return (this.db.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v;
  }

  private migrate(): void {
    for (let v = this.schemaVersion; v < MIGRATIONS.length; v++) {
      this.transaction(() => {
        this.db.exec(MIGRATIONS[v]!);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
      });
    }
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // Preferences

  getPreferences(): Preferences {
    const rows = this.db.prepare('SELECT key, value FROM preferences').all() as { key: string; value: string }[];
    const stored = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value) as unknown]));
    return sanitizePreferences({ ...DEFAULT_PREFERENCES, ...stored });
  }

  setPreferences(patch: Partial<Preferences>): Preferences {
    const next = sanitizePreferences({ ...this.getPreferences(), ...patch });
    const upsert = this.db.prepare('INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    this.transaction(() => {
      for (const key of Object.keys(patch) as (keyof Preferences)[]) {
        if (key in DEFAULT_PREFERENCES) upsert.run(key, JSON.stringify(next[key]));
      }
    });
    return next;
  }

  // Repositories

  listRepositories(): Repository[] {
    const rows = this.db.prepare('SELECT * FROM repositories ORDER BY added_at').all() as {
      id: string;
      path: string;
      name: string;
      base_branch: string;
      test_command: string | null;
      dev_command: string | null;
      added_at: string;
    }[];
    return rows.map((r) => ({ id: r.id, path: r.path, name: r.name, baseBranch: r.base_branch, testCommand: r.test_command, devCommand: r.dev_command ?? null, addedAt: r.added_at }));
  }

  getRepository(id: string): Repository | undefined {
    return this.listRepositories().find((r) => r.id === id);
  }

  addRepository(repo: Omit<Repository, 'id' | 'addedAt' | 'devCommand'> & { devCommand?: string | null }): Repository {
    const existing = this.listRepositories().find((r) => r.path === repo.path);
    if (existing) return existing;
    const record: Repository = { ...repo, devCommand: repo.devCommand ?? null, id: randomUUID(), addedAt: new Date().toISOString() };
    this.db
      .prepare('INSERT INTO repositories (id, path, name, base_branch, test_command, dev_command, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(record.id, record.path, record.name, record.baseBranch, record.testCommand, record.devCommand, record.addedAt);
    return record;
  }

  updateRepository(id: string, patch: { baseBranch?: string; testCommand?: string | null; devCommand?: string | null }): Repository | undefined {
    const repo = this.getRepository(id);
    if (!repo) return undefined;
    const next = { ...repo, ...patch };
    this.db.prepare('UPDATE repositories SET base_branch = ?, test_command = ?, dev_command = ? WHERE id = ?').run(next.baseBranch, next.testCommand, next.devCommand, id);
    return next;
  }

  removeRepository(id: string): void {
    this.db.prepare('DELETE FROM repositories WHERE id = ?').run(id);
  }

  // Tasks

  listTasks(): TaskRecord[] {
    return (this.db.prepare('SELECT * FROM tasks ORDER BY created_at DESC').all() as unknown as TaskRow[]).map(toTask);
  }

  getTask(id: string): TaskRecord | undefined {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as unknown as TaskRow | undefined;
    return row ? toTask(row) : undefined;
  }

  createTask(input: { title: string; prompt: string; repoIds: string[]; responseLanguage: string; mode?: TaskMode }): TaskRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO tasks (id, title, status, created_at, updated_at, prompt, repo_ids, response_language, mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.title, 'draft', now, now, input.prompt, JSON.stringify(input.repoIds), input.responseLanguage, JSON.stringify(input.mode ?? DEFAULT_MODE));
    return this.getTask(id)!;
  }

  updateTask(
    id: string,
    patch: Partial<{
      state: TaskState;
      branch: string | null;
      reviewRound: number;
      plan: string | null;
      claudeSession: string | null;
      baseCommits: Record<string, string>;
      workstreams: Task['workstreams'];
      interruptedPhase: Task['interruptedPhase'];
      altPlans: Task['altPlans'];
      mode: TaskMode;
    }>,
  ): TaskRecord {
    const columns: Record<string, string> = {
      state: 'status',
      branch: 'branch',
      reviewRound: 'review_round',
      plan: 'plan',
      claudeSession: 'claude_session',
      baseCommits: 'base_commits',
      workstreams: 'workstreams',
      interruptedPhase: 'interrupted_phase',
      altPlans: 'alt_plans',
      mode: 'mode',
    };
    const sets: string[] = ['updated_at = ?'];
    const values: (string | number | null)[] = [new Date().toISOString()];
    for (const [key, value] of Object.entries(patch)) {
      const column = columns[key];
      if (!column || value === undefined) continue;
      sets.push(`${column} = ?`);
      values.push(['baseCommits', 'workstreams', 'altPlans', 'mode'].includes(key) ? JSON.stringify(value) : (value as string | number | null));
    }
    this.db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
    return this.getTask(id)!;
  }

  // Task events

  addEvent(taskId: string, data: TaskEventData): TaskEvent {
    const at = new Date().toISOString();
    const result = this.db.prepare('INSERT INTO task_events (task_id, at, data) VALUES (?, ?, ?)').run(taskId, at, JSON.stringify(data));
    return { id: Number(result.lastInsertRowid), taskId, at, data };
  }

  listEvents(taskId: string): TaskEvent[] {
    const rows = this.db.prepare('SELECT id, task_id, at, data FROM task_events WHERE task_id = ? ORDER BY id').all(taskId) as { id: number; task_id: string; at: string; data: string }[];
    return rows.map((r) => ({ id: r.id, taskId: r.task_id, at: r.at, data: JSON.parse(r.data) as TaskEventData }));
  }

  // Checkpoints

  /** Keeps the first version seen in a turn; later edits in the same turn only move the expected result. */
  addCheckpoint(taskId: string, eventId: number, path: string, before: Buffer | null, afterHash: string | null): void {
    this.db
      .prepare('INSERT INTO checkpoints (task_id, event_id, path, before, after_hash) VALUES (?, ?, ?, ?, ?) ON CONFLICT(task_id, event_id, path) DO UPDATE SET after_hash = excluded.after_hash')
      .run(taskId, eventId, path, before, afterHash);
  }

  setCheckpointResult(taskId: string, eventId: number, path: string, afterHash: string | null): void {
    this.db.prepare('UPDATE checkpoints SET after_hash = ? WHERE task_id = ? AND event_id = ? AND path = ?').run(afterHash, taskId, eventId, path);
  }

  /** Checkpoints of a message and everything after it, oldest first. */
  checkpointsFrom(taskId: string, eventId: number): { eventId: number; path: string; before: Buffer | null; afterHash: string | null }[] {
    const rows = this.db.prepare('SELECT event_id, path, before, after_hash FROM checkpoints WHERE task_id = ? AND event_id >= ? ORDER BY event_id').all(taskId, eventId) as { event_id: number; path: string; before: Uint8Array | null; after_hash: string | null }[];
    return rows.map((r) => ({ eventId: r.event_id, path: r.path, before: r.before ? Buffer.from(r.before) : null, afterHash: r.after_hash }));
  }

  removeCheckpoints(taskId: string, eventId: number, path: string): void {
    this.db.prepare('DELETE FROM checkpoints WHERE task_id = ? AND event_id >= ? AND path = ?').run(taskId, eventId, path);
  }

  // Provider limits (last values reported by the providers)

  getLimits(): Partial<Record<AgentId, ProviderLimits>> {
    const rows = this.db.prepare('SELECT provider, data FROM provider_limits').all() as { provider: AgentId; data: string }[];
    return Object.fromEntries(rows.map((r) => [r.provider, JSON.parse(r.data) as ProviderLimits]));
  }

  setLimits(limits: ProviderLimits): void {
    this.db.prepare('INSERT INTO provider_limits (provider, data) VALUES (?, ?) ON CONFLICT(provider) DO UPDATE SET data = excluded.data').run(limits.provider, JSON.stringify(limits));
  }

  close(): void {
    this.db.close();
  }
}

/** Drops unknown keys and invalid values so a damaged row can never break startup. */
export function sanitizePreferences(input: Record<string, unknown>): Preferences {
  const pick = <T>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
  return {
    locale: pick(input.locale, [...LOCALES, null], DEFAULT_PREFERENCES.locale),
    responseLanguage: pick(input.responseLanguage, ['follow', ...LOCALES] as const, DEFAULT_PREFERENCES.responseLanguage),
    theme: pick(input.theme, ['system', 'light', 'dark'] as const, DEFAULT_PREFERENCES.theme),
    darkTheme: pick(input.darkTheme, DARK_THEMES, DEFAULT_PREFERENCES.darkTheme),
    motion: pick(input.motion, ['system', 'reduce'] as const, DEFAULT_PREFERENCES.motion),
  };
}
