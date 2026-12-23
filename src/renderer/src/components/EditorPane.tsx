import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import type * as Monaco from 'monaco-editor';
import { useI18n } from '../i18n';
import type { EditorStore } from '../editor';
import { EDITOR_OPTIONS, loadMonaco } from '../monaco';
import { Icon } from './Icon';

export interface Lines {
  from: number;
  to: number;
}
export interface EditorHandle {
  /** Opens the box that asks Claude to change the selected lines. */
  ask(): void;
  hasFocus(): boolean;
  /** Selected lines, or null when nothing is selected. */
  selection(): Lines | null;
  focus(): void;
}

/** The code editor: one Monaco instance that shows the active file. */
export function EditorPane({ store, ref, onAsk }: { store: EditorStore; ref?: Ref<EditorHandle>; onAsk: (text: string, lines: Lines) => Promise<boolean> }) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const [mounted, setMounted] = useState(false);
  const [asking, setAsking] = useState<(Lines & { top: number }) | null>(null);
  const tab = store.activeTab;
  const { load, pin } = store;

  useEffect(() => {
    let live = true;
    void loadMonaco().then((monaco) => {
      if (!live || !host.current) return;
      editor.current = monaco.editor.create(host.current, { ...EDITOR_OPTIONS, model: null });
      setMounted(true);
    });
    return () => {
      live = false;
      editor.current?.dispose();
      editor.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const ed = editor.current;
    if (!mounted || !ed) return;
    if (!tab) return ed.setModel(null);
    let live = true;
    let shown: Awaited<ReturnType<typeof load>> = null;
    void load(tab).then((doc) => {
      if (!live) return;
      shown = doc;
      ed.setModel(doc?.model ?? null);
      if (doc?.view) ed.restoreViewState(doc.view);
    });
    return () => {
      live = false;
      if (shown && ed.getModel() === shown.model) shown.view = ed.saveViewState();
    };
  }, [mounted, tab?.key, load]);

  useEffect(() => {
    editor.current?.updateOptions({ readOnly: tab ? !tab.editable : true, readOnlyMessage: { value: t('editor.readOnly') } });
  }, [mounted, tab?.key, tab?.editable, t]);

  const reveal = store.reveal;
  useEffect(() => {
    if (!mounted || !reveal || reveal.key !== tab?.key) return;
    void load(tab).then(() => {
      editor.current?.revealLineInCenter(reveal.line);
      editor.current?.setPosition({ lineNumber: reveal.line, column: 1 });
      editor.current?.focus();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, reveal?.n]);

  const selected = (): Lines | null => {
    const s = editor.current?.getSelection();
    if (!s || !editor.current?.getModel()) return null;
    // A selection that ends at the start of a line does not include that line.
    return { from: s.startLineNumber, to: s.endColumn === 1 && s.endLineNumber > s.startLineNumber ? s.endLineNumber - 1 : s.endLineNumber };
  };
  useEffect(() => setAsking(null), [tab?.key]);

  useImperativeHandle(ref, () => ({
    ask: () => {
      const ed = editor.current;
      const lines = selected();
      if (!ed || !lines) return;
      const height = host.current?.clientHeight ?? 400;
      // Above the selection when there is room, otherwise right below its last line.
      const above = ed.getTopForLineNumber(lines.from) - ed.getScrollTop() - 82;
      const below = ed.getTopForLineNumber(lines.to) - ed.getScrollTop() + 26;
      setAsking({ ...lines, top: Math.min(above > 0 ? above : Math.max(8, below), Math.max(8, height - 110)) });
    },
    hasFocus: () => editor.current?.hasTextFocus() ?? false,
    selection: () => (editor.current?.getSelection()?.isEmpty() === false ? selected() : null),
    focus: () => editor.current?.focus(),
  }));

  return (
    <div className="editor-pane" data-testid="editor">
      {tab?.conflict && (
        <div className="editor-note editor-note--warn" role="alert">
          <span>{t('editor.conflict')}</span>
          <button type="button" className="button button--small" onClick={() => void store.reload(tab.key)}>
            {t('editor.useDisk')}
          </button>
          <button type="button" className="button button--small" onClick={() => void store.save(tab.key, true)}>
            {t('editor.keepMine')}
          </button>
        </div>
      )}
      {store.problem && store.problem.key === tab?.key && (
        <div className="editor-note editor-note--error" role="alert">
          <span>{store.problem.reason === 'repo_busy' ? t('editor.busy', { title: store.problem.detail ?? '' }) : store.problem.reason === 'read_only' ? t('editor.readOnly') : t('editor.saveFailed', { reason: store.problem.detail ?? '' })}</span>
          <button type="button" className="button button--small" onClick={store.dismissProblem}>
            {t('editor.dismiss')}
          </button>
        </div>
      )}
      {tab?.problem && <p className="empty empty--center">{tab.problem === 'secret' ? t('files.secret') : tab.problem === 'binary' ? t('files.binary') : t('editor.missing')}</p>}
      {asking && tab && (
        <AskBox
          top={asking.top}
          about={t('ask.lines', { path: tab.path, from: String(asking.from), to: String(asking.to) })}
          onClose={() => {
            setAsking(null);
            editor.current?.focus();
          }}
          onSend={async (text) => {
            if (await onAsk(text, { from: asking.from, to: asking.to })) setAsking(null);
          }}
        />
      )}
      <div ref={host} className="editor-pane__host" onDoubleClick={() => tab?.preview && pin(tab.key)} hidden={Boolean(tab?.problem)} />
    </div>
  );
}

/** Cursor-style request box over the code. */
function AskBox({ top, about, onSend, onClose }: { top: number; about: string; onSend: (text: string) => Promise<void>; onClose: () => void }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  return (
    <form
      className="ask"
      style={{ top }}
      aria-label={t('ask.label')}
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim() || sending) return;
        setSending(true);
        void onSend(text.trim()).finally(() => setSending(false));
      }}
    >
      <input
        autoFocus
        className="ask__input"
        value={text}
        placeholder={t('ask.placeholder')}
        aria-label={t('ask.placeholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      />
      <div className="ask__bar">
        <span className="ask__about">{about}</span>
        <button type="submit" className="send" disabled={!text.trim() || sending} aria-label={t('ask.send')} title={`${t('ask.send')} (↩)`}>
          <Icon name="arrowUp" size={14} />
        </button>
      </div>
    </form>
  );
}
