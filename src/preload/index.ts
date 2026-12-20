// Preload bridge: the renderer's only door to the rest of the app. It exposes a small typed API and
// refuses any core method that is not on the allowlist (the main process checks again).
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { CoreMethods, CoreMethod, MenuCommand, Preferences } from '@shared/types';
import { isCoreMethod } from '@shared/types';
import type { SynapseApi } from './api';

const api: SynapseApi = {
  platform: process.platform,
  request<M extends CoreMethod>(method: M, params: CoreMethods[M]['params']) {
    if (!isCoreMethod(method)) return Promise.reject(new Error('Method not allowed'));
    return ipcRenderer.invoke('core:request', method, params) as Promise<CoreMethods[M]['result']>;
  },
  onPreferencesChanged(listener: (prefs: Preferences) => void) {
    const handler = (_e: IpcRendererEvent, prefs: Preferences) => listener(prefs);
    ipcRenderer.on('prefs:changed', handler);
    return () => ipcRenderer.off('prefs:changed', handler);
  },
  onMenuCommand(listener: (command: MenuCommand) => void) {
    const handler = (_e: IpcRendererEvent, command: MenuCommand) => listener(command);
    ipcRenderer.on('menu:command', handler);
    return () => ipcRenderer.off('menu:command', handler);
  },
};

contextBridge.exposeInMainWorld('synapse', api);
