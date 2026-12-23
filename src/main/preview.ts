// Device previews as sandboxed WebContentsViews placed over the renderer's preview area.
// A preview may load only a loopback dev server or a file inside the app's prototypes folder; every other
// request (CDNs, analytics, live APIs, other hosts) is cancelled. No preload, no Node, no permissions.
import { session, WebContentsView, type BrowserWindow, type WebContents } from 'electron';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import type { PreviewBounds, PreviewSpec } from '@shared/preview';
import { DEVICES } from '@shared/preview';

interface Entry {
  view: WebContentsView;
  spec: PreviewSpec;
  box: PreviewBounds | null;
}

const LOOPBACK = /^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i;

export function isAllowedPreviewUrl(url: string, roots: string | string[]): boolean {
  if (LOOPBACK.test(url)) return true;
  if (url.startsWith('file://')) {
    try {
      const path = resolve(fileURLToPath(url));
      return (Array.isArray(roots) ? roots : [roots]).some((root) => root && path.startsWith(resolve(root) + '/'));
    } catch {
      return false;
    }
  }
  return url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('devtools://');
}

export class PreviewManager {
  private entries = new Map<string, Entry>();
  private hidden = false;

  constructor(
    private window: () => BrowserWindow | undefined,
    private prototypesRoot: () => string | string[],
  ) {}

  ids(): string[] {
    return [...this.entries.keys()];
  }

  webContents(id: string): WebContents | undefined {
    return this.entries.get(id)?.view.webContents;
  }

  /** Where a preview is drawn in the window, for tests and the README demo recorder. */
  bounds(id: string): { x: number; y: number; width: number; height: number; visible: boolean } | undefined {
    const view = this.entries.get(id)?.view;
    return view ? { ...view.getBounds(), visible: view.getVisible() } : undefined;
  }

  owns(contents: WebContents): boolean {
    return [...this.entries.values()].some((e) => e.view.webContents === contents);
  }

