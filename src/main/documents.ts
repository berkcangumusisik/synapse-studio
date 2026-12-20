// Documents shown in the device preview: PDFs keep their original form (Chromium's viewer gives zoom and page
// navigation); Markdown and text are rendered to responsive, single-column HTML. Copies live in an app-owned
// folder, so the preview never reads from elsewhere on disk.
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import type { DocumentEntry } from '@shared/preview';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Small, safe Markdown subset: headings, lists, code, quotes, tables (reflowed into labelled rows). */
export function markdownToHtml(md: string, title: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  const inline = (s: string) =>
    esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1'); // links shown as text: the document stays offline
  while (i < lines.length) {
    const line = lines[i]!;
    if (/^```/.test(line)) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i]!)) code.push(lines[i++]!);
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      i++;
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`);
      i++;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1]!)) {
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line);
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!)) {
        const row = cells(lines[i++]!);
        out.push(`<dl class="rows">${head.map((hd, k) => `<dt>${inline(hd)}</dt><dd>${inline(row[k] ?? '')}</dd>`).join('')}</dl>`);
      }
      continue;
    }
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i]!)) items.push(`<li>${inline(lines[i++]!.replace(/^\s*([-*+]|\d+\.)\s+/, ''))}</li>`);
      out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!)) quote.push(inline(lines[i++]!.replace(/^>\s?/, '')));
      out.push(`<blockquote>${quote.join('<br>')}</blockquote>`);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,6}\s|```|\s*([-*+]|\d+\.)\s|>)/.test(lines[i]!)) para.push(inline(lines[i++]!));
    out.push(`<p>${para.join(' ')}</p>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${esc(title)}</title><style>
body{margin:0;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Roboto,Arial,sans-serif;color:#1c1c1f}
main{max-width:720px;margin:0 auto;padding:20px 16px 48px}pre{overflow:auto;background:#f3f3f4;padding:12px;border-radius:8px}
code{font:.88em ui-monospace,Menlo,monospace;overflow-wrap:anywhere}blockquote{margin:0;padding-left:12px;border-left:3px solid #c9c9ce;color:#4a4a52}
dl.rows{display:grid;grid-template-columns:max-content 1fr;gap:4px 12px;padding:10px 12px;border:1px solid #e1e1e4;border-radius:10px}
dl.rows dt{color:#63636b}dl.rows dd{margin:0}@media (max-width:420px){dl.rows{grid-template-columns:1fr}}
</style></head><body><main>${out.join('\n')}</main></body></html>`;
}

export class Documents {
  constructor(private base: () => string) {}

  root(): string {
    return this.base();
  }

  list(): DocumentEntry[] {
    try {
      return readdirSync(this.root())
        .map((id) => {
          const dir = join(this.root(), id);
          const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as DocumentEntry;
          return { ...meta, path: join(dir, meta.file) };
        })
        .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    } catch {
      return [];
    }
  }

  add(source: string): DocumentEntry {
    const ext = extname(source).toLowerCase();
    if (!['.pdf', '.md', '.markdown', '.html', '.htm', '.txt'].includes(ext)) throw new Error('unsupported_document');
    if (statSync(source).size > 50 * 1024 * 1024) throw new Error('document_too_large');
    const id = randomUUID();
    const dir = join(this.root(), id);
    mkdirSync(dir, { recursive: true });
    const name = basename(source);
    let file: string;
    if (ext === '.pdf') {
      file = 'document.pdf';
      copyFileSync(source, join(dir, file));
    } else if (ext === '.html' || ext === '.htm') {
      file = 'document.html';
      copyFileSync(source, join(dir, file));
    } else {
      file = 'document.html';
      const text = readFileSync(source, 'utf8');
      writeFileSync(join(dir, file), markdownToHtml(ext === '.txt' ? '```\n' + text + '\n```' : text, name));
    }
    const entry: DocumentEntry = { id, name, kind: ext === '.pdf' ? 'pdf' : 'html', file, addedAt: new Date().toISOString(), path: join(dir, file) };
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ ...entry, path: undefined }));
    return entry;
  }

  remove(id: string): void {
    const dir = join(this.root(), id);
    if (resolve(dir).startsWith(resolve(this.root()) + '/')) rmSync(dir, { recursive: true, force: true });
  }
}
