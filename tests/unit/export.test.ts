import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildHtml, offlineOnly, scan, scrubPdf, visibleText } from '../../src/main/export-format';
import { markdownToHtml } from '../../src/main/documents';
import type { ExportSection } from '@shared/export';

describe('scan', () => {
  it('finds secrets, local paths, emails, phones and cards, masking samples', () => {
    const { findings, values } = scan([
      'Anahtar: sk-abcdefghijklmnopqrstuvwx ve ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'Log: /Users/berkcan/projeler/app/src/a.ts ve /private/var/folders/x/y',
      'İletişim: ayse@example.com, +90 532 123 45 67',
      'Kart 4111 1111 1111 1111 ama 1234 5678 9012 3456 değil',
      'token=supersecretvalue123',
    ]);
    const kinds = findings.map((f) => f.kind).sort();
    expect(kinds).toEqual(['card', 'email', 'path', 'path', 'phone', 'secret', 'secret', 'secret'].sort());
    for (const f of findings) expect(f.sample).not.toBe(values.get(f.id)); // masked
    expect(findings.find((f) => f.kind === 'card')!.sample).not.toContain('1111 1111 1111');
  });
});

describe('offline-only prototypes', () => {
  it('removes everything that would reach the network', () => {
    const html = offlineOnly(
      '<link rel="stylesheet" href="https://cdn.x/a.css"><script src="https://analytics.x/t.js"></script><img src="https://img.x/a.png"><div style="background:url(https://x/y.png)">Merhaba</div><script>inline()</script>',
    );
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toContain('inline()');
    expect(visibleText(html).trim()).toBe('Merhaba');
  });
});

describe('document HTML', () => {
  const sections: ExportSection[] = [
    { type: 'variant', title: 'Etkinlikler · A', direction: 'Kart ızgarası', device: 'phone', entry: '/private/var/x/A/index.html', protoLocale: 'tr' },
    { type: 'review', title: 'Filtre', summary: 'İyi', findings: [{ severity: 'major', file: 'src/a.ts', line: 3, evidence: 'e', impact: 'i', fix: 'f' }] },
  ];
  const images = new Map([['/private/var/x/A/index.html', 'AAAA']]);

  it('uses the export language for labels, stacks screens, reflows findings and never exposes the entry path', () => {
    const html = buildHtml({ items: [], format: 'pdf', locale: 'en', title: 'Event screens' }, sections, images, null, (s) => s);
    expect(html).toContain('<html lang="en"');
    expect(html).toContain('Review: Filtre');
    expect(html).toContain('<dl class="rows"><dt>Severity</dt><dd>Major</dd>');
    expect(html).not.toContain('/private/var');
    expect(html).not.toMatch(/<iframe/);
    expect(html).toContain("default-src 'none'");
    expect(html).toMatch(/Created with Synapse Studio/);
  });

  it('embeds the interactive demo only for HTML exports, and applies redactions', () => {
    const html = buildHtml({ items: [], format: 'html', locale: 'tr', title: 'Demo' }, sections, images, new Map([['/private/var/x/A/index.html', '<p>Gizli: ayse@example.com</p>']]), (s) => s.split('ayse@example.com').join('████'));
    expect(html).toContain('<iframe');
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain('ayse@example.com');
    expect(html).toContain('Etkileşimli demo');
  });
});

describe('PDF metadata', () => {
  it('replaces identifying metadata', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.setAuthor('berkcan');
    doc.setTitle('/Users/berkcan/secret/document.html');
    doc.setKeywords(['private']);
    doc.setProducer('Skia/PDF m142');
    const scrubbed = await PDFDocument.load(await scrubPdf(await doc.save(), 'Event screens'), { updateMetadata: false });
    expect(scrubbed.getTitle()).toBe('Event screens');
    expect(scrubbed.getAuthor() ?? '').toBe('');
    expect(scrubbed.getKeywords() ?? '').toBe('');
    expect(scrubbed.getProducer()).toBe('Synapse Studio');
    expect(scrubbed.getCreationDate()!.getUTCHours()).toBe(0);
  });
});

describe('markdown documents', () => {
  it('renders a safe, offline, responsive document with tables as labelled rows', () => {
    const html = markdownToHtml('# Plan\n\n- **Adım** bir\n- İki\n\n| Ad | Durum |\n|---|---|\n| Giriş | Hazır |\n\n[bağlantı](https://example.com)\n\n<script>alert(1)</script>', 'plan.md');
    expect(html).toContain('<h1>Plan</h1>');
    expect(html).toContain('<dl class="rows"><dt>Ad</dt><dd>Giriş</dd><dt>Durum</dt><dd>Hazır</dd></dl>');
    expect(html).not.toContain('https://example.com');
    expect(html).not.toContain('<script>');
    expect(html).toContain("default-src 'none'");
  });
});
