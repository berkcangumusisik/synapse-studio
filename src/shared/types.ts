// Types shared by the main process, the core utility process, the preload bridge and the renderer.

export const LOCALES = ['tr', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

/** Language for the next agent reply. "follow" uses the interface language. Wired to agents in M2. */
export type ResponseLanguage = 'follow' | Locale;
export type ThemePreference = 'system' | 'light' | 'dark';
export type MotionPreference = 'system' | 'reduce';

export interface Preferences {
  /** null until the first-launch language choice has been made. */
  locale: Locale | null;
  responseLanguage: ResponseLanguage;
  theme: ThemePreference;
  motion: MotionPreference;
}

export const DEFAULT_PREFERENCES: Preferences = {
  locale: null,
  responseLanguage: 'follow',
  theme: 'system',
  motion: 'system',
};

export type TaskStatus = 'draft' | 'awaiting_approval' | 'approved' | 'running' | 'done' | 'cancelled';

export interface TaskSummary {
  id: string;
  title: string;
  status: TaskStatus;
  createdAt: string;
  /** True for rows created only by the end-to-end test fixture. */
  fixture: boolean;
}

export interface CoreInfo {
  sqliteVersion: string;
  schemaVersion: number;
}

/** Every request the renderer may send. The preload bridge and the main process both enforce this list. */
export interface CoreMethods {
  'prefs.get': { params: undefined; result: Preferences };
  'prefs.set': { params: Partial<Preferences>; result: Preferences };
  'tasks.list': { params: undefined; result: TaskSummary[] };
  'core.info': { params: undefined; result: CoreInfo };
}

export type CoreMethod = keyof CoreMethods;
export const CORE_METHODS: readonly CoreMethod[] = ['prefs.get', 'prefs.set', 'tasks.list', 'core.info'];

export function isCoreMethod(value: unknown): value is CoreMethod {
  return typeof value === 'string' && (CORE_METHODS as readonly string[]).includes(value);
}

/** Commands the native menu can send to the renderer. */
export type MenuCommand =
  | 'open-settings'
  | 'open-command-palette'
  | 'toggle-terminal'
  | 'toggle-navigator'
  | 'toggle-inspector'
  | 'focus-composer';

export interface CoreRequestMessage {
  kind: 'request';
  id: number;
  method: CoreMethod;
  params: unknown;
}

export type CoreResponseMessage =
  | { kind: 'response'; id: number; ok: true; result: unknown }
  | { kind: 'response'; id: number; ok: false; error: string };

export interface CoreReadyMessage {
  kind: 'ready';
}
