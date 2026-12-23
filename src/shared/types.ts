// Types shared by the main process, the core utility process, the preload bridge and the renderer.

export const LOCALES = ['tr', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

/** Language for the next agent reply. "follow" uses the interface language. Wired to agents in M2. */
export type ResponseLanguage = 'follow' | Locale;
export type ThemePreference = 'system' | 'light' | 'dark';
export type MotionPreference = 'system' | 'reduce';
export const DARK_THEMES = ['black', 'modern', 'cursor', 'classic', 'warm', 'midnight'] as const;
export type DarkTheme = (typeof DARK_THEMES)[number];

export interface Preferences {
  /** null until the first-launch language choice has been made. */
  locale: Locale | null;
  responseLanguage: ResponseLanguage;
  theme: ThemePreference;
  /** Which dark palette to use when the theme is dark. */
  darkTheme: DarkTheme;
  motion: MotionPreference;
}

export const DEFAULT_PREFERENCES: Preferences = {
  locale: null,
  responseLanguage: 'follow',
  theme: 'dark',
  darkTheme: 'black',
  motion: 'system',
};

import type { AgentStatus, AgentId, ProviderLimits } from './agents';
import type { FileContent, FileEntry, SaveResult } from './files';
import type { EditDecision, Repository, RepoDiff, Task, TaskEvent } from './tasks';
import type { IndexStatus, L10nReport, Memory, MemoryKind, ProjectMap, SearchHit, TextQuery, TextSearchResult } from './project';
import type { DevServerStatus, PrototypeSet, VariantKey } from './preview';
import type { MobileApp } from './mobile';
import type { AppErrorWatch } from './app-errors';
import type { ExportItem, ExportSection } from './export';
import type { ChatPermission, DeveloperRole, Preset, TaskMode } from './modes';

export interface CoreInfo {
  sqliteVersion: string;
  schemaVersion: number;
}

export interface AgentsSnapshot {
  agents: AgentStatus[];
  limits: Partial<Record<AgentId, ProviderLimits>>;
}

/** Every request the renderer may send. The preload bridge and the main process both enforce this list. */
export interface CoreMethods {
  'prefs.get': { params: undefined; result: Preferences };
  'prefs.set': { params: Partial<Preferences>; result: Preferences };
  'core.info': { params: undefined; result: CoreInfo };
  'agents.status': { params: undefined; result: AgentsSnapshot };
  'agents.refresh': { params: undefined; result: AgentsSnapshot };
  'repos.list': { params: undefined; result: Repository[] };
  'repos.update': { params: { id: string; testCommand?: string | null; devCommand?: string | null; baseBranch?: string }; result: Repository | null };
  'repos.remove': { params: { id: string }; result: null };
  'tasks.list': { params: undefined; result: Task[] };
  'tasks.events': { params: { taskId: string }; result: TaskEvent[] };
  'tasks.create': { params: { prompt: string; repoIds: string[]; responseLanguage: ResponseLanguage; mode?: TaskMode }; result: Task };
  'tasks.choosePlan': { params: { taskId: string; agent: string }; result: null };
  'tasks.startPlanning': { params: { taskId: string }; result: null };
  'tasks.revise': { params: { taskId: string; feedback: string }; result: null };
  'tasks.planOnly': { params: { taskId: string }; result: null };
  'tasks.approve': { params: { taskId: string }; result: null };
  'tasks.cancel': { params: { taskId: string }; result: null };
  'tasks.acceptFindings': { params: { taskId: string }; result: null };
  'tasks.diff': { params: { taskId: string }; result: RepoDiff[] };
  'tasks.resume': { params: { taskId: string }; result: null };
  'chat.start': { params: { text: string; repoIds: string[]; permission: ChatPermission; preset: Preset; role?: DeveloperRole; /** JPEG or PNG as a data URL. */ image?: string }; result: Task };
  'chat.send': { params: { taskId: string; text: string; image?: string }; result: null };
  'chat.image': { params: { name: string }; result: string | null };
  'chat.stop': { params: { taskId: string }; result: null };
  'chat.answer': { params: { taskId: string; id: string; decision: EditDecision; feedback?: string }; result: null };
  'chat.options': { params: { taskId: string; permission?: ChatPermission; preset?: Preset }; result: null };
  /** The full text before and after an edit that waits for permission, for the review in the editor. */
  'chat.proposal': { params: { taskId: string; id: string }; result: { path: string; before: string; after: string } | null };
  'chat.rewind': { params: { taskId: string; eventId: number }; result: { restored: string[]; skipped: string[] } };
  /** Comments on a finished task's changes start another fixing round. */
  'tasks.comment': { params: { taskId: string; text: string }; result: null };
  'chat.review': { params: { taskId: string }; result: null };
  'index.status': { params: undefined; result: IndexStatus[] };
  'index.update': { params: { repoId: string }; result: IndexStatus };
  'index.search': { params: { query: string }; result: SearchHit[] };
  'search.text': { params: TextQuery; result: TextSearchResult };
  'memory.list': { params: undefined; result: Memory[] };
  'memory.create': { params: { kind: MemoryKind; text: string; repoId?: string | null; pinned?: boolean }; result: Memory };
  'memory.update': { params: { id: string; text?: string; pinned?: boolean }; result: Memory | null };
  'memory.confirm': { params: { id: string }; result: Memory | null };
  'memory.delete': { params: { id: string }; result: null };
  'servers.list': { params: undefined; result: DevServerStatus[] };
  'servers.start': { params: { repoId: string }; result: DevServerStatus };
  'servers.stop': { params: { repoId: string }; result: null };
  'errors.list': { params: undefined; result: AppErrorWatch[] };
  /** Listens to the app on this device; takes the app's only debugger connection. */
  'errors.watch': { params: { repoId: string; device: { kind: 'ios' | 'android'; name: string } }; result: AppErrorWatch | null };
  'errors.stop': { params: { repoId: string }; result: null };
  'errors.dismiss': { params: { repoId: string; id: string | null }; result: null };
  'mobile.detect': { params: { repoId: string }; result: MobileApp | null };
  'locales.detect': { params: { repoId: string }; result: string[] };
  'l10n.audit': { params: { repoId: string }; result: L10nReport };
  'project.map': { params: { repoId: string }; result: ProjectMap };
  'files.list': { params: { repoId: string; path: string }; result: FileEntry[] };
  'files.read': { params: { repoId: string; path: string }; result: FileContent };
  'files.write': { params: { repoId: string; path: string; text: string; baseHash: string }; result: SaveResult };
  /** Every file git knows or would add, for quick open and @ mentions. */
  'files.paths': { params: { repoId: string }; result: string[] };
  'prototypes.list': { params: undefined; result: PrototypeSet[] };
  'prototypes.create': {
    params: { brief: string; device: string; locale: string; repoId: string | null; variants: { key: VariantKey; provider: 'claude' | 'codex'; model: string; direction: string }[] };
    result: PrototypeSet;
  };
  'prototypes.generate': { params: { id: string }; result: null };
  'prototypes.regenerate': { params: { id: string; key: VariantKey; feedback: string }; result: null };
  'prototypes.combine': { params: { id: string; instructions: string }; result: null };
  'prototypes.note': { params: { id: string; key: VariantKey; text: string }; result: PrototypeSet };
  'prototypes.choose': { params: { id: string; key: VariantKey | null }; result: PrototypeSet };
  'prototypes.stop': { params: { id: string }; result: null };
  'prototypes.delete': { params: { id: string }; result: null };
  'prototypes.entry': { params: { id: string; key: VariantKey }; result: string | null };
}

/** Methods only the main process may call (e.g. after a native folder dialog). */
export interface CoreInternalMethods {
  'repos.add': { params: { path: string }; result: Repository };
  'memory.export': { params: undefined; result: string };
  'prototypes.root': { params: undefined; result: string };
  'export.content': { params: { items: ExportItem[] }; result: ExportSection[] };
}

export type CoreMethod = keyof CoreMethods;
export type AnyCoreMethod = CoreMethod | keyof CoreInternalMethods;
export type AnyCoreMethods = CoreMethods & CoreInternalMethods;

export const CORE_METHODS: readonly CoreMethod[] = [
  'prefs.get', 'prefs.set', 'core.info', 'agents.status', 'agents.refresh', 'repos.list', 'repos.update', 'repos.remove',
  'tasks.list', 'tasks.events', 'tasks.create', 'tasks.startPlanning', 'tasks.revise', 'tasks.planOnly', 'tasks.approve',
  'tasks.cancel', 'tasks.acceptFindings', 'tasks.diff', 'tasks.resume', 'tasks.choosePlan',
  'chat.start', 'chat.send', 'chat.image', 'chat.stop', 'chat.answer', 'chat.options', 'chat.review', 'chat.proposal', 'chat.rewind', 'tasks.comment', 'index.status', 'index.update', 'index.search', 'search.text',
  'memory.list', 'memory.create', 'memory.update', 'memory.confirm', 'memory.delete', 'servers.list', 'servers.start',
  'servers.stop', 'mobile.detect', 'errors.list', 'errors.watch', 'errors.stop', 'errors.dismiss', 'locales.detect', 'l10n.audit', 'project.map', 'files.list', 'files.read', 'files.write', 'files.paths', 'prototypes.list', 'prototypes.create', 'prototypes.generate', 'prototypes.regenerate',
  'prototypes.combine', 'prototypes.note', 'prototypes.choose', 'prototypes.stop', 'prototypes.delete', 'prototypes.entry',
];

export function isCoreMethod(value: unknown): value is CoreMethod {
  return typeof value === 'string' && (CORE_METHODS as readonly string[]).includes(value);
}

export type CoreEventTopic = 'agents' | 'limits' | 'task' | 'task_event' | 'chat_delta' | 'terminal' | 'index' | 'memory' | 'servers' | 'prototypes' | 'app_errors';

export interface CoreEventMessage {
  kind: 'event';
  topic: CoreEventTopic;
  payload: unknown;
}

/** Commands the native menu can send to the renderer. */
export type MenuCommand =
  | 'open-settings'
  | 'open-command-palette'
  | 'quick-open'
  | 'inline-edit'
  | 'save-file'
  | 'close-tab'
  | 'toggle-terminal'
  | 'toggle-navigator'
  | 'toggle-inspector'
  | 'focus-composer';

export interface CoreRequestMessage {
  kind: 'request';
  id: number;
  method: AnyCoreMethod;
  params: unknown;
}

export type CoreResponseMessage =
  | { kind: 'response'; id: number; ok: true; result: unknown }
  | { kind: 'response'; id: number; ok: false; error: string };

export interface CoreReadyMessage {
  kind: 'ready';
}
