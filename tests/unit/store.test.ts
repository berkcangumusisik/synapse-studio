import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sanitizePreferences, Store } from '../../src/core/db';
import { DEFAULT_PREFERENCES } from '@shared/types';

let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'synapse-store-'));
  path = join(dir, 'synapse.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('Store', () => {
  it('starts with defaults and no language chosen', () => {
    const store = new Store(path);
    expect(store.getPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(store.schemaVersion).toBe(5);
    store.close();
  });

  it('persists preferences across reopen', () => {
    const first = new Store(path);
    first.setPreferences({ locale: 'tr', responseLanguage: 'en' });
    first.setPreferences({ theme: 'dark' });
    first.close();
    const second = new Store(path);
    expect(second.getPreferences()).toEqual({ locale: 'tr', responseLanguage: 'en', theme: 'dark', darkTheme: 'modern', motion: 'system' });
    second.close();
  });

  it('ignores unknown keys and invalid values', () => {
    const store = new Store(path);
    const next = store.setPreferences({ locale: 'de' as never, theme: 'neon' as never, unknown: 1 } as never);
    expect(next).toEqual(DEFAULT_PREFERENCES);
    expect(store.db.prepare("SELECT count(*) AS n FROM preferences WHERE key = 'unknown'").get()).toEqual({ n: 0 });
    store.close();
  });

  it('stores repositories, tasks and their events', () => {
    const store = new Store(path);
    const repo = store.addRepository({ path: '/tmp/x', name: 'x', baseBranch: 'main', testCommand: null });
    expect(store.addRepository({ path: '/tmp/x', name: 'x', baseBranch: 'main', testCommand: null }).id).toBe(repo.id);
    const task = store.createTask({ title: 'T', prompt: 'Do it', repoIds: [repo.id], responseLanguage: 'tr' });
    expect(task).toMatchObject({ state: 'draft', repoIds: [repo.id], responseLanguage: 'tr', reviewRound: 0 });
    store.updateTask(task.id, { state: 'awaiting_approval', plan: 'Plan', baseCommits: { [repo.id]: 'abc' } });
    store.addEvent(task.id, { kind: 'plan', text: 'Plan' });
    const reopened = new Store(path);
    expect(reopened.getTask(task.id)).toMatchObject({ state: 'awaiting_approval', plan: 'Plan', baseCommits: { [repo.id]: 'abc' } });
    expect(reopened.listEvents(task.id).map((e) => e.data.kind)).toEqual(['plan']);
    store.close();
    reopened.close();
  });

  it('has FTS5 available for the future index', () => {
    const store = new Store(path);
    expect(() => store.db.exec('CREATE VIRTUAL TABLE probe USING fts5(body)')).not.toThrow();
    store.close();
  });
});

describe('sanitizePreferences', () => {
  it('drops an unknown dark palette', () => {
    expect(sanitizePreferences({ darkTheme: 'neon' }).darkTheme).toBe('modern');
    expect(sanitizePreferences({ darkTheme: 'cursor' }).darkTheme).toBe('cursor');
  });

  it('keeps valid values', () => {
    expect(sanitizePreferences({ locale: 'en', responseLanguage: 'follow', theme: 'light', motion: 'reduce' })).toEqual({
      locale: 'en',
      responseLanguage: 'follow',
      theme: 'light',
      darkTheme: 'modern',
      motion: 'reduce',
    });
  });
});