  async open(id: string, spec: PreviewSpec): Promise<void> {
    const win = this.window();
    if (!win) throw new Error('no_window');
    if (!isAllowedPreviewUrl(spec.url, this.prototypesRoot()) || spec.url.startsWith('data:')) throw new Error('url_not_allowed');
    let entry = this.entries.get(id);
    if (!entry) {
      const partition = `preview-${id}`; // in-memory: nothing persists between runs
      const ses = session.fromPartition(partition);
      ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
      ses.setPermissionCheckHandler(() => false);
      ses.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !isAllowedPreviewUrl(details.url, this.prototypesRoot()) }));
      // plugins: Chromium's built-in PDF viewer for document previews (zoom, page navigation).
      const view = new WebContentsView({ webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false, plugins: true } });
      view.webContents.setVisualZoomLevelLimits(1, 4).catch(() => undefined); // pinch zoom
      view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      view.webContents.on('will-navigate', (event, url) => {
        if (!isAllowedPreviewUrl(url, this.prototypesRoot())) event.preventDefault();
      });
      view.setBackgroundColor('#ffffff');
      win.contentView.addChildView(view);
      entry = { view, spec, box: null };
      this.entries.set(id, entry);
      // A renderer must exist before DevTools emulation commands are accepted.
      await view.webContents.loadURL('about:blank').catch(() => undefined);
    }
    // Each wait below can outlive the preview: a closed view has no page to work on.
    const closed = () => this.entries.get(id) !== entry;
    if (closed()) return;
    entry.spec = spec;
    entry.view.setVisible(!this.hidden && entry.box !== null);
    await this.applyEmulation(entry);
    if (closed()) return;
    await entry.view.webContents.loadURL(spec.url).catch(() => undefined);
    if (!closed()) this.layout(entry);
  }

  /** Locale and theme are applied through DevTools Protocol; a locale change needs a reload to take effect. */
  async update(id: string, spec: PreviewSpec, reload: boolean): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    const urlChanged = spec.url !== entry.spec.url;
    if (urlChanged && !isAllowedPreviewUrl(spec.url, this.prototypesRoot())) throw new Error('url_not_allowed');
    entry.spec = spec;
    await this.applyEmulation(entry);
    if (this.entries.get(id) !== entry) return;
    this.layout(entry);
    if (urlChanged) await entry.view.webContents.loadURL(spec.url).catch(() => undefined);
    else if (reload) entry.view.webContents.reload();
  }

  setBox(id: string, box: PreviewBounds | null): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.box = box;
    this.layout(entry);
  }

  /** Native views sit above the page, so they hide while a dialog is open. */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    for (const entry of this.entries.values()) entry.view.setVisible(!hidden && entry.box !== null);
  }

  /** What the page shows at a point (0–1 across the page): its tag, text and React components, as plain text. */
  async elementAt(id: string, x: number, y: number): Promise<string | null> {
    const entry = this.entries.get(id);
    if (!entry || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
    const found: unknown = await entry.view.webContents
      .executeJavaScript(
        `(() => {
          const el = document.elementFromPoint(${x} * innerWidth, ${y} * innerHeight);
          if (!el) return null;
          const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
          const names = [];
          for (let f = key && el[key]; f && names.length < 5; f = f.return) { const n = typeof f.type === 'function' && (f.type.displayName || f.type.name); if (n && names[names.length - 1] !== n) names.push(n); }
          const attr = (n) => el.getAttribute(n) ? ' ' + n + '="' + el.getAttribute(n).slice(0, 80) + '"' : '';
          return '<' + el.tagName.toLowerCase() + attr('id') + attr('class') + attr('data-testid') + '> ' + (el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 80) + (names.length ? ' (' + names.join(' < ') + ')' : '');
        })()`,
      )
      .catch(() => null);
    return typeof found === 'string' ? found.replace(/[\r\n`]/g, ' ').slice(0, 400) : null;
  }

  async capture(id: string): Promise<Buffer | null> {
    const entry = this.entries.get(id);
    if (!entry) return null;
    const image = await entry.view.webContents.capturePage();
    return image.toPNG();
  }

  close(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.window()?.contentView.removeChildView(entry.view);
    entry.view.webContents.close();
    this.entries.delete(id);
  }

  closeAll(): void {
    for (const id of [...this.entries.keys()]) this.close(id);
  }

  private layout(entry: Entry): void {
    const { box, spec } = entry;
    if (!box || box.width < 10 || box.height < 10) {
      entry.view.setVisible(false);
      return;
    }
    const device = DEVICES.find((d) => d.id === spec.device) ?? DEVICES[0]!;
    const width = spec.landscape ? device.height : device.width;
    const height = spec.landscape ? device.width : device.height;
    // Scale the whole device to fit; the page still lays out at the device's CSS width.
    const scale = Math.min(1, box.width / width, box.height / height);
    const w = Math.round(width * scale);
    const h = Math.round(height * scale);
    entry.view.setBounds({ x: Math.round(box.x + (box.width - w) / 2), y: Math.round(box.y + (box.height - h) / 2), width: w, height: h });
    // Zoom from the rounded size, so the page's CSS width stays exactly the device width.
    entry.view.webContents.setZoomFactor(w / width);
    entry.view.setVisible(!this.hidden);
  }

  private async applyEmulation(entry: Entry): Promise<void> {
    const wc = entry.view.webContents;
    const device = DEVICES.find((d) => d.id === entry.spec.device) ?? DEVICES[0]!;
    const send = (method: string, params: object) =>
      Promise.race([wc.debugger.sendCommand(method, params), new Promise((_, reject) => setTimeout(() => reject(new Error(`${method} timed out`)), 3000))]).catch(() => undefined);
    try {
      if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
    } catch {
      return; // emulation is best effort; the page still loads
    }
    const ua = wc.getUserAgent();
    await send('Emulation.setLocaleOverride', {}); // clear the previous one
    await send('Emulation.setLocaleOverride', { locale: entry.spec.locale });
    await send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: entry.spec.locale });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: entry.spec.colorScheme }] });
    await send('Emulation.setTouchEmulationEnabled', { enabled: device.mobile, maxTouchPoints: device.mobile ? 5 : 0 });
  }
}

export function fileUrl(path: string): string {
  return pathToFileURL(path).href;
}
