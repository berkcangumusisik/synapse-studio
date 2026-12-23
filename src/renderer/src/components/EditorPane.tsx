import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import type * as Monaco from 'monaco-editor';
import { useI18n } from '../i18n';
import type { EditorStore } from '../editor';
import { EDITOR_OPTIONS, loadMonaco } from '../monaco';

export interface EditorHandle {
  hasFocus(): boolean;
  selection(): { startLine: number; endLine: number; empty: boolean } | null;
  focus(): void;
}

/** The code editor: one Monaco instance that shows the active file. */
export function EditorPane({ store, ref, onReady }: { store: EditorStore; ref?: Ref<EditorHandle>; onReady?: (editor: Monaco.editor.IStandaloneCodeEditor | null) => void }) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const [mounted, setMounted] = useState(false);
  const tab = store.activeTab;
  const { load, pin } = store;

  useEffect(() => {
    let live = true;
    void loadMonaco().then((monaco) => {
      if (!live || !host.current) return;
      editor.current = monaco.editor.create(host.current, { ...EDITOR_OPTIONS, model: null });
      onReady?.(editor.current);
      setMounted(true);
    });
    return () => {
      live = false;
      onReady?.(null);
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

  useImperativeHandle(ref, () => ({
    hasFocus: () => editor.current?.hasTextFocus() ?? false,
    selection: () => {
      const s = editor.current?.getSelection();
      if (!s || !editor.current?.getModel()) return null;
      // A selection that ends at the start of a line does not include that line.
      const endLine = s.endColumn === 1 && s.endLineNumber > s.startLineNumber ? s.endLineNumber - 1 : s.endLineNumber;
      return { startLine: s.startLineNumber, endLine, empty: s.isEmpty() };
    },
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
      <div ref={host} className="editor-pane__host" onDoubleClick={() => tab?.preview && pin(tab.key)} hidden={Boolean(tab?.problem)} />
    </div>
  );
}
