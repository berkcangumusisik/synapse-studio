// App shortcuts, handled in the page before the editor sees them: Monaco uses Cmd+K and Cmd+L for itself.
// The native menu shows the same keys; when it reports one as well, the second report is dropped.
import type { MenuCommand } from '@shared/types';

const KEYS: Record<string, MenuCommand> = {
  k: 'inline-edit',
  l: 'focus-composer',
  p: 'quick-open',
  'shift+p': 'open-command-palette',
  s: 'save-file',
  w: 'close-tab',
  j: 'toggle-terminal',
  b: 'toggle-navigator',
  'alt+b': 'toggle-inspector',
  ',': 'open-settings',
};
const REPEAT_MS = 300;

export function commandFor(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac: boolean): MenuCommand | null {
  if (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) return null;
  // With Alt, macOS reports the special character, so the physical key is used.
  const key = e.altKey ? e.code.replace(/^Key/, '').toLowerCase() : e.key.toLowerCase();
  return KEYS[`${e.altKey ? 'alt+' : ''}${e.shiftKey ? 'shift+' : ''}${key}`] ?? null;
}

export function listenForShortcuts(run: (command: MenuCommand) => void): () => void {
  const mac = window.synapse.platform === 'darwin';
  let last: { command: MenuCommand; at: number } | null = null;
  const onKey = (e: KeyboardEvent) => {
    const command = commandFor(e, mac);
    // On Windows and Linux Ctrl belongs to the shell inside the terminal.
    if (!command || (!mac && e.target instanceof Element && e.target.closest('.xterm'))) return;
    e.preventDefault();
    e.stopPropagation();
    last = { command, at: performance.now() };
    if (!e.repeat) run(command);
  };
  window.addEventListener('keydown', onKey, true);
  const off = window.synapse.onMenuCommand((command) => {
    if (last?.command === command && performance.now() - last.at < REPEAT_MS) return;
    run(command);
  });
  return () => {
    window.removeEventListener('keydown', onKey, true);
    off();
  };
}
