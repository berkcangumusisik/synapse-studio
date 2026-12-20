// Pure export formatting: scanning, offline-only cleaning, HTML building and PDF metadata scrubbing.
// No Electron imports, so it is unit-tested directly.
import { createHash } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import type { ExportFinding, ExportRequest, ExportSection, FindingKind } from '@shared/export';
import { DEVICES } from '@shared/preview';
import { createTranslator } from '@shared/i18n';

const PATTERNS: [FindingKind, RegExp][] = [
  ['secret', /\b(?:sk-[A-Za-z0-9_-]{16,}|sk_live_[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g],
  ['secret', /\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*["']?[^\s"'<]{6,}/gi],
  ['email', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g],
  ['phone', /(?:\+\d{1,3}[\s-]?)?\(?\b0?\d{3}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}\b/g],
  ['card', /\b(?:\d[ -]?){13,19}\b/g],
  ['path', /(?:\/Users\/[^\s"'<>]+|\/home\/[^\s"'<>]+|\/private\/var\/[^\s"'<>]+|\/var\/folders\/[^\s"'<>]+|[A-Z]:\\Users\\[^\s"'<>]+)/g],
  ['ip', /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g],
];

function luhn(digits: string): boolean {
  const d = digits.replace(/\D/g, '');
  if (d.length < 13) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
}

const mask = (value: string) => (value.length <= 6 ? '•'.repeat(value.length) : `${value.slice(0, 3)}${'•'.repeat(Math.min(10, value.length - 5))}${value.slice(-2)}`);

/** Finds visible personal data and secrets. Values stay in the main process; the UI sees masked samples. */
export function scan(texts: string[]): { findings: ExportFinding[]; values: Map<string, string> } {
  const counts = new Map<string, { kind: FindingKind; value: string; count: number }>();
  for (const text of texts) {
    for (const [kind, pattern] of PATTERNS) {
      for (const m of text.matchAll(pattern)) {
        const value = m[0].trim();
        if (kind === 'card' && !luhn(value)) continue;
        if (kind === 'phone' && value.replace(/\D/g, '').length < 10) continue;
        if (kind === 'ip' && /^(?:127\.|0\.)/.test(value)) continue;
        const id = createHash('sha256').update(`${kind}:${value}`).digest('hex').slice(0, 12);
        const entry = counts.get(id) ?? { kind, value, count: 0 };
        entry.count++;
        counts.set(id, entry);
      }
    }
  }
  const findings = [...counts.entries()].map(([id, e]) => ({ id, kind: e.kind, sample: mask(e.value), count: e.count }));
  return { findings, values: new Map([...counts.entries()].map(([id, e]) => [id, e.value])) };
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Removes anything that would reach the network from a prototype before it is embedded. */
export function offlineOnly(html: string): string {
  return html
    .replace(/<script\b[^>]*\bsrc\s*=\s*["']?(?:https?:)?\/\/[^>]*>\s*<\/script>/gi, '')
    .replace(/<link\b[^>]*\bhref\s*=\s*["']?(?:https?:)?\/\/[^>]*>/gi, '')
    .replace(/\b(src|href|action|poster)\s*=\s*(["'])(?:https?:)?\/\/[^"']*\2/gi, '$1="#"')
    .replace(/url\(\s*(["']?)(?:https?:)?\/\/[^)]*\1\s*\)/gi, 'none');
}

export const visibleText = (html: string) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');

export async function scrubPdf(raw: Buffer | Uint8Array, title: string): Promise<Buffer> {
  const doc = await PDFDocument.load(raw, { updateMetadata: false });
  const day = new Date(new Date().toISOString().slice(0, 10));
  doc.setTitle(title, { showInWindowTitleBar: true });
  doc.setAuthor('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.setCreator('Synapse Studio');
  doc.setProducer('Synapse Studio');
  doc.setCreationDate(day);
  doc.setModificationDate(day);
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

export function sectionTexts(s: ExportSection): string[] {
  switch (s.type) {
    case 'variant':
      return [s.title, s.direction];
    case 'plan':
      return [s.title, s.text];
    case 'review':
      return [s.title, s.summary, ...s.findings.flatMap((f) => [f.file, f.evidence, f.impact, f.fix])];
    case 'tests':
      return [s.title, ...s.results.flatMap((r) => [r.repo, r.command])];
    case 'files':
      return [s.title, ...s.files];
  }
}

export function buildHtml(
  request: ExportRequest,
  sections: ExportSection[],
  images: Map<string, string>,
  interactive: Map<string, string> | null,
  redact: (s: string) => string,
): string {
  const t = createTranslator(request.locale);
  const x = (s: string) => esc(redact(s));
  const date = new Intl.DateTimeFormat(request.locale, { dateStyle: 'long' }).format(new Date());
  const body = sections
    .map((s) => {
      switch (s.type) {
        case 'variant': {
          const device = DEVICES.find((d) => d.id === s.device) ?? DEVICES[0]!;
          const demo = interactive?.get(s.entry);
          return `<section class="variant"><h2>${x(s.title)}</h2>${s.direction ? `<p class="lead">${x(s.direction)}</p>` : ''}
<figure><img alt="${x(s.title)}" src="data:image/png;base64,${images.get(s.entry) ?? ''}"><figcaption>${esc(device.label)} · ${esc(device.width + '×' + device.height)} · ${esc(s.protoLocale)}</figcaption></figure>
${demo ? `<details class="demo"><summary>${esc(t('export.demo'))}</summary><iframe title="${x(s.title)}" sandbox="allow-scripts" width="${device.width}" height="${device.height}" srcdoc="${esc(redact(demo))}"></iframe></details>` : ''}</section>`;
        }
        case 'plan':
          return `<section><h2>${esc(t('export.plan'))}: ${x(s.title)}</h2><div class="text">${x(s.text)}</div></section>`;
        case 'review':
          return `<section><h2>${esc(t('export.review'))}: ${x(s.title)}</h2>${s.summary ? `<p>${x(s.summary)}</p>` : ''}${
            s.findings.length === 0
              ? `<p class="muted">${esc(t('review.none'))}</p>`
              : s.findings
                  .map(
                    (f) => `<dl class="rows"><dt>${esc(t('export.severity'))}</dt><dd>${esc(t(`severity.${f.severity}` as never))}</dd><dt>${esc(t('export.file'))}</dt><dd><code>${x(f.file)}${f.line !== null ? ':' + f.line : ''}</code></dd><dt>${esc(t('finding.evidence'))}</dt><dd>${x(f.evidence)}</dd><dt>${esc(t('finding.impact'))}</dt><dd>${x(f.impact)}</dd><dt>${esc(t('finding.fix'))}</dt><dd>${x(f.fix)}</dd></dl>`,
                  )
                  .join('')
          }</section>`;
        case 'tests':
          return `<section><h2>${esc(t('export.tests'))}: ${x(s.title)}</h2>${s.results
            .map((r) => `<dl class="rows"><dt>${esc(t('project.memory.repo'))}</dt><dd>${x(r.repo)}</dd><dt>${esc(t('export.result'))}</dt><dd>${esc(r.passed === null ? t('export.noTests') : r.passed ? t('tests.pass') : t('export.failed'))}</dd>${r.command ? `<dt>${esc(t('nav.repo.tests'))}</dt><dd><code>${x(r.command)}</code></dd>` : ''}</dl>`)
            .join('')}</section>`;
        case 'files':
          return `<section><h2>${esc(t('export.files'))}: ${x(s.title)}</h2><p class="muted">${esc(t('diff.files', { count: s.files.length }))}</p><ul>${s.files.map((f) => `<li><code>${x(f)}</code></li>`).join('')}</ul></section>`;
      }
    })
    .join('\n');
  return `<!doctype html>
<html lang="${request.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-src about: data:; base-uri 'none'; form-action 'none'">
<meta name="generator" content="Synapse Studio"><title>${x(request.title)}</title>
<style>
:root{color-scheme:light;font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Roboto,Arial,sans-serif;color:#1c1c1f;background:#fff}
main{max-width:720px;margin:0 auto;padding:20px 16px 40px}h1{font-size:1.6rem;line-height:1.25;margin:0 0 4px}h2{font-size:1.2rem;margin:28px 0 8px;break-after:avoid}
.meta,.muted,figcaption{color:#63636b;font-size:.85rem}.lead{color:#3a3a40}section{break-inside:auto}section.variant+section.variant{break-before:page}
figure{margin:12px 0;break-inside:avoid;text-align:center}figure img{max-width:100%;max-height:4.7in;height:auto;border:1px solid #e1e1e4;border-radius:12px}
.text{white-space:pre-wrap;overflow-wrap:anywhere}code{font:.85em ui-monospace,Menlo,monospace;overflow-wrap:anywhere}
dl.rows{display:grid;grid-template-columns:max-content 1fr;gap:4px 12px;margin:10px 0;padding:10px 12px;border:1px solid #e1e1e4;border-radius:10px;break-inside:avoid}
dl.rows dt{color:#63636b}dl.rows dd{margin:0;overflow-wrap:anywhere}ul{padding-left:1.2rem}
details.demo{margin:8px 0}details.demo iframe{border:1px solid #e1e1e4;border-radius:12px;max-width:100%}
footer{margin-top:36px;color:#8a8a92;font-size:.8rem}
@media (max-width:420px){dl.rows{grid-template-columns:1fr}dl.rows dt{margin-top:6px}}
</style></head><body><main>
<header><h1>${x(request.title)}</h1><p class="meta">${esc(t('export.created', { date }))} · ${esc(t('export.sectionCount', { count: sections.length }))}</p></header>
${body}
<footer>${esc(t('export.footer'))}${interactive ? ` ${esc(t('export.demoNote'))}` : ''}</footer>
</main></body></html>`;
}

