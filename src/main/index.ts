// Main process: window, native menu, security baseline and the IPC broker between renderer and core.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, type IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import type { CoreMethod, Locale, Preferences } from '@shared/types';
import { isCoreMethod } from '@shared/types';
import { startCore, type CoreClient } from './core-client';
import { buildMenu } from './menu';
import { applySecurityBaseline, isAllowedAppUrl } from './security';
import { PreviewManager } from './preview';
import { Exporter } from './exporter';
import { Documents } from './documents';
import { Recorder } from './recorder';
import { Terminals } from './terminal';
import { DeviceHub } from './devices';
import { compareBitmaps } from './visual-diff';
import { nativeImage } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync as writeFileSyncNode } from 'node:fs';
import { session } from 'electron';
import { execFile } from 'node:child_process';
import { copyFileSync, readFileSync } from 'node:fs';
import type { DeviceInfo, DeviceInput, DeviceTarget, TrimRange } from '@shared/recording';
import type { ExportRequest } from '@shared/export';
import type { PreviewBounds, PreviewSpec } from '@shared/preview';
import { cloneRepo, defaultCloneParent, githubRepos, githubStatus } from './github';

app.setName('Synapse Studio');
// Tests and contributors can point the app at a throwaway data folder; real data is never touched.
if (process.env.SYNAPSE_USER_DATA) app.setPath('userData', process.env.SYNAPSE_USER_DATA);

const devServerUrl = process.env.ELECTRON_RENDERER_URL;
const isDev = Boolean(devServerUrl);


/** Inspectable from end-to-end tests: which core methods the renderer asked for, in order. */
const requestLog: string[] = [];
(globalThis as { __synapseRequestLog?: string[] }).__synapseRequestLog = requestLog;

let core: CoreClient | undefined;
let mainWindow: BrowserWindow | undefined;
let prefs: Preferences | undefined;
let prototypesRoot = '';
const appFolder = (name: string) => join(app.getPath('userData'), name);
const exporter = new Exporter(() => appFolder('exports'), () => prototypesRoot);
const documents = new Documents(() => appFolder('documents'));
const recorder = new Recorder(() => appFolder('recordings'));
const deviceHub = new DeviceHub();
const terminals = new Terminals((event) => mainWindow?.webContents.send('terminal:event', event));
/** Preview ids the next getDisplayMedia calls may capture, in order. Empty: capture is refused. */
let captureQueue: string[] = [];
const previews = new PreviewManager(() => mainWindow, () => [prototypesRoot, exporter.draftsRoot(), documents.root()]);
(globalThis as { __synapsePreviews?: PreviewManager }).__synapsePreviews = previews;

const systemLocale = (): Locale => (app.getPreferredSystemLanguages()[0]?.toLowerCase().startsWith('tr') ? 'tr' : 'en');
const menuLocale = (): Locale => prefs?.locale ?? systemLocale();

function applyPreferences(next: Preferences): void {
  const localeChanged = next.locale !== prefs?.locale;
  prefs = next;
  nativeTheme.themeSource = next.theme;
  if (localeChanged) refreshMenu();
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('prefs:changed', next);
}

function refreshMenu(): void {
  Menu.setApplicationMenu(
    buildMenu({
      locale: menuLocale(),
      isDev,
      window: () => mainWindow,
      setLocale: (locale) => void setPreferences({ locale }),
    }),
  );
}

async function setPreferences(patch: Partial<Preferences>): Promise<Preferences> {
  if (!core) throw new Error('Core not ready');
  const next = await core.request('prefs.set', patch);
  applyPreferences(next);
  return next;
}

function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url;
  return Boolean(url) && isAllowedAppUrl(url!, devServerUrl) && event.sender === mainWindow?.webContents;
}

