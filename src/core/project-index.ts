// Local project index: file list from git (ignore rules respected), secrets and binaries excluded,
// content in SQLite FTS5, incremental by size + mtime + hash. Runs in small chunks so the core stays responsive.
import { createHash } from 'node:crypto';
import { openSync, readSync, closeSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { IndexStatus, SearchHit } from '@shared/project';
import type { Repository } from '@shared/tasks';
import type { GitRunner } from './git';

const MAX_BYTES = 512 * 1024;
const CHUNK = 40;

/** Never indexed, even when git does not ignore them. */
export const SECRET_PATTERN =
  /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|pfx|jks|keystore|kdbx)|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|credentials(\.json)?|secrets?\.(json|ya?ml|toml)|.*\.secret)$/i;
const SKIP_DIRS = /(^|\/)(node_modules|\.git|dist|build|out|coverage|\.next|\.nuxt|vendor|Pods|DerivedData|\.gradle|target)\//;

export function isIndexable(path: string): boolean {
  return !SECRET_PATTERN.test(path) && !SKIP_DIRS.test(path);
}

function looksBinary(file: string): boolean {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(8000);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).includes(0);
  } finally {
    closeSync(fd);
  }
}

const tick = () => new Promise<void>((r) => setImmediate(r));

export class ProjectIndex {
  private running = new Map<string, Promise<IndexStatus>>();

  constructor(
    private db: DatabaseSync,
    private git: GitRunner,
    private onStatus: (status: IndexStatus) => void = () => {},
  ) {}

  status(repoId: string): IndexStatus {
    const row = this.db.prepare('SELECT * FROM index_state WHERE repo_id = ?').get(repoId) as
      | { repo_id: string; status: IndexStatus['status']; files: number; skipped: number; updated_at: string }
      | undefined;
    return row
      ? { repoId, status: row.status, files: row.files, skipped: row.skipped, updatedAt: row.updated_at }
      : { repoId, status: 'none', files: 0, skipped: 0, updatedAt: null };
  }

  private setStatus(status: IndexStatus) {
    this.db
      .prepare(
        `INSERT INTO index_state (repo_id, status, files, skipped, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(repo_id) DO UPDATE SET status = excluded.status, files = excluded.files, skipped = excluded.skipped, updated_at = excluded.updated_at`,
      )
      .run(status.repoId, status.status, status.files, status.skipped, status.updatedAt ?? new Date().toISOString());
    this.onStatus(status);
  }

  /** Incremental: only new or changed files are read; deleted files are removed. */
  update(repo: Repository): Promise<IndexStatus> {
    const existing = this.running.get(repo.id);
    if (existing) return existing;
    const job = this.run(repo).finally(() => this.running.delete(repo.id));
    this.running.set(repo.id, job);
    return job;
  }

