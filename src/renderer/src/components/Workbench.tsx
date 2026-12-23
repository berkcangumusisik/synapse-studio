import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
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
import { CommandPalette, type PaletteCommand, type PaletteMode } from './CommandPalette';
import { Dialog } from './Dialog';
import { useEditor, type OpenFile } from '../editor';
import type { EditorHandle, Lines } from './EditorPane';
import { savedRole } from './Composer';
import { ActivityBar } from './ActivityBar';
import { StatusBar } from './StatusBar';
import type { CenterTab } from './CenterArea';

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
  const [palette, setPalette] = useState<PaletteMode | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [tab, setTab] = useState<CenterTab>('diff');
  const [view, setView] = useState<Exclude<CenterTab, 'file'>>('diff');
  const [side, setSide] = useState<SideTab>('chat');
  const store = useEditor(`${studio.selectedTask?.id}:${studio.selectedTask?.state}:${studio.events.length}`);
  const editor = useRef<EditorHandle>(null);
  const [terminalJob, setTerminalJob] = useState<{ repoId: string; command: string; n: number } | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [navigatorOpen, setNavigatorOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);

  // Menu commands are registered once; they read the current editor here.
  const mention = (file: { repoId: string; path: string }, lines?: Lines) => {
    // Chats run in their first repository; files elsewhere need their full path.
    const home = studio.selectedTask?.mode.intent === 'chat' ? studio.selectedTask.repoIds[0] : file.repoId;
    const root = studio.repos.find((r) => r.id === file.repoId)?.path;
    return `@${home === file.repoId ? file.path : `${root}/${file.path}`}${lines ? `:${lines.from}-${lines.to}` : ''}`;
  };
  /** Cmd+L with code selected adds those lines to the message, as in Cursor. */
  const mentionSelection = () => {
    const lines = tab === 'file' ? editor.current?.selection() : null;
    if (lines && store.activeTab) onDraftChange(`${draft}${draft && !/\s$/.test(draft) ? ' ' : ''}${mention(store.activeTab, lines)} `);
  };
  const askAbout = async (text: string, lines: Lines): Promise<boolean> => {
    const file = store.activeTab;
    // Claude reads the file from disk, so what is on screen must be there first.
    if (!file || !(await store.save(file.key))) return false;
    openSide('chat');
    const chat = studio.selectedTask;
    if (chat?.mode.intent === 'chat' && chat.repoIds.includes(file.repoId)) {
      const message = `${text}\n\n${mention(file, lines)}`;
      if (chat.state === 'chat') return studio.sendChat(chat.id, message);
      studio.enqueue(chat.id, message);
      return true;
    }
    return studio.startChat(`${text}\n\n@${file.path}:${lines.from}-${lines.to}`, [file.repoId], 'ask', 'balanced', savedRole());
  };
  const live = useRef({ tab, active: store.active, save: store.save, close: store.close, mentionSelection });
  live.current = { tab, active: store.active, save: store.save, close: store.close, mentionSelection };
  const selectTab = (next: CenterTab) => {
    setTab(next);
    if (next !== 'file') setView(next);
  };
  useEffect(() => {
    // The last file was closed: go back to the view behind it.
    if (tab === 'file' && store.tabs.length === 0) setTab(view);
  }, [tab, view, store.tabs.length]);
  useEffect(() => {
    if (store.active) setRecent((prev) => [store.active!, ...prev.filter((k) => k !== store.active)].slice(0, 30));
  }, [store.active]);

  const toggle = (panel: PanelImperativeHandle | null) => {
    if (!panel) return;
    if (panel.isCollapsed()) panel.expand();
    else panel.collapse();
  };

  const run = useCallback((command: MenuCommand) => {
    switch (command) {
      case 'open-settings':
        setPalette(null);
        setSettingsOpen(true);
        break;
      case 'open-command-palette':
        setSettingsOpen(false);
        setPalette('commands');
        break;
      case 'quick-open':
        setSettingsOpen(false);
        setPalette('files');
        break;
      case 'save-file':
        if (live.current.tab === 'file' && live.current.active) void live.current.save(live.current.active);
        break;
      case 'close-tab':
        if (live.current.tab === 'file' && live.current.active) live.current.close(live.current.active);
        break;
      case 'inline-edit':
        // In the editor: ask about the selected lines. Elsewhere the key opens the commands, as before.
        if (live.current.tab === 'file' && live.current.active) editor.current?.ask();
        else setPalette('commands');
        break;
      case 'toggle-terminal':
        // Open tall enough to work in, not at the smallest size.
        if (terminal.current?.isCollapsed()) terminal.current.resize('240px');
        else terminal.current?.collapse();
        break;
      case 'toggle-navigator':
        toggle(navigator.current);
        break;
      case 'toggle-inspector':
        toggle(inspector.current);
        break;
      case 'focus-composer':
        live.current.mentionSelection();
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

  const showFile = (file: OpenFile, options?: { pin?: boolean }) => {
    store.open(file, options);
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
    { id: 'quick-open', label: t('palette.files'), keywords: ['dosya', 'file', 'open', 'aç'], shortcut: '⌘P', run: () => run('quick-open') },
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
        onTab={selectTab}
        onOpenSettings={() => run('open-settings')}
      />
      <Group orientation="horizontal" className="workbench__body">
        <Panel id="navigator" panelRef={navigator} defaultSize="232px" minSize="180px" maxSize="400px" collapsible className="pane pane--sidebar" onResize={(size) => setNavigatorOpen(size.inPixels > 0)}>
          <Navigator
            studio={studio}
            openFile={tab === 'file' ? store.activeTab : null}
            onOpenFile={showFile}
          />
        </Panel>
        <Separator className="resize-handle" />
        <Panel id="center" minSize="30%" className="pane pane--center">
          <Group orientation="vertical">
            <Panel id="main" minSize="30%" className="island">
              <CenterArea tab={tab} view={view} onTab={selectTab} store={store} editorRef={editor} onAsk={askAbout} run={run}
                onRunInTerminal={(repoId, command) => {
                  setTerminalJob({ repoId, command, n: Date.now() });
                  if (terminal.current?.isCollapsed()) terminal.current.resize('240px');
                }}
                onDraftChange={onDraftChange} onUseForTask={() => openSide('chat')} studio={studio} />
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
              <TerminalPanel open={terminalOpen} onToggle={() => run('toggle-terminal')} job={terminalJob} output={studio.terminal} repos={studio.repos} repoId={store.activeTab?.repoId ?? studio.selectedTask?.repoIds[0] ?? null} />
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
      <CommandPalette mode={palette} onClose={() => setPalette(null)} commands={commands} repos={studio.repos} recent={recent} onOpenFile={(file) => showFile(file, { pin: true })} />
      <Dialog open={store.closing !== null} onClose={store.cancelClose} labelledBy="unsaved-title" className="confirm">
        <h2 id="unsaved-title">{t('editor.unsavedTitle', { name: store.closing?.path.split('/').pop() ?? '' })}</h2>
        <p className="hint">{t('editor.unsavedBody')}</p>
        <div className="confirm__actions">
          <button type="button" className="button" onClick={store.cancelClose}>
            {t('editor.cancel')}
          </button>
          <button type="button" className="button" onClick={() => store.closing && store.closeNow(store.closing.key)}>
            {t('editor.discard')}
          </button>
          <button
            type="button"
            className="button button--primary"
            autoFocus
            onClick={() => {
              const key = store.closing?.key;
              store.cancelClose();
              if (key) void store.save(key).then((ok) => ok && store.closeNow(key));
            }}
          >
            {t('editor.save')}
          </button>
        </div>
      </Dialog>
    </div>
  );
}
