import type { CoreMethods, CoreMethod, MenuCommand, Preferences } from '../shared/types';

export interface SynapseApi {
  platform: string;
  request<M extends CoreMethod>(method: M, params: CoreMethods[M]['params']): Promise<CoreMethods[M]['result']>;
  onPreferencesChanged(listener: (prefs: Preferences) => void): () => void;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
}

declare global {
  interface Window {
    synapse: SynapseApi;
  }
}
