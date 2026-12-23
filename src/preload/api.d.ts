import type { RunAppResult } from '@shared/mobile';
import type { TerminalEvent, TerminalInfo } from '@shared/terminal';
import type { GitHubRepo, GitHubStatus } from '@shared/github';
import type { CoreEventMessage, CoreMethods, CoreMethod, MenuCommand, Preferences } from '../shared/types';
import type { Repository } from '../shared/tasks';
import type { DocumentEntry, PreviewBounds, PreviewSpec } from '../shared/preview';
import type { ExportDraft, ExportRequest } from '../shared/export';
import type { DeviceInfo, DeviceInput, DeviceTarget, TrimRange } from '../shared/recording';

export interface SynapseApi {
  platform: string;
  request<M extends CoreMethod>(method: M, params: CoreMethods[M]['params']): Promise<CoreMethods[M]['result']>;
  onPreferencesChanged(listener: (prefs: Preferences) => void): () => void;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
  onCoreEvent(listener: (event: CoreEventMessage) => void): () => void;
  /** Opens the native folder picker; returns the connected repository or null if cancelled. */
  pickRepository(): Promise<Repository | null>;
  github: {
    status(): Promise<GitHubStatus & { parent: string }>;
    repos(): Promise<GitHubRepo[]>;
    chooseParent(): Promise<string>;
    clone(fullName: string): Promise<Repository>;
  };
  /** Saves a memory backup through the native save dialog; returns the path or null. */
  exportMemory(): Promise<string | null>;
  exports: {
    create(request: ExportRequest): Promise<ExportDraft>;
    render(draftId: string, redacted: string[]): Promise<ExportDraft>;
    save(draftId: string, fileName: string, editedPng?: string): Promise<string | null>;
    discard(draftId: string): Promise<void>;
  };
  documents: {
    open(): Promise<DocumentEntry | null>;
    list(): Promise<DocumentEntry[]>;
    remove(id: string): Promise<void>;
  };
  recorder: {
    ffmpeg(): Promise<boolean>;
    arm(ids: string[]): Promise<number>;
    disarm(): Promise<void>;
    exportWeb(webm: ArrayBuffer, trim: TrimRange, name: string): Promise<string | null>;
    indicators(id: string, on: boolean): Promise<void>;
    devices(): Promise<DeviceTarget[]>;
    openSimulator(udid: string): Promise<void>;
    deviceStart(target: DeviceTarget): Promise<string>;
    devicePause(id: string): Promise<void>;
    deviceResume(id: string): Promise<void>;
    deviceFinish(id: string, trim: TrimRange): Promise<{ path: string; bytes: ArrayBuffer }>;
    deviceSave(id: string, path: string, name: string): Promise<string | null>;
    deviceDiscard(id: string): Promise<void>;
  };
  devices: {
    list(): Promise<DeviceInfo[]>;
    boot(id: string, window: boolean): Promise<void>;
    shutdown(id: string): Promise<void>;
    window(id: string): Promise<void>;
    frame(device: DeviceInfo): Promise<string | null>;
    input(device: DeviceInfo, input: DeviceInput): Promise<void>;
    locale(device: DeviceInfo, locale: string): Promise<void>;
    openUrl(id: string, url: string): Promise<void>;
    /** Opens the repository's mobile app on a device, connected to its bundler. */
    runApp(id: string, repoId: string): Promise<RunAppResult>;
  };
  visual: {
    baseline(id: string, key: string): Promise<boolean>;
    compare(id: string, key: string): Promise<{ missing: boolean; sameSize?: boolean; percent?: number; changed?: number; image?: string | null }>;
  };
  storage: {
    report(): Promise<{ database: number; folders: { key: string; bytes: number; files: number }[] }>;
    clean(keys: string[]): Promise<boolean>;
  };
  /** The user's own shells. */
  terminal: {
    create(repoId: string, cols: number, rows: number): Promise<TerminalInfo>;
    write(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    close(id: string): void;
    onEvent(listener: (event: TerminalEvent) => void): () => void;
  };
  preview: {
    open(id: string, spec: PreviewSpec): Promise<void>;
    update(id: string, spec: PreviewSpec, reload: boolean): Promise<void>;
    box(id: string, box: PreviewBounds | null): Promise<void>;
    close(id: string): Promise<void>;
    hidden(hidden: boolean): Promise<void>;
    screenshot(id: string, name: string): Promise<string | null>;
    /** The page as a PNG data URL. */
    capture(id: string): Promise<string | null>;
    /** A short description of what is at a point, 0–1 across the page. */
    elementAt(id: string, x: number, y: number): Promise<string | null>;
  };
}

declare global {
  interface Window {
    synapse: SynapseApi;
  }
}
