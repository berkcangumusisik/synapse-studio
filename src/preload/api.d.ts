import type { CoreEventMessage, CoreMethods, CoreMethod, MenuCommand, Preferences } from '../shared/types';
import type { Repository } from '../shared/tasks';
import type { PreviewBounds, PreviewSpec } from '../shared/preview';

export interface SynapseApi {
  platform: string;
  request<M extends CoreMethod>(method: M, params: CoreMethods[M]['params']): Promise<CoreMethods[M]['result']>;
  onPreferencesChanged(listener: (prefs: Preferences) => void): () => void;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
  onCoreEvent(listener: (event: CoreEventMessage) => void): () => void;
  /** Opens the native folder picker; returns the connected repository or null if cancelled. */
  pickRepository(): Promise<Repository | null>;
  /** Saves a memory backup through the native save dialog; returns the path or null. */
  exportMemory(): Promise<string | null>;
  preview: {
    open(id: string, spec: PreviewSpec): Promise<void>;
    update(id: string, spec: PreviewSpec, reload: boolean): Promise<void>;
    box(id: string, box: PreviewBounds | null): Promise<void>;
    close(id: string): Promise<void>;
    hidden(hidden: boolean): Promise<void>;
    screenshot(id: string, name: string): Promise<string | null>;
  };
}

declare global {
  interface Window {
    synapse: SynapseApi;
  }
}
