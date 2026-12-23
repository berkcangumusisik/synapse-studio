import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Repository } from '@shared/tasks';
import { createGit } from '../../src/core/git';
import { searchText } from '../../src/core/text-search';
import { createRepo } from '../helpers/fixtures';

let dir: string;
let repos: Repository[];
const git = createGit(() => ({ PATH: '/usr/bin:/bin' }));
const find = async (query: Parameters<typeof searchText>[2]) => {
  const result = await searchText(git, repos, query);
  return { ...result, files: result.files.map((f) => `${f.path}:${f.matches.map((m) => m.line).join(',')}`) };
};

beforeEach(() => {
  dir = createRepo('search');
  repos = [{ id: 'r', path: dir, name: 'app', baseBranch: 'main', testCommand: null, devCommand: null, addedAt: '' }];
  mkdirSync(join(dir, 'src/deep'), { recursive: true });
  writeFileSync(join(dir, 'src/a.ts'), 'const Filter = 1;\nfilterAll();\n');
  writeFileSync(join(dir, 'src/deep/b.tsx'), '// -e filter --help\n');
  writeFileSync(join(dir, 'ignored.log'), 'filter\n');
  writeFileSync(join(dir, '.gitignore'), '*.log\n');
  writeFileSync(join(dir, '.env'), 'filter=secret\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('finds lines in tracked and new files, never in ignored or secret ones', async () => {
  expect((await find({ text: 'filter' })).files).toEqual(['src/a.ts:1,2', 'src/deep/b.tsx:1']);
  expect((await find({ text: 'filter', matchCase: true })).files).toEqual(['src/a.ts:2', 'src/deep/b.tsx:1']);
  expect((await find({ text: 'filter', wholeWord: true })).files).toEqual(['src/a.ts:1', 'src/deep/b.tsx:1']);
});
it('limits to files and treats the text as text, not as options', async () => {
  expect((await find({ text: 'filter', include: '*.tsx' })).files).toEqual(['src/deep/b.tsx:1']);
  expect((await find({ text: 'filter', include: 'deep' })).files).toEqual(['src/deep/b.tsx:1']);
  expect((await find({ text: '-e filter --help' })).files).toEqual(['src/deep/b.tsx:1']);
  expect((await find({ text: 'filter', include: '../, :(top)x' })).files).toHaveLength(2);
});
it('reports a broken expression instead of failing', async () => {
  expect(await find({ text: '(', regex: true })).toMatchObject({ files: [], badPattern: true });
  expect((await find({ text: '^const [A-Z]', regex: true, matchCase: true })).files).toEqual(['src/a.ts:1']);
  expect((await find({ text: '(' })).files).toContain('src/a.ts:2');
});
