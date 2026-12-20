import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../../src/core/db';
import { createGit } from '../../src/core/git';
import { ProjectIndex, isIndexable, tokens } from '../../src/core/project-index';
import { MemoryStore } from '../../src/core/memory';
import { createRepo, git } from '../helpers/fixtures';

let dir: string;
let store: Store;
let repoPath: string;
const gitRun = createGit(() => ({ PATH: '/usr/bin:/bin', HOME: tmpdir() }));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'synapse-project-'));
  store = new Store(join(dir, 'db.sqlite'));
  repoPath = createRepo('index');
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
  rmSync(repoPath, { recursive: true, force: true });
});

describe('project index', () => {
  it('indexes text files only, never secrets, binaries, ignored or large files', async () => {
    mkdirSync(join(repoPath, 'src'));
    writeFileSync(join(repoPath, 'src/filter.ts'), 'export function etkinlikFiltresi() { return "İstanbul"; }\n');
    writeFileSync(join(repoPath, '.env'), 'SECRET_TOKEN=abc123\n');
    writeFileSync(join(repoPath, 'server.pem'), '-----BEGIN PRIVATE KEY-----\n');
    writeFileSync(join(repoPath, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]));
    writeFileSync(join(repoPath, 'big.txt'), 'x'.repeat(600 * 1024));
    writeFileSync(join(repoPath, '.gitignore'), 'ignored/\n');
    mkdirSync(join(repoPath, 'ignored'));
    writeFileSync(join(repoPath, 'ignored/notes.txt'), 'etkinlikFiltresi ignored');
    const repo = store.addRepository({ path: repoPath, name: 'index', baseBranch: 'main', testCommand: null });
    const index = new ProjectIndex(store.db, gitRun);
    const status = await index.update(repo);
    expect(status).toMatchObject({ status: 'ready', files: 4 }); // README, package.json, .gitignore, src/filter.ts
    expect(status.skipped).toBeGreaterThanOrEqual(4);

    const hits = index.search('etkinlikFiltresi', [repo]);
    expect(hits.map((h) => h.path)).toEqual(['src/filter.ts']);
    expect(index.search('SECRET_TOKEN', [repo])).toEqual([]);
    expect(index.search('PRIVATE', [repo])).toEqual([]);
    // Accent-insensitive: "istanbul" finds "İstanbul".
    expect(index.search('istanbul', [repo]).map((h) => h.path)).toEqual(['src/filter.ts']);
  });

  it('updates incrementally on change and removes deleted files', async () => {
    const repo = store.addRepository({ path: repoPath, name: 'index', baseBranch: 'main', testCommand: null });
    const index = new ProjectIndex(store.db, gitRun);
    writeFileSync(join(repoPath, 'a.md'), 'ilk sürüm');
    await index.update(repo);
    const before = index.hashOf(repo.id, 'a.md');
    writeFileSync(join(repoPath, 'a.md'), 'ikinci sürüm kahve');
    await index.update(repo);
    expect(index.hashOf(repo.id, 'a.md')).not.toBe(before);
    expect(index.search('kahve', [repo]).map((h) => h.path)).toEqual(['a.md']);
    unlinkSync(join(repoPath, 'a.md'));
    await index.update(repo);
    expect(index.hashOf(repo.id, 'a.md')).toBeNull();
    expect(index.search('kahve', [repo])).toEqual([]);
  });

  it('recognises secret paths and builds search tokens', () => {
    for (const p of ['.env', 'config/.env.local', 'certs/server.key', 'id_ed25519', '.npmrc', 'secrets.yaml', 'node_modules/x/index.js']) expect(isIndexable(p), p).toBe(false);
    for (const p of ['src/env.ts', 'docs/keys.md', 'README.md']) expect(isIndexable(p), p).toBe(true);
    expect(tokens('Etkinlik listesine bir filtre ekle')).toEqual(['etkinlik', 'listesine', 'filtre']);
  });
});

describe('memory', () => {
  it('stores, pins, edits, deletes and exports without account data', () => {
    const memory = new MemoryStore(store.db, () => null);
    const pref = memory.create({ kind: 'preference', text: 'Kod yorumları İngilizce olsun.' });
    const conv = memory.create({ kind: 'convention', text: 'Bileşenler PascalCase.', repoId: 'r1' });
    const note = memory.create({ kind: 'decision', text: 'Redux yerine Zustand.', repoId: 'r1' });
    expect(memory.forTask(['r1']).map((m) => m.id)).toEqual([conv.id]);
    memory.update(pref.id, { pinned: true });
    expect(memory.forTask(['r1']).map((m) => m.id).sort()).toEqual([pref.id, conv.id].sort());
    expect(memory.forTask(['r2']).map((m) => m.id)).toEqual([pref.id]);
    memory.update(note.id, { text: 'Zustand seçildi.' });
    expect(memory.get(note.id)!.text).toBe('Zustand seçildi.');
    memory.delete(note.id);
    expect(memory.list()).toHaveLength(2);
    const backup = JSON.parse(memory.exportJson());
    expect(backup).toMatchObject({ format: 'synapse-memory', version: 1 });
    expect(JSON.stringify(backup)).not.toMatch(/email|token|account|claude\.ai|chatgpt/i);
  });

  it('flags memory as stale when a cited file changes, and can re-anchor it', async () => {
    const repo = store.addRepository({ path: repoPath, name: 'index', baseBranch: 'main', testCommand: null });
    const index = new ProjectIndex(store.db, gitRun);
    await index.update(repo);
    const memory = new MemoryStore(store.db, (repoId, path) => index.hashOf(repoId, path));
    const m = memory.recordTaskSummary({ id: 't1', title: 'README güncelle', repoIds: [repo.id] }, { files: [{ repoId: repo.id, path: 'README.md' }], reviewSummary: 'Sorun yok.', testsPassed: true }, 'tr');
    expect(m).toMatchObject({ kind: 'summary', stale: false });
    expect(m.text).toContain('README güncelle');
    expect(m.text).toContain('testler geçti');
    writeFileSync(join(repoPath, 'README.md'), '# değişti\n');
    git(repoPath, 'status');
    await index.update(repo);
    expect(memory.get(m.id)!.stale).toBe(true);
    expect(memory.forTask([repo.id])).toEqual([]);
    expect(memory.confirm(m.id)!.stale).toBe(false);
  });
});