function registerIpc(): void {
  ipcMain.handle('core:request', async (event, method: unknown, params: unknown) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted sender');
    if (!isCoreMethod(method)) throw new Error('Method not allowed');
    requestLog.push(method);
    if (method === 'prefs.set') return setPreferences((params ?? {}) as Partial<Preferences>);
    return core!.request(method as CoreMethod, params as never);
  });

  // Previews: the renderer reports where the preview area is; main owns the native views.
  const trusted = (event: IpcMainInvokeEvent) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted sender');
  };
  ipcMain.handle('preview:open', (event, id: string, spec: PreviewSpec) => (trusted(event), previews.open(String(id), spec)));
  ipcMain.handle('preview:update', (event, id: string, spec: PreviewSpec, reload: boolean) => (trusted(event), previews.update(String(id), spec, Boolean(reload))));
  ipcMain.handle('preview:box', (event, id: string, box: PreviewBounds | null) => (trusted(event), previews.setBox(String(id), box)));
  ipcMain.handle('preview:close', (event, id: string) => (trusted(event), previews.close(String(id))));
  ipcMain.handle('preview:hidden', (event, hidden: boolean) => (trusted(event), previews.setHidden(Boolean(hidden))));
  // For marking a place on the screen: the picture stays in the app, nothing is saved.
  ipcMain.handle('preview:capture', async (event, id: string) => {
    trusted(event);
    const png = await previews.capture(String(id));
    return png ? `data:image/png;base64,${png.toString('base64')}` : null;
  });
  ipcMain.handle('preview:elementAt', (event, id: string, x: number, y: number) => (trusted(event), previews.elementAt(String(id), Number(x), Number(y))));
  ipcMain.handle('preview:screenshot', async (event, id: string, name: string) => {
    trusted(event);
    const png = await previews.capture(String(id));
    if (!png || !mainWindow) return null;
    const safe = String(name).replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 80) || 'preview';
    const target = process.env.SYNAPSE_TEST_SAVE_PATH
      ? { canceled: false, filePath: process.env.SYNAPSE_TEST_SAVE_PATH }
      : await dialog.showSaveDialog(mainWindow, { defaultPath: `${safe}.png`, filters: [{ name: 'PNG', extensions: ['png'] }] });
    if (target.canceled || !target.filePath) return null;
    await writeFile(target.filePath, png);
    return target.filePath;
  });

  // Exports: built from allowlisted content, previewed as a draft, saved only where the user chooses.
  ipcMain.handle('export:create', async (event, request: ExportRequest) => {
    trusted(event);
    const sections = await core!.request('export.content', { items: request.items });
    return exporter.create(request, sections);
  });
  ipcMain.handle('export:render', (event, draftId: string, redacted: string[]) => (trusted(event), exporter.render(String(draftId), (redacted ?? []).map(String))));
  ipcMain.handle('export:discard', (event, draftId: string) => (trusted(event), exporter.discard(String(draftId))));
  ipcMain.handle('export:save', async (event, draftId: string, fileName: string, editedPng?: string) => {
    trusted(event);
    if (!mainWindow) return null;
    const ext = String(fileName).split('.').pop() ?? 'pdf';
    const target = process.env.SYNAPSE_TEST_SAVE_PATH
      ? { canceled: false, filePath: process.env.SYNAPSE_TEST_SAVE_PATH }
      : await dialog.showSaveDialog(mainWindow, { defaultPath: String(fileName), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (target.canceled || !target.filePath) return null;
    exporter.save(String(draftId), target.filePath, editedPng);
    return target.filePath;
  });

  // Documents for device preview: copied into an app-owned folder (Markdown rendered to HTML).
  ipcMain.handle('documents:open', async (event) => {
    trusted(event);
    if (!mainWindow) return null;
    const picked = process.env.SYNAPSE_TEST_PICK_DOCUMENT
      ? { canceled: false, filePaths: [process.env.SYNAPSE_TEST_PICK_DOCUMENT] }
      : await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: [{ name: 'Documents', extensions: ['pdf', 'md', 'markdown', 'html', 'htm', 'txt'] }] });
    if (picked.canceled || !picked.filePaths[0]) return null;
    return documents.add(picked.filePaths[0]);
  });
  ipcMain.handle('documents:list', (event) => (trusted(event), documents.list()));
  ipcMain.handle('documents:remove', (event, id: string) => (trusted(event), documents.remove(String(id))));

  // Recording: arm exact previews, transcode in the user's ffmpeg, save where the user chooses.
  const saveRecording = async (source: string, name: string) => {
    if (!mainWindow) return null;
    const target = process.env.SYNAPSE_TEST_SAVE_PATH
      ? { canceled: false, filePath: process.env.SYNAPSE_TEST_SAVE_PATH }
      : await dialog.showSaveDialog(mainWindow, { defaultPath: `${String(name).replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 80) || 'recording'}.mp4`, filters: [{ name: 'MP4', extensions: ['mp4'] }] });
    if (target.canceled || !target.filePath) return null;
    copyFileSync(source, target.filePath);
    recorder.discard(source);
    return target.filePath;
  };
  ipcMain.handle('recorder:ffmpeg', async (event) => (trusted(event), Boolean(await recorder.findFfmpeg())));
  ipcMain.handle('recorder:arm', (event, ids: string[]) => {
    trusted(event);
    captureQueue = (ids ?? []).map(String).filter((id) => previews.webContents(id));
    return captureQueue.length;
  });
  ipcMain.handle('recorder:disarm', (event) => (trusted(event), (captureQueue = []), null));
  ipcMain.handle('recorder:exportWeb', async (event, webm: ArrayBuffer, trim: TrimRange, name: string) => {
    trusted(event);
    const mp4 = await recorder.transcodeWeb(Buffer.from(webm), trim ?? {});
    const saved = await saveRecording(mp4, name);
    if (!saved) recorder.discard(mp4);
    return saved;
  });
  ipcMain.handle('recorder:indicators', (event, id: string, on: boolean) => {
    trusted(event);
    const wc = previews.webContents(String(id));
    // A visual-only overlay in the preview page while recording; removed afterwards. App files are untouched.
    return wc?.executeJavaScript(on ? TOUCH_INDICATORS_ON : TOUCH_INDICATORS_OFF).catch(() => undefined);
  });
  ipcMain.handle('recorder:devices', async (event) => (trusted(event), recorder.listDevices()));
  ipcMain.handle('recorder:openSimulator', (event, udid: string) => {
    trusted(event);
    execFile('/usr/bin/open', ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', String(udid)]);
  });
  ipcMain.handle('recorder:deviceStart', (event, target: DeviceTarget) => (trusted(event), recorder.startDevice(target)));
  ipcMain.handle('recorder:devicePause', (event, id: string) => (trusted(event), recorder.pauseDevice(String(id))));
  ipcMain.handle('recorder:deviceResume', (event, id: string) => (trusted(event), recorder.resumeDevice(String(id))));
  ipcMain.handle('recorder:deviceFinish', async (event, id: string, trim: TrimRange) => {
    trusted(event);
    const path = await recorder.finishDevice(String(id), trim ?? {});
    return { path, bytes: readFileSync(path).buffer };
  });
  ipcMain.handle('recorder:deviceSave', async (event, id: string, path: string, name: string) => {
    trusted(event);
    const saved = await saveRecording(String(path), name);
    if (saved) recorder.discardDevice(String(id));
    return saved;
  });
  ipcMain.handle('recorder:deviceDiscard', (event, id: string) => (trusted(event), recorder.discardDevice(String(id))));

  // Real simulators and emulators: listed from the SDKs, booted only on request, shown live in the app.
  const findDevice = async (id: string) => {
    const device = (await deviceHub.list()).find((d) => d.id === String(id) || d.avd === String(id));
    if (!device) throw new Error('device_not_found');
    return device;
  };
  ipcMain.handle('devices:list', async (event) => (trusted(event), deviceHub.list()));
  ipcMain.handle('devices:boot', async (event, id: string, window: boolean) => (trusted(event), deviceHub.boot(await findDevice(id), { window: Boolean(window) })));
  ipcMain.handle('devices:shutdown', async (event, id: string) => (trusted(event), deviceHub.shutdown(await findDevice(id))));
  ipcMain.handle('devices:window', async (event, id: string) => (trusted(event), deviceHub.openWindow(await findDevice(id))));
  ipcMain.handle('devices:frame', async (event, device: DeviceInfo) => {
    trusted(event);
    const frame = await deviceHub.frame(device);
    return frame ? `data:${frame.mime};base64,${frame.data.toString('base64')}` : null;
  });
  ipcMain.handle('devices:input', async (event, device: DeviceInfo, input: DeviceInput) => (trusted(event), deviceHub.input(device, input)));
  ipcMain.handle('devices:openUrl', async (event, id: string, url: string) => (trusted(event), deviceHub.openUrl(await findDevice(id), String(url))));
  // The app is found by the core from the repository's own files; the page only names the repository.
  ipcMain.handle('devices:runApp', async (event, id: string, repoId: string) => {
    trusted(event);
    const app = await core!.request('mobile.detect', { repoId: String(repoId) });
    if (!app) throw new Error('not_a_mobile_app');
    return deviceHub.runApp(await findDevice(id), app);
  });
  ipcMain.handle('devices:locale', async (event, device: DeviceInfo, locale: string) => (trusted(event), deviceHub.setLocale(device, String(locale))));

  // Visual regression: baselines are app-owned PNGs keyed by source, device, locale and theme.
  const baselinePath = (key: string) => join(appFolder('visual'), `${createHash('sha256').update(String(key)).digest('hex').slice(0, 24)}.png`);
  ipcMain.handle('visual:baseline', async (event, id: string, key: string) => {
    trusted(event);
    const png = await previews.capture(String(id));
    if (!png) return false;
    mkdirSync(appFolder('visual'), { recursive: true });
    writeFileSyncNode(baselinePath(key), png);
    return true;
  });
  ipcMain.handle('visual:compare', async (event, id: string, key: string) => {
    trusted(event);
    const file = baselinePath(key);
    if (!existsSync(file)) return { missing: true };
    const png = await previews.capture(String(id));
    if (!png) return { missing: true };
    // Both decoded the same way (scale factor 1), so sizes are compared in pixels.
    const base = nativeImage.createFromBuffer(readFileSync(file), { scaleFactor: 1 });
    let now = nativeImage.createFromBuffer(png, { scaleFactor: 1 });
    const b = base.getSize();
    const c = now.getSize();
    // The preview may be drawn a few pixels larger or smaller (panel layout): same aspect ratio is rescaled.
    if ((b.width !== c.width || b.height !== c.height) && Math.abs(b.width / b.height - c.width / c.height) < 0.01) now = now.resize({ width: b.width, height: b.height, quality: 'best' });
    const { width, height } = now.getSize();
    if (b.width !== width || b.height !== height) return { missing: false, sameSize: false, percent: 100, changed: width * height, image: null };
    const result = compareBitmaps(base.toBitmap({ scaleFactor: 1 }), now.toBitmap({ scaleFactor: 1 }), width, height, 40);
    const image = result.overlay ? nativeImage.createFromBitmap(result.overlay, { width, height, scaleFactor: 1 }).toDataURL() : null;
    return { missing: false, sameSize: result.sameSize, percent: result.percent, changed: result.changed, image };
  });

  // Storage: sizes of the app's own folders, and cleanup of the chosen ones only (never user files).
  const STORAGE: Record<string, string> = { drafts: 'exports/drafts', recordings: 'recordings', documents: 'documents', visual: 'visual', attachments: 'attachments', prototypes: 'prototypes' };
  const sizeOf = (dir: string): { bytes: number; files: number } => {
    let bytes = 0;
    let files = 0;
    const walk = (p: string) => {
      let st;
      try {
        st = statSync(p);
      } catch {
        return;
      }
      if (st.isDirectory()) for (const name of readdirSync(p)) walk(join(p, name));
      else {
        bytes += st.size;
        files++;
      }
    };
    walk(dir);
    return { bytes, files };
  };
  ipcMain.handle('storage:report', (event) => {
    trusted(event);
    const db = sizeOf(join(app.getPath('userData'), 'synapse.db'));
    return { database: db.bytes, folders: Object.entries(STORAGE).map(([key, rel]) => ({ key, ...sizeOf(join(app.getPath('userData'), rel)) })) };
  });
  ipcMain.handle('storage:clean', (event, keys: string[]) => {
    trusted(event);
    // Prototypes have database records; they are deleted per set in the Prototypes tab, not here.
    for (const key of (keys ?? []).map(String).filter((k) => k in STORAGE && k !== 'prototypes')) {
      const dir = join(app.getPath('userData'), STORAGE[key]!);
      for (const name of existsSync(dir) ? readdirSync(dir) : []) rmSync(join(dir, name), { recursive: true, force: true });
    }
    return true;
  });

  // The user's own shells. The renderer names a connected repository, never a folder.
  ipcMain.handle('terminal:create', async (event, repoId: string, cols: number, rows: number) => {
    trusted(event);
    const repo = (await core!.request('repos.list', undefined)).find((r) => r.id === String(repoId));
    if (!repo) throw new Error('unknown_repository');
    return terminals.create(repo, cols, rows);
  });
  ipcMain.handle('terminal:write', (event, id: string, data: string) => (trusted(event), terminals.write(String(id), String(data))));
  ipcMain.handle('terminal:resize', (event, id: string, cols: number, rows: number) => (trusted(event), terminals.resize(String(id), cols, rows)));
  ipcMain.handle('terminal:close', (event, id: string) => (trusted(event), terminals.close(String(id))));

  // Memory backup: saved where the user chooses; nothing else is written.
  ipcMain.handle('app:exportMemory', async (event) => {
    if (!isTrustedSender(event) || !mainWindow) throw new Error('Untrusted sender');
    const content = await core!.request('memory.export', undefined);
    const target = process.env.SYNAPSE_TEST_SAVE_PATH
      ? { canceled: false, filePath: process.env.SYNAPSE_TEST_SAVE_PATH }
      : await dialog.showSaveDialog(mainWindow, { defaultPath: 'synapse-memory.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (target.canceled || !target.filePath) return null;
    await writeFile(target.filePath, content, { mode: 0o600 });
    return target.filePath;
  });

  // Adding a repository always goes through the native folder picker; the renderer cannot name a path.
  ipcMain.handle('app:pickRepository', async (event) => {
    if (!isTrustedSender(event) || !mainWindow) throw new Error('Untrusted sender');
    const testPick = process.env.SYNAPSE_TEST_PICK_FOLDER;
    const picked = testPick
      ? { canceled: false, filePaths: [testPick] }
      : await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
    if (picked.canceled || !picked.filePaths[0]) return null;
    requestLog.push('repos.add');
    return core!.request('repos.add', { path: picked.filePaths[0] });
  });

  // GitHub: list the signed-in account's repositories and clone one into a folder the user picked here.
  let cloneParent: string | null = null;
  ipcMain.handle('github:status', async (event) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted sender');
    return { ...(await githubStatus()), parent: cloneParent ?? defaultCloneParent() };
  });
  ipcMain.handle('github:repos', async (event) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted sender');
    return githubRepos();
  });
  ipcMain.handle('github:chooseParent', async (event) => {
    if (!isTrustedSender(event) || !mainWindow) throw new Error('Untrusted sender');
    const picked = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'], defaultPath: cloneParent ?? defaultCloneParent() });
    if (!picked.canceled && picked.filePaths[0]) cloneParent = picked.filePaths[0];
    return cloneParent ?? defaultCloneParent();
  });
  ipcMain.handle('github:clone', async (event, fullName: unknown) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted sender');
    if (typeof fullName !== 'string') throw new Error('invalid_name');
    const path = await cloneRepo(fullName, cloneParent ?? defaultCloneParent());
    requestLog.push('repos.add');
    return core!.request('repos.add', { path });
  });
}

