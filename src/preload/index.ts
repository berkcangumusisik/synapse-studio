// Preload bridge: the renderer's only door to the rest of the app. It exposes a small typed API and
// refuses any core method that is not on the allowlist (the main process checks again).
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { CoreEventMessage, CoreMethods, CoreMethod, MenuCommand, Preferences } from '@shared/types';
import type { Repository } from '@shared/tasks';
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
  onCoreEvent(listener: (event: CoreEventMessage) => void) {
    const handler = (_e: IpcRendererEvent, event: CoreEventMessage) => listener(event);
    ipcRenderer.on('core:event', handler);
    return () => ipcRenderer.off('core:event', handler);
  },
  pickRepository() {
    return ipcRenderer.invoke('app:pickRepository') as Promise<Repository | null>;
  },
  exportMemory() {
    return ipcRenderer.invoke('app:exportMemory') as Promise<string | null>;
  },
  exports: {
    create: (request) => ipcRenderer.invoke('export:create', request),
    render: (draftId, redacted) => ipcRenderer.invoke('export:render', draftId, redacted),
    save: (draftId, fileName, editedPng) => ipcRenderer.invoke('export:save', draftId, fileName, editedPng),
    discard: (draftId) => ipcRenderer.invoke('export:discard', draftId),
  },
  documents: {
    open: () => ipcRenderer.invoke('documents:open'),
    list: () => ipcRenderer.invoke('documents:list'),
    remove: (id) => ipcRenderer.invoke('documents:remove', id),
  },
  preview: {
    open: (id, spec) => ipcRenderer.invoke('preview:open', id, spec),
    update: (id, spec, reload) => ipcRenderer.invoke('preview:update', id, spec, reload),
    box: (id, box) => ipcRenderer.invoke('preview:box', id, box),
    close: (id) => ipcRenderer.invoke('preview:close', id),
    hidden: (hidden) => ipcRenderer.invoke('preview:hidden', hidden),
    screenshot: (id, name) => ipcRenderer.invoke('preview:screenshot', id, name),
  },
};

contextBridge.exposeInMainWorld('synapse', api);
