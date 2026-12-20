// Local SQLite store. Uses Node's built-in `node:sqlite` (bundled with Electron's Node), so the app
// needs no native module rebuild. FTS5 is available for the M3 index.
import { DatabaseSync } from 'node:sqlite';
import type { Preferences, TaskSummary, TaskStatus } from '@shared/types';
import { DEFAULT_PREFERENCES, LOCALES } from '@shared/types';

const MIGRATIONS: string[] = [
  `CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE tasks (
     id TEXT PRIMARY KEY,
     title TEXT NOT NULL,
     status TEXT NOT NULL,
     created_at TEXT NOT NULL,
     fixture INTEGER NOT NULL DEFAULT 0
   );`,
];

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  get schemaVersion(): number {
    const row = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    return row.user_version;
  }

  get sqliteVersion(): string {
    return (this.db.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v;
  }

  private migrate(): void {
    for (let v = this.schemaVersion; v < MIGRATIONS.length; v++) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(MIGRATIONS[v]!);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }
  }

  getPreferences(): Preferences {
    const rows = this.db.prepare('SELECT key, value FROM preferences').all() as { key: string; value: string }[];
    const stored = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value) as unknown]));
    return sanitizePreferences({ ...DEFAULT_PREFERENCES, ...stored });
  }

  setPreferences(patch: Partial<Preferences>): Preferences {
    const next = sanitizePreferences({ ...this.getPreferences(), ...patch });
    const upsert = this.db.prepare(
      'INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    this.db.exec('BEGIN');
    try {
      for (const key of Object.keys(patch) as (keyof Preferences)[]) {
        if (key in DEFAULT_PREFERENCES) upsert.run(key, JSON.stringify(next[key]));
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return next;
  }

  listTasks(): TaskSummary[] {
    const rows = this.db
      .prepare('SELECT id, title, status, created_at, fixture FROM tasks ORDER BY created_at DESC')
      .all() as { id: string; title: string; status: TaskStatus; created_at: string; fixture: number }[];
    return rows.map((r) => ({ id: r.id, title: r.title, status: r.status, createdAt: r.created_at, fixture: r.fixture === 1 }));
  }

  /** Test fixture only: a plan awaiting approval, so the language-switch acceptance test has one to watch. */
  seedFixtureTask(): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO tasks (id, title, status, created_at, fixture)
         VALUES ('fixture-plan-1', 'Etkinlik listesine filtre ekle', 'awaiting_approval', ?, 1)`,
      )
      .run(new Date().toISOString());
  }

  close(): void {
    this.db.close();
  }
}

/** Drops unknown keys and invalid values so a damaged row can never break startup. */
export function sanitizePreferences(input: Record<string, unknown>): Preferences {
  const pick = <T>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  return {
    locale: pick(input.locale, [...LOCALES, null], DEFAULT_PREFERENCES.locale),
    responseLanguage: pick(input.responseLanguage, ['follow', ...LOCALES] as const, DEFAULT_PREFERENCES.responseLanguage),
    theme: pick(input.theme, ['system', 'light', 'dark'] as const, DEFAULT_PREFERENCES.theme),
    motion: pick(input.motion, ['system', 'reduce'] as const, DEFAULT_PREFERENCES.motion),
  };
}
