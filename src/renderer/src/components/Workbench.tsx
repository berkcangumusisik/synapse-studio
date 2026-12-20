import { useCallback, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Group, Panel, Separator, type PanelImperativeHandle } from 'react-resizable-panels';
import type { Locale, MenuCommand, Preferences } from '@shared/types';
import type { Studio } from '../studio';
import { useI18n } from '../i18n';
import { TopBar } from './TopBar';
import { Navigator } from './Navigator';
import { Inspector } from './Inspector';
import { CenterArea } from './CenterArea';
import { TerminalPanel } from './TerminalPanel';
import { SettingsDialog } from './SettingsDialog';
import { CommandPalette, type PaletteCommand } from './CommandPalette';

export interface WorkbenchHandle {
  run(command: MenuCommand): void;
}

interface Props {
  ref?: Ref<WorkbenchHandle>;
  prefs: Preferences;
  studio: Studio;
  draft: string;
  onDraftChange: (draft: string) => void;
  onLocaleChange: (locale: Locale) => Promise<void>;
  onPrefsChange: (patch: Partial<Preferences>) => Promise<Preferences>;
}

export function Workbench({ ref, prefs, studio, draft, onDraftChange, onLocaleChange, onPrefsChange }: Props) {
  const { t } = useI18n();
  const navigator = useRef<PanelImperativeHandle>(null);
  const inspector = useRef<PanelImperativeHandle>(null);
  const terminal = useRef<PanelImperativeHandle>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);

  const toggle = (panel: PanelImperativeHandle | null) => {
    if (!panel) return;
    if (panel.isCollapsed()) panel.expand();
    else panel.collapse();
  };

  const run = useCallback((command: MenuCommand) => {
    switch (command) {
      case 'open-settings':
        setPaletteOpen(false);
        setSettingsOpen(true);
        break;
      case 'open-command-palette':
        setSettingsOpen(false);
        setPaletteOpen(true);
        break;
      case 'toggle-terminal':
        toggle(terminal.current);
        break;
      case 'toggle-navigator':
        toggle(navigator.current);
        break;
      case 'toggle-inspector':
        toggle(inspector.current);
        break;
      case 'focus-composer':
        composer.current?.focus();
        break;
    }
  }, []);

  useImperativeHandle(ref, () => ({ run }), [run]);

  const commands: PaletteCommand[] = [
    { id: 'lang-tr', label: t('palette.cmd.languageTr'), keywords: ['Türkçe', 'Turkish', 'language', 'dil'], run: () => void onLocaleChange('tr') },
    { id: 'lang-en', label: t('palette.cmd.languageEn'), keywords: ['English', 'İngilizce', 'language', 'dil'], run: () => void onLocaleChange('en') },
    { id: 'theme-light', label: t('palette.cmd.themeLight'), keywords: ['theme', 'tema', 'light', 'açık'], run: () => void onPrefsChange({ theme: 'light' }) },
    { id: 'theme-dark', label: t('palette.cmd.themeDark'), keywords: ['theme', 'tema', 'dark', 'koyu'], run: () => void onPrefsChange({ theme: 'dark' }) },
    { id: 'theme-system', label: t('palette.cmd.themeSystem'), keywords: ['theme', 'tema', 'system', 'sistem'], run: () => void onPrefsChange({ theme: 'system' }) },
    { id: 'terminal', label: t('palette.cmd.toggleTerminal'), keywords: ['terminal'], shortcut: '⌘J', run: () => run('toggle-terminal') },
    { id: 'navigator', label: t('palette.cmd.toggleNavigator'), keywords: ['repositories', 'depolar', 'tasks', 'görevler'], shortcut: '⌘B', run: () => run('toggle-navigator') },
    { id: 'inspector', label: t('palette.cmd.toggleInspector'), keywords: ['agents', 'ajanlar', 'approvals', 'onaylar'], shortcut: '⌥⌘B', run: () => run('toggle-inspector') },
    { id: 'settings', label: t('palette.cmd.settings'), keywords: ['settings', 'ayarlar', 'preferences'], shortcut: '⌘,', run: () => run('open-settings') },
    { id: 'composer', label: t('palette.cmd.focusComposer'), keywords: ['message', 'mesaj', 'composer'], run: () => run('focus-composer') },
  ];

  return (
    <div className="workbench" data-platform={window.synapse.platform}>
      <TopBar task={studio.selectedTask} onLocaleChange={(l) => void onLocaleChange(l)} onOpenPalette={() => run('open-command-palette')} onOpenSettings={() => run('open-settings')} />
      <Group orientation="horizontal" className="workbench__body">
        <Panel id="navigator" panelRef={navigator} defaultSize="18%" minSize="12%" maxSize="35%" collapsible className="pane">
          <Navigator studio={studio} />
        </Panel>
        <Separator className="resize-handle" />
        <Panel id="center" minSize="30%" className="pane pane--center">
          <Group orientation="vertical">
            <Panel id="main" minSize="30%">
              <CenterArea draft={draft} onDraftChange={onDraftChange} composerRef={composer} prefs={prefs} onPrefsChange={onPrefsChange} studio={studio} />
            </Panel>
            <Separator className="resize-handle resize-handle--horizontal" />
            <Panel
              id="terminal"
              panelRef={terminal}
              defaultSize="34px"
              minSize="120px"
              collapsedSize="34px"
              collapsible
              onResize={(size) => setTerminalOpen(size.inPixels > 40)}
            >
              <TerminalPanel open={terminalOpen} onToggle={() => run('toggle-terminal')} output={studio.terminal} />
            </Panel>
          </Group>
        </Panel>
        <Separator className="resize-handle" />
        <Panel id="inspector" panelRef={inspector} defaultSize="22%" minSize="14%" maxSize="40%" collapsible className="pane">
          <Inspector studio={studio} />
        </Panel>
      </Group>
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} prefs={prefs} onLocaleChange={onLocaleChange} onPrefsChange={onPrefsChange} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
    </div>
  );
}
