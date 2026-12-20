// Project memory: preferences, repository conventions, task decisions and summaries. Local only,
// editable, pinnable, deletable and exportable. Entries cite their source files and are flagged stale
// when those files change.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Memory, MemoryKind, MemorySource } from '@shared/project';
import { LOCALES, type Locale } from '@shared/types';

const KINDS: MemoryKind[] = ['preference', 'convention', 'decision', 'summary'];

interface Row {
  id: string;
  kind: MemoryKind;
  repo_id: string | null;
  task_id: string | null;
  text: string;
  sources: string;
  pinned: number;
  created_at: string;
  updated_at: string;
}

export class MemoryStore {
  constructor(
    private db: DatabaseSync,
    private currentHash: (repoId: string, path: string) => string | null,
  ) {}

  private toMemory(r: Row): Memory {
    const sources = JSON.parse(r.sources) as MemorySource[];
    return {
      id: r.id,
      kind: r.kind,
      repoId: r.repo_id,
      taskId: r.task_id,
      text: r.text,
      sources,
      pinned: r.pinned === 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      stale: sources.some((s) => s.hash !== null && this.currentHash(s.repoId, s.path) !== s.hash),
    };
  }

  list(): Memory[] {
    return (this.db.prepare('SELECT * FROM memories ORDER BY pinned DESC, updated_at DESC').all() as unknown as Row[]).map((r) => this.toMemory(r));
  }

  create(input: { kind: MemoryKind; text: string; repoId?: string | null; taskId?: string | null; sources?: MemorySource[]; pinned?: boolean }): Memory {
    if (!KINDS.includes(input.kind)) throw new Error('invalid_kind');
    const text = input.text.trim();
    if (!text) throw new Error('empty_memory');
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO memories (id, kind, repo_id, task_id, text, sources, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.kind, input.repoId ?? null, input.taskId ?? null, text.slice(0, 4000), JSON.stringify(input.sources ?? []), input.pinned ? 1 : 0, now, now);
    return this.get(id)!;
  }

  get(id: string): Memory | undefined {
    const row = this.db.prepare('SELECT * FROM memories WHERE id = ?').get(id) as unknown as Row | undefined;
    return row ? this.toMemory(row) : undefined;
  }

  update(id: string, patch: { text?: string; pinned?: boolean }): Memory | undefined {
    const current = this.get(id);
    if (!current) return undefined;
    const text = patch.text !== undefined ? patch.text.trim().slice(0, 4000) : current.text;
    if (!text) throw new Error('empty_memory');
    this.db
      .prepare('UPDATE memories SET text = ?, pinned = ?, updated_at = ? WHERE id = ?')
      .run(text, (patch.pinned ?? current.pinned) ? 1 : 0, new Date().toISOString(), id);
    return this.get(id);
  }

  /** Re-anchor a stale entry to the current file contents after the user checked it. */
  confirm(id: string): Memory | undefined {
    const current = this.get(id);
    if (!current) return undefined;
    const sources = current.sources.map((s) => ({ ...s, hash: this.currentHash(s.repoId, s.path) }));
    this.db.prepare('UPDATE memories SET sources = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(sources), new Date().toISOString(), id);
    return this.get(id);
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM memories WHERE id = ?').run(id);
  }

  /** What a new task in these repositories receives: pinned entries and repository conventions. */
  forTask(repoIds: string[]): Memory[] {
    return this.list().filter((m) => (m.pinned || m.kind === 'convention') && (m.repoId === null || repoIds.includes(m.repoId)) && !m.stale);
  }

  /** Plain JSON backup; contains only memory entries, nothing about accounts or providers. */
  exportJson(): string {
    return JSON.stringify({ format: 'synapse-memory', version: 1, exportedAt: new Date().toISOString(), memories: this.list().map(({ stale: _stale, ...m }) => m) }, null, 2);
  }

  /** Summary written by Synapse itself (no model call) when a task finishes. */
  recordTaskSummary(
    task: { id: string; title: string; repoIds: string[] },
    info: { files: { repoId: string; path: string }[]; reviewSummary: string; testsPassed: boolean | null },
    locale: Locale,
  ): Memory {
    const tr = locale === LOCALES[0];
    const files = info.files.map((f) => f.path).slice(0, 20);
    const tests = info.testsPassed === null ? (tr ? 'test komutu yok' : 'no test command') : info.testsPassed ? (tr ? 'testler geçti' : 'tests passed') : tr ? 'testler başarısız' : 'tests failed';
    const text = tr
      ? `Görev "${task.title}" tamamlandı. Değişen dosyalar: ${files.join(', ') || '—'}. Review: ${info.reviewSummary || '—'}. Sonuç: ${tests}.`
      : `Task "${task.title}" finished. Changed files: ${files.join(', ') || '—'}. Review: ${info.reviewSummary || '—'}. Result: ${tests}.`;
    return this.create({
      kind: 'summary',
      text,
      repoId: task.repoIds.length === 1 ? task.repoIds[0]! : null,
      taskId: task.id,
      sources: info.files.slice(0, 50).map((f) => ({ repoId: f.repoId, path: f.path, hash: this.currentHash(f.repoId, f.path) })),
    });
  }
}
