export interface DiffLine {
  type: ' ' | '+' | '-' | '@';
  text: string;
  before: number | null;
  after: number | null;
}
export interface DiffFile {
  path: string;
  status: 'new' | 'deleted' | 'changed';
  lines: DiffLine[];
  added: number;
  removed: number;
}

/** Splits git's unified diff into files with line numbers. */
export function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let before = 0;
  let after = 0;
  let inHunk = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      file = { path: / b\/(.*)$/.exec(line)?.[1]?.replace(/"$/, '') ?? line.slice(11), status: 'changed', lines: [], added: 0, removed: 0 };
      files.push(file);
      inHunk = false;
      continue;
    }
    if (!file) continue;
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (hunk) {
      before = Number(hunk[1]);
      after = Number(hunk[2]);
      inHunk = true;
      file.lines.push({ type: '@', text: hunk[3]!.trim(), before: null, after: null });
    } else if (!inHunk) {
      if (line.startsWith('new file')) file.status = 'new';
      else if (line.startsWith('deleted file')) file.status = 'deleted';
      else if (line.startsWith('Binary files')) file.lines.push({ type: '@', text: line, before: null, after: null });
    } else if (line.startsWith('+')) {
      file.added++;
      file.lines.push({ type: '+', text: line.slice(1), before: null, after: after++ });
    } else if (line.startsWith('-')) {
      file.removed++;
      file.lines.push({ type: '-', text: line.slice(1), before: before++, after: null });
    } else if (line.startsWith(' ')) file.lines.push({ type: ' ', text: line.slice(1), before: before++, after: after++ });
  }
  return files;
}
