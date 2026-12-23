// The diff a person sees before allowing an edit in a direct chat. Built from the tool input and the file on
// disk, so it shows what would really change, not what the agent says about it.
import { readFileSync } from 'node:fs';
import type { EditLine, EditPreview } from '@shared/tasks';

const CONTEXT = 3;
const MAX_LINES = 400;
const MAX_CELLS = 4_000_000;

function read(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/** The file's content after the edit. Null when the edit does not apply (the CLI then refuses it itself). */
export function applyEdit(before: string, input: Record<string, unknown>): string | null {
  if (typeof input.content === 'string') return input.content;
  const edits = Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]) : [input];
  let text = before;
  for (const edit of edits) {
    if (typeof edit.old_string !== 'string' || typeof edit.new_string !== 'string') return null;
    if (edit.old_string === '') text = edit.new_string + text;
    else if (!text.includes(edit.old_string)) return null;
    else if (edit.replace_all) text = text.split(edit.old_string).join(edit.new_string);
    // A function, so "$&" and similar in code stay literal.
    else text = text.replace(edit.old_string, () => edit.new_string as string);
  }
  return text;
}

export function previewEdit(path: string, input: Record<string, unknown>): EditPreview {
  const current = read(path);
  const before = current ?? '';
  const after = applyEdit(before, input);
  if (after !== null) return toPreview(diffLines(split(before), split(after)), current === null);
  // Notebook cells and edits that no longer match: show the raw input instead of guessing.
  const raw = String(input.new_source ?? input.new_string ?? '');
  return toPreview([...split(String(input.old_string ?? '')).map((text) => ({ type: '-' as const, text })), ...split(raw).map((text) => ({ type: '+' as const, text }))], current === null);
}

const split = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));

/** Line diff: common ends are skipped, the middle uses LCS unless it is too large. */
export function diffLines(a: string[], b: string[]): EditLine[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const out: EditLine[] = a.slice(0, start).map((text) => ({ type: ' ', text }));
  if (x.length * y.length > MAX_CELLS) {
    out.push(...x.map((text) => ({ type: '-' as const, text })), ...y.map((text) => ({ type: '+' as const, text })));
  } else {
    const width = y.length + 1;
    const lcs = new Uint32Array((x.length + 1) * width);
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--) lcs[i * width + j] = x[i] === y[j] ? lcs[(i + 1) * width + j + 1]! + 1 : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        out.push({ type: ' ', text: x[i++]! });
        j++;
      } else if (i < x.length && (j >= y.length || lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!)) out.push({ type: '-', text: x[i++]! });
      else out.push({ type: '+', text: y[j++]! });
    }
  }
  out.push(...a.slice(a.length - end).map((text) => ({ type: ' ' as const, text })));
  return out;
}

/** Keeps a few lines around each change; "@" lines carry the new line number where a section starts. */
function toPreview(all: EditLine[], created: boolean): EditPreview {
  const keep = new Uint8Array(all.length);
  all.forEach((line, i) => {
    if (line.type !== ' ') keep.fill(1, Math.max(0, i - CONTEXT), i + CONTEXT + 1);
  });
  const lines: EditLine[] = [];
  let newLine = 1;
  all.forEach((line, i) => {
    if (keep[i]) {
      if (!keep[i - 1]) lines.push({ type: '@', text: String(newLine) });
      lines.push(line);
    }
    if (line.type !== '-') newLine++;
  });
  return {
    lines: lines.slice(0, MAX_LINES),
    added: all.filter((l) => l.type === '+').length,
    removed: all.filter((l) => l.type === '-').length,
    created,
    truncated: lines.length > MAX_LINES,
  };
}