function createWindow(): BrowserWindow {
  const isMac = process.platform === 'darwin';
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Synapse Studio',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#16171a' : '#fafafa',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  if (process.env.SYNAPSE_TEST_QUIET === '1') {
    // Automated tests: the window renders normally but is invisible and never takes focus,
    // so test runs do not flash windows on the developer's screen.
    win.setOpacity(0);
    win.setIgnoreMouseEvents(true);
    win.once('ready-to-show', () => win.showInactive());
  } else win.once('ready-to-show', () => win.show());
  if (devServerUrl) void win.loadURL(devServerUrl);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  // A reloaded or closed page can no longer show its shells.
  win.webContents.on('did-navigate', () => terminals.closeAll());
  win.on('closed', () => {
    terminals.closeAll();
    if (mainWindow === win) mainWindow = undefined;
  });
  return win;
}

app.whenReady().then(async () => {
  applySecurityBaseline(
    devServerUrl,
    (contents) => previews.owns(contents),
    (contents, permission) => captureQueue.length > 0 && contents === mainWindow?.webContents && ['media', 'display-capture'].includes(permission),
  );
  // Only an armed preview's own frame can be captured; there is no path to the screen or other windows.
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const id = captureQueue.shift();
    const frame = id ? previews.webContents(id)?.mainFrame : undefined;
    if (!frame || request.frame?.top !== mainWindow?.webContents.mainFrame) return callback({});
    callback({ video: frame });
  });
  core = await startCore({
    dbPath: join(app.getPath('userData'), 'synapse.db'),
    onEvent: (event) => mainWindow?.webContents.send('core:event', event),
  });
  registerIpc();
  prototypesRoot = await core.request('prototypes.root', undefined);
  exporter.cleanup();
  recorder.cleanup();
  applyPreferences(await core.request('prefs.get', undefined));
  refreshMenu();
  mainWindow = createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

