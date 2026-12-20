// Main process: window, native menu, security baseline and the IPC broker between renderer and core.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, type IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import type { CoreMethod, Locale, Preferences } from '@shared/types';
import { isCoreMethod } from '@shared/types';
import { startCore, type CoreClient } from './core-client';
import { buildMenu } from './menu';
import { applySecurityBaseline, isAllowedAppUrl } from './security';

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
  applySecurityBaseline(devServerUrl);
  core = await startCore({
    dbPath: join(app.getPath('userData'), 'synapse.db'),
    onEvent: (event) => mainWindow?.webContents.send('core:event', event),
  });
  registerIpc();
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

app.on('will-quit', () => core?.stop());