  private async run(repo: Repository): Promise<IndexStatus> {
    const previous = this.status(repo.id);
    this.setStatus({ ...previous, status: 'indexing', updatedAt: new Date().toISOString() });
    const listed = await this.git(['ls-files', '-co', '--exclude-standard', '-z'], repo.path);
    if (listed.code !== 0) {
      const failed: IndexStatus = { ...previous, status: 'error', updatedAt: new Date().toISOString() };
      this.setStatus(failed);
      return failed;
    }
    const paths = [...new Set(listed.stdout.split('\0').filter(Boolean))];
    const known = new Map(
      (this.db.prepare('SELECT path, size, mtime, hash FROM index_files WHERE repo_id = ?').all(repo.id) as { path: string; size: number; mtime: number; hash: string }[]).map((r) => [r.path, r]),
    );
    const upsertFile = this.db.prepare(
      'INSERT INTO index_files (repo_id, path, size, mtime, hash) VALUES (?, ?, ?, ?, ?) ON CONFLICT(repo_id, path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, hash = excluded.hash',
    );
    const deleteFts = this.db.prepare('DELETE FROM index_fts WHERE repo_id = ? AND path = ?');
    const insertFts = this.db.prepare('INSERT INTO index_fts (repo_id, path, content) VALUES (?, ?, ?)');
    const deleteFile = this.db.prepare('DELETE FROM index_files WHERE repo_id = ? AND path = ?');

    let indexed = 0;
    let skipped = 0;
    const seen = new Set<string>();
    for (let i = 0; i < paths.length; i += CHUNK) {
      this.db.exec('BEGIN');
      try {
        for (const path of paths.slice(i, i + CHUNK)) {
          if (!isIndexable(path)) {
            skipped++;
            continue;
          }
          const abs = join(repo.path, path);
          let stat;
          try {
            stat = statSync(abs);
          } catch {
            continue; // listed but deleted meanwhile
          }
          if (!stat.isFile() || stat.size > MAX_BYTES) {
            skipped++;
            continue;
          }
          seen.add(path);
          const prev = known.get(path);
          if (prev && prev.size === stat.size && prev.mtime === stat.mtimeMs) {
            indexed++;
            continue;
          }
          if (looksBinary(abs)) {
            skipped++;
            seen.delete(path);
            continue;
          }
          const content = readFileSync(abs, 'utf8');
          const hash = createHash('sha256').update(content).digest('hex');
          upsertFile.run(repo.id, path, stat.size, stat.mtimeMs, hash);
          if (!prev || prev.hash !== hash) {
            deleteFts.run(repo.id, path);
            insertFts.run(repo.id, path, content);
          }
          indexed++;
        }
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
      await tick();
    }
    this.db.exec('BEGIN');
    for (const path of known.keys()) {
      if (!seen.has(path)) {
        deleteFile.run(repo.id, path);
        deleteFts.run(repo.id, path);
      }
    }
    this.db.exec('COMMIT');
    const done: IndexStatus = { repoId: repo.id, status: 'ready', files: indexed, skipped, updatedAt: new Date().toISOString() };
    this.setStatus(done);
    return done;
  }

  remove(repoId: string): void {
    this.db.prepare('DELETE FROM index_files WHERE repo_id = ?').run(repoId);
    this.db.prepare('DELETE FROM index_fts WHERE repo_id = ?').run(repoId);
    this.db.prepare('DELETE FROM index_state WHERE repo_id = ?').run(repoId);
  }

  /** Full-text and path search. Words are matched as prefixes; any word may match. */
  search(query: string, repos: Repository[], limit = 20): SearchHit[] {
    const words = tokens(query);
    if (words.length === 0 || repos.length === 0) return [];
    const match = words.map((w) => `"${w.replace(/"/g, '')}"*`).join(' OR ');
    const names = new Map(repos.map((r) => [r.id, r.name]));
    const placeholders = repos.map(() => '?').join(',');
    try {
      const rows = this.db
        .prepare(
          `SELECT repo_id, path, snippet(index_fts, 2, '[', ']', '…', 12) AS snippet, bm25(index_fts, 0, 4, 1) AS rank
           FROM index_fts WHERE index_fts MATCH ? AND repo_id IN (${placeholders}) ORDER BY rank LIMIT ?`,
        )
        .all(match, ...repos.map((r) => r.id), limit) as { repo_id: string; path: string; snippet: string; rank: number }[];
      return rows.map((r) => ({ repoId: r.repo_id, repo: names.get(r.repo_id) ?? '', path: r.path, snippet: r.snippet }));
    } catch {
      return [];
    }
  }

  /** Current content hash of an indexed file, or null. Used to flag stale memory. */
  hashOf(repoId: string, path: string): string | null {
    const row = this.db.prepare('SELECT hash FROM index_files WHERE repo_id = ? AND path = ?').get(repoId, path) as { hash: string } | undefined;
    return row?.hash ?? null;
  }
}

const STOPWORDS = new Set(
  'the and for with that this from into add bir ve ile için bu şu da de ki mi gibi olan olarak ekle yap'.split(' '),
);

export function tokens(text: string): string[] {
  return [
    ...new Set(
      text
        .toLocaleLowerCase('tr')
        .split(/[^\p{L}\p{N}_]+/u)
        .filter((w) => w.length >= 3 && !STOPWORDS.has(w)),
    ),
  ].slice(0, 12);
}