let quitting = false;
app.on('before-quit', (event) => {
  // Devices Synapse booted (often headless) are shut down with it; devices the user started stay running.
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  void deviceHub
    .shutdownAllStarted()
    .catch(() => undefined)
    .finally(() => {
      deviceHub.dispose();
      app.quit();
    });
});

app.on('will-quit', () => {
  terminals.closeAll();
  previews.closeAll();
  core?.stop();
});

const TOUCH_INDICATORS_ON = `(() => {
  if (window.__synapseTouches) return;
  const layer = document.createElement('div');
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  document.documentElement.appendChild(layer);
  const show = (e) => {
    const dot = document.createElement('div');
    dot.style.cssText = 'position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:rgba(59,91,219,.35);border:2px solid rgba(59,91,219,.9);transition:opacity .45s,transform .45s;left:' + e.clientX + 'px;top:' + e.clientY + 'px';
    layer.appendChild(dot);
    requestAnimationFrame(() => { dot.style.opacity = '0'; dot.style.transform = 'scale(1.6)'; });
    setTimeout(() => dot.remove(), 500);
  };
  window.addEventListener('pointerdown', show, true);
  window.__synapseTouches = { layer, show };
})()`;
const TOUCH_INDICATORS_OFF = `(() => {
  const t = window.__synapseTouches;
  if (!t) return;
  window.removeEventListener('pointerdown', t.show, true);
  t.layer.remove();
  delete window.__synapseTouches;
})()`;
