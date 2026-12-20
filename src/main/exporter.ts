// Builds exports from allowlisted sections only, shows the exact output as a draft, and writes it where the
// user chooses. Drafts live in an app-owned folder and are deleted after saving or discarding.
import { BrowserWindow, session } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ExportDraft, ExportFinding, ExportRequest, ExportSection } from '@shared/export';
import { DEVICES } from '@shared/preview';
import { isAllowedPreviewUrl } from './preview';
import { buildHtml, offlineOnly, scan, scrubPdf, sectionTexts, visibleText } from './export-format';

interface DraftState {
  request: ExportRequest;
  sections: ExportSection[];
  images: Map<string, string>;
  prototypeHtml: Map<string, string>;
  values: Map<string, string>;
  findings: ExportFinding[];
  dir: string;
  output: string;
}

export class Exporter {
  private drafts = new Map<string, DraftState>();

  constructor(
    private root: () => string,
    private prototypesRoot: () => string,
  ) {}

  draftsRoot(): string {
    return join(this.root(), 'drafts');
  }

  /** Removes drafts left behind by a crash (older than a day). Only inside the app's own folder. */
  cleanup(): void {
    const dir = this.draftsRoot();
    try {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (Date.now() - statSync(path).mtimeMs > 24 * 3600 * 1000) rmSync(path, { recursive: true, force: true });
      }
    } catch {
      /* nothing to clean */
    }
  }

  async create(request: ExportRequest, sections: ExportSection[]): Promise<ExportDraft> {
    if (sections.length === 0) throw new Error('nothing_selected');
    const variants = sections.filter((s) => s.type === 'variant');
    if (request.format === 'png' && (sections.length !== 1 || variants.length !== 1)) throw new Error('png_needs_one_screen');
    const draftId = randomUUID();
    const dir = join(this.draftsRoot(), draftId);
    mkdirSync(dir, { recursive: true });
    const images = new Map<string, string>();
    const prototypeHtml = new Map<string, string>();
    for (const s of variants) {
      if (s.type !== 'variant') continue;
      images.set(s.entry, (await this.capture(s.entry, s.device)).toString('base64'));
      prototypeHtml.set(s.entry, offlineOnly(readFileSync(s.entry, 'utf8')));
    }
    const texts = sections.flatMap((s) => sectionTexts(s)).concat([request.title], [...prototypeHtml.values()].map(visibleText));
    const { findings, values } = scan(texts);
    const state: DraftState = { request, sections, images, prototypeHtml, values, findings, dir, output: '' };
    this.drafts.set(draftId, state);
    // Secrets and local paths are redacted by default; the user can keep anything they decide to keep.
    return this.render(draftId, findings.filter((f) => f.kind === 'secret' || f.kind === 'path').map((f) => f.id));
  }

  async render(draftId: string, redacted: string[]): Promise<ExportDraft> {
    const state = this.drafts.get(draftId);
    if (!state) throw new Error('draft_not_found');
    const redact = (text: string) => {
      let out = text;
      for (const id of redacted) {
        const value = state.values.get(id);
        if (value) out = out.split(value).join('█'.repeat(Math.min(12, value.length)));
      }
      return out;
    };
    const { request } = state;
    const safeTitle = request.title.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'synapse-export';
    let previewPath: string;
    let files: string[];
    let image: string | undefined;
    if (request.format === 'png') {
      const section = state.sections[0] as Extract<ExportSection, { type: 'variant' }>;
      const b64 = state.images.get(section.entry)!;
      previewPath = join(state.dir, 'screen.png');
      writeFileSync(previewPath, Buffer.from(b64, 'base64'));
      image = `data:image/png;base64,${b64}`;
      files = [`${safeTitle}.png`];
    } else {
      const html = buildHtml(request, state.sections, state.images, request.format === 'html' ? state.prototypeHtml : null, redact);
      const htmlPath = join(state.dir, 'document.html');
      writeFileSync(htmlPath, html);
      if (request.format === 'html') {
        previewPath = htmlPath;
        files = [`${safeTitle}.html`];
      } else {
        previewPath = join(state.dir, 'document.pdf');
        writeFileSync(previewPath, await this.pdf(htmlPath, redact(request.title)));
        files = [`${safeTitle}.pdf`];
      }
    }
    state.output = previewPath;
    return { draftId, format: request.format, locale: request.locale, previewPath, files, findings: state.findings, redacted, image, bytes: statSync(previewPath).size };
  }

  /** Writes the draft (or the edited PNG) to the chosen path, then deletes the draft folder. */
  save(draftId: string, target: string, editedPng?: string): void {
    const state = this.drafts.get(draftId);
    if (!state) throw new Error('draft_not_found');
    if (state.request.format === 'png' && editedPng) {
      const b64 = editedPng.replace(/^data:image\/png;base64,/, '');
      writeFileSync(target, Buffer.from(b64, 'base64'));
    } else writeFileSync(target, readFileSync(state.output));
    this.discard(draftId);
  }

  discard(draftId: string): void {
    const state = this.drafts.get(draftId);
    if (state && resolve(state.dir).startsWith(resolve(this.draftsRoot()) + '/')) rmSync(state.dir, { recursive: true, force: true });
    this.drafts.delete(draftId);
  }

  /** Screenshot of a prototype in an offscreen, network-isolated window at its device size (2x). */
  private async capture(entry: string, deviceId: string): Promise<Buffer> {
    const device = DEVICES.find((d) => d.id === deviceId) ?? DEVICES[0]!;
    const ses = session.fromPartition('export-capture');
    ses.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !isAllowedPreviewUrl(details.url, this.prototypesRoot()) }));
    ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
    const win = new BrowserWindow({
      show: false,
      width: device.width * 2,
      height: device.height * 2,
      useContentSize: true,
      webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, session: ses },
    });
    try {
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      await win.loadFile(entry);
      win.webContents.setZoomFactor(2);
      await new Promise((r) => setTimeout(r, 400));
      return (await win.webContents.capturePage()).toPNG();
    } finally {
      win.destroy();
    }
  }

  /** Narrow single-column PDF for phones, then all identifying metadata replaced. */
  private async pdf(htmlPath: string, title: string): Promise<Buffer> {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false, contextIsolation: true, nodeIntegration: false } });
    try {
      await win.loadFile(htmlPath);
      const raw = await win.webContents.printToPDF({
        pageSize: { width: 4.6, height: 8.2 },
        margins: { top: 0.45, bottom: 0.45, left: 0.4, right: 0.4 },
        printBackground: true,
        displayHeaderFooter: false,
        preferCSSPageSize: false,
        generateDocumentOutline: true,
      });
      return scrubPdf(raw, title);
    } finally {
      win.destroy();
    }
  }
}

