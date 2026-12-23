import { useCallback, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Group, Panel, Separator, type PanelImperativeHandle } from 'react-resizable-panels';
import type { Locale, MenuCommand, Preferences } from '@shared/types';
import { DARK_THEMES } from '@shared/types';
import type { Studio } from '../studio';
import { useI18n } from '../i18n';
import { TopBar } from './TopBar';
import { Navigator } from './Navigator';
import { ChatPanel, type SideTab } from './ChatPanel';
import { CenterArea } from './CenterArea';
import { TerminalPanel } from './TerminalPanel';
import { SettingsDialog } from './SettingsDialog';
import { CommandPalette, type PaletteCommand } from './CommandPalette';
import { ActivityBar } from './ActivityBar';
import { StatusBar } from './StatusBar';
import type { CenterTab, OpenFile } from './CenterArea';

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
  const [tab, setTab] = useState<CenterTab>('diff');
  const [side, setSide] = useState<SideTab>('chat');
  const [openFile, setOpenFile] = useState<OpenFile | null>(null);
  const [navigatorOpen, setNavigatorOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);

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
        setSide('chat');
        if (inspector.current?.isCollapsed()) inspector.current.expand();
        setTimeout(() => composer.current?.focus(), 0);
        break;
    }
  }, []);

  useImperativeHandle(ref, () => ({ run }), [run]);

  const openSide = (next: SideTab) => {
    setSide(next);
    if (inspector.current?.isCollapsed()) inspector.current.expand();
  };

  const showFile = (file: OpenFile) => {
    setOpenFile(file);
    setTab('file');
  };

  const commands: PaletteCommand[] = [
    { id: 'lang-tr', label: t('palette.cmd.languageTr'), keywords: ['Türkçe', 'Turkish', 'language', 'dil'], run: () => void onLocaleChange('tr') },
    { id: 'lang-en', label: t('palette.cmd.languageEn'), keywords: ['English', 'İngilizce', 'language', 'dil'], run: () => void onLocaleChange('en') },
    { id: 'theme-light', label: t('palette.cmd.themeLight'), keywords: ['theme', 'tema', 'light', 'açık'], run: () => void onPrefsChange({ theme: 'light' }) },
    { id: 'theme-dark', label: t('palette.cmd.themeDark'), keywords: ['theme', 'tema', 'dark', 'koyu'], run: () => void onPrefsChange({ theme: 'dark' }) },
    ...DARK_THEMES.map((d) => ({
      id: `dark-${d}`,
      label: `${t('settings.darkTheme')}: ${t(`settings.darkTheme.${d}`)}`,
      keywords: ['theme', 'tema', 'dark', 'koyu', d],
      run: () => void onPrefsChange({ theme: 'dark', darkTheme: d }),
    })),
    { id: 'theme-system', label: t('palette.cmd.themeSystem'), keywords: ['theme', 'tema', 'system', 'sistem'], run: () => void onPrefsChange({ theme: 'system' }) },
    { id: 'terminal', label: t('palette.cmd.toggleTerminal'), keywords: ['terminal'], shortcut: '⌘J', run: () => run('toggle-terminal') },
    { id: 'navigator', label: t('palette.cmd.toggleNavigator'), keywords: ['repositories', 'depolar', 'tasks', 'görevler'], shortcut: '⌘B', run: () => run('toggle-navigator') },
    { id: 'inspector', label: t('palette.cmd.toggleInspector'), keywords: ['agents', 'ajanlar', 'approvals', 'onaylar'], shortcut: '⌥⌘B', run: () => run('toggle-inspector') },
    { id: 'settings', label: t('palette.cmd.settings'), keywords: ['settings', 'ayarlar', 'preferences'], shortcut: '⌘,', run: () => run('open-settings') },
    { id: 'composer', label: t('palette.cmd.focusComposer'), keywords: ['message', 'mesaj', 'composer'], run: () => run('focus-composer') },
  ];

  return (
    <div className="workbench" data-platform={window.synapse.platform}>
      <TopBar
        onLocaleChange={(l) => void onLocaleChange(l)}
        onOpenPalette={() => run('open-command-palette')}
        navigatorOpen={navigatorOpen}
        inspectorOpen={inspectorOpen}
        onToggleNavigator={() => run('toggle-navigator')}
        onToggleInspector={() => run('toggle-inspector')}
      />
      <div className="workbench__main">
      <ActivityBar
        studio={studio}
        tab={tab}
        side={inspectorOpen ? side : null}
        navigatorOpen={navigatorOpen}
        onToggleNavigator={() => run('toggle-navigator')}
        onSide={openSide}
        onTab={setTab}
        onOpenSettings={() => run('open-settings')}
      />
      <Group orientation="horizontal" className="workbench__body">
        <Panel id="navigator" panelRef={navigator} defaultSize="232px" minSize="180px" maxSize="400px" collapsible className="pane pane--sidebar" onResize={(size) => setNavigatorOpen(size.inPixels > 0)}>
          <Navigator
            studio={studio}
            openFile={tab === 'file' ? openFile : null}
            onOpenFile={showFile}
          />
        </Panel>
        <Separator className="resize-handle" />
        <Panel id="center" minSize="30%" className="pane pane--center">
          <Group orientation="vertical">
            <Panel id="main" minSize="30%" className="island">
              <CenterArea tab={tab} file={openFile} onDraftChange={onDraftChange} onUseForTask={() => openSide('chat')} studio={studio} />
            </Panel>
            <Separator className="resize-handle resize-handle--horizontal" />
            <Panel
              id="terminal"
              panelRef={terminal}
              defaultSize="32px"
              minSize="120px"
              collapsedSize="32px"
              collapsible
              className="island island--terminal"
              onResize={(size) => setTerminalOpen(size.inPixels > 40)}
            >
              <TerminalPanel open={terminalOpen} onToggle={() => run('toggle-terminal')} output={studio.terminal} />
            </Panel>
          </Group>
        </Panel>
        <Separator className="resize-handle" />
        <Panel id="inspector" panelRef={inspector} defaultSize="380px" minSize="300px" maxSize="720px" collapsible className="pane pane--sidebar" onResize={(size) => setInspectorOpen(size.inPixels > 0)}>
          <ChatPanel side={side} onSide={setSide} draft={draft} onDraftChange={onDraftChange} composerRef={composer} prefs={prefs} onPrefsChange={onPrefsChange} studio={studio} onOpenFile={showFile} />
        </Panel>
      </Group>
      </div>
      <StatusBar
        studio={studio}
        onOpenInspector={() => openSide('agents')}
        onToggleTerminal={() => run('toggle-terminal')}
      />
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} prefs={prefs} onLocaleChange={onLocaleChange} onPrefsChange={onPrefsChange} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
    </div>
  );
}
