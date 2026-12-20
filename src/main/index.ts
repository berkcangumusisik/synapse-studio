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
import type { ExportRequest } from '@shared/export';
import type { PreviewBounds, PreviewSpec } from '@shared/preview';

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
  win.once('ready-to-show', () => win.show());
  if (devServerUrl) void win.loadURL(devServerUrl);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = undefined;
  });
  return win;
}

app.whenReady().then(async () => {
  applySecurityBaseline(devServerUrl, (contents) => previews.owns(contents));
  core = await startCore({
    dbPath: join(app.getPath('userData'), 'synapse.db'),
    onEvent: (event) => mainWindow?.webContents.send('core:event', event),
  });
  registerIpc();
  prototypesRoot = await core.request('prototypes.root', undefined);
  exporter.cleanup();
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

app.on('will-quit', () => {
  previews.closeAll();
  core?.stop();
});
