// Preload bridge: the renderer's only door to the rest of the app. It exposes a small typed API and
// refuses any core method that is not on the allowlist (the main process checks again).
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { CoreEventMessage, CoreMethods, CoreMethod, MenuCommand, Preferences } from '@shared/types';
import type { Repository } from '@shared/tasks';
import { isCoreMethod } from '@shared/types';
import type { TerminalEvent } from '@shared/terminal';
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
  github: {
    status: () => ipcRenderer.invoke('github:status'),
    repos: () => ipcRenderer.invoke('github:repos'),
    chooseParent: () => ipcRenderer.invoke('github:chooseParent'),
    clone: (fullName) => ipcRenderer.invoke('github:clone', fullName),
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
  recorder: {
    ffmpeg: () => ipcRenderer.invoke('recorder:ffmpeg'),
    arm: (ids) => ipcRenderer.invoke('recorder:arm', ids),
    disarm: () => ipcRenderer.invoke('recorder:disarm'),
    exportWeb: (webm, trim, name) => ipcRenderer.invoke('recorder:exportWeb', webm, trim, name),
    indicators: (id, on) => ipcRenderer.invoke('recorder:indicators', id, on),
    devices: () => ipcRenderer.invoke('recorder:devices'),
    openSimulator: (udid) => ipcRenderer.invoke('recorder:openSimulator', udid),
    deviceStart: (target) => ipcRenderer.invoke('recorder:deviceStart', target),
    devicePause: (id) => ipcRenderer.invoke('recorder:devicePause', id),
    deviceResume: (id) => ipcRenderer.invoke('recorder:deviceResume', id),
    deviceFinish: (id, trim) => ipcRenderer.invoke('recorder:deviceFinish', id, trim),
    deviceSave: (id, path, name) => ipcRenderer.invoke('recorder:deviceSave', id, path, name),
    deviceDiscard: (id) => ipcRenderer.invoke('recorder:deviceDiscard', id),
  },
  devices: {
    list: () => ipcRenderer.invoke('devices:list'),
    boot: (id, window) => ipcRenderer.invoke('devices:boot', id, window),
    shutdown: (id) => ipcRenderer.invoke('devices:shutdown', id),
    window: (id) => ipcRenderer.invoke('devices:window', id),
    frame: (device) => ipcRenderer.invoke('devices:frame', device),
    input: (device, input) => ipcRenderer.invoke('devices:input', device, input),
    locale: (device, locale) => ipcRenderer.invoke('devices:locale', device, locale),
    openUrl: (id, url) => ipcRenderer.invoke('devices:openUrl', id, url),
    runApp: (id, repoId) => ipcRenderer.invoke('devices:runApp', id, repoId),
  },
  visual: {
    baseline: (id, key) => ipcRenderer.invoke('visual:baseline', id, key),
    compare: (id, key) => ipcRenderer.invoke('visual:compare', id, key),
  },
  storage: {
    report: () => ipcRenderer.invoke('storage:report'),
    clean: (keys) => ipcRenderer.invoke('storage:clean', keys),
  },
  terminal: {
    create: (repoId, cols, rows) => ipcRenderer.invoke('terminal:create', repoId, cols, rows),
    write: (id, data) => void ipcRenderer.invoke('terminal:write', id, data),
    resize: (id, cols, rows) => void ipcRenderer.invoke('terminal:resize', id, cols, rows),
    close: (id) => void ipcRenderer.invoke('terminal:close', id),
    onEvent(listener) {
      const handler = (_e: IpcRendererEvent, event: TerminalEvent) => listener(event);
      ipcRenderer.on('terminal:event', handler);
      return () => ipcRenderer.off('terminal:event', handler);
    },
  },
  preview: {
    open: (id, spec) => ipcRenderer.invoke('preview:open', id, spec),
    update: (id, spec, reload) => ipcRenderer.invoke('preview:update', id, spec, reload),
    box: (id, box) => ipcRenderer.invoke('preview:box', id, box),
    close: (id) => ipcRenderer.invoke('preview:close', id),
    hidden: (hidden) => ipcRenderer.invoke('preview:hidden', hidden),
    screenshot: (id, name) => ipcRenderer.invoke('preview:screenshot', id, name),
    capture: (id) => ipcRenderer.invoke('preview:capture', id),
    elementAt: (id, x, y) => ipcRenderer.invoke('preview:elementAt', id, x, y),
  },
};

contextBridge.exposeInMainWorld('synapse', api);
