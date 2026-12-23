// Find in files with `git grep`: ignore rules are respected, binaries skipped and secret files never shown.
import type { Repository } from '@shared/tasks';
import type { TextMatch, TextQuery, TextSearchResult } from '@shared/project';
import type { GitRunner } from './git';
import { SECRET_PATTERN } from './project-index';

const MAX_LINES = 2000;
const MAX_TEXT = 400;

/** "src, *.ts" → git pathspecs. A plain word means a folder or file of that name anywhere. */
export function pathspecs(include: string | undefined): string[] {
  return (include ?? '')
    .split(',')
    .map((p) => p.trim().replace(/^\.?\//, '').replace(/\/$/, ''))
    .filter((p) => p && !p.startsWith(':') && !p.split('/').includes('..'))
    .flatMap((p) => [`:(glob)**/${p}`, ...(p.includes('*') && !p.endsWith('/**') ? [] : [`:(glob)**/${p}/**`])]);
}

export async function searchText(git: GitRunner, repos: Repository[], query: TextQuery): Promise<TextSearchResult> {
  const text = query.text.slice(0, 1000);
  const result: TextSearchResult = { files: [], truncated: false };
  if (!text.trim() || text.includes('\n')) return result;
  let left = MAX_LINES;
  for (const repo of repos) {
    const flags = ['-n', '-I', '-z', '--untracked', '--no-color', query.regex ? '-E' : '-F', ...(query.matchCase ? [] : ['-i']), ...(query.wholeWord ? ['-w'] : [])];
    const { stdout, code } = await git(['grep', ...flags, '-e', text, '--', ...pathspecs(query.include)], repo.path);
    if (code > 1) return { files: [], truncated: false, badPattern: query.regex };
    const byFile = new Map<string, TextMatch[]>();
    for (const row of stdout.split('\n')) {
      const [path, line, ...rest] = row.split('\0');
      if (!path || !line || SECRET_PATTERN.test(path)) continue;
      if (left-- <= 0) {
        result.truncated = true;
        break;
      }
      const list = byFile.get(path) ?? [];
      list.push({ line: Number(line), text: rest.join('\0').slice(0, MAX_TEXT) });
      byFile.set(path, list);
    }
    for (const [path, matches] of byFile) result.files.push({ repoId: repo.id, repo: repo.name, path, matches });
    if (result.truncated) break;
  }
  return result;
}
