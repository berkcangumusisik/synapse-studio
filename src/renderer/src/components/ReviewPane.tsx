import { useEffect, useRef, useState } from 'react';
import type * as Monaco from 'monaco-editor';
import type { EditDecision } from '@shared/tasks';
import { useI18n } from '../i18n';
import { createModel } from '../editor';
import { EDITOR_OPTIONS, loadMonaco } from '../monaco';
import { FileIcon } from './FileIcon';

/** An edit that waits for permission, shown full size in the editor with accept and reject. */
export function ReviewPane({ taskId, id, repoId, path, added, removed, onAnswer, onLater }: { taskId: string; id: string; repoId: string; path: string; added: number; removed: number; onAnswer: (decision: EditDecision) => void; onLater: () => void }) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const [missing, setMissing] = useState(false);
  const accept = useRef(() => onAnswer('allow'));
  accept.current = () => onAnswer('allow');

  useEffect(() => {
    let live = true;
    let editor: Monaco.editor.IStandaloneDiffEditor | null = null;
    let models: Monaco.editor.ITextModel[] = [];
    setMissing(false);
    void Promise.all([loadMonaco(), window.synapse.request('chat.proposal', { taskId, id }).catch(() => null)]).then(([monaco, proposal]) => {
      if (!live || !host.current) return;
      if (!proposal) return setMissing(true);
      models = [createModel(monaco, { repoId, path }, proposal.before, 'before'), createModel(monaco, { repoId, path }, proposal.after, 'after')];
      editor = monaco.editor.createDiffEditor(host.current, {
        ...EDITOR_OPTIONS,
        readOnly: true,
        originalEditable: false,
        renderSideBySide: true,
        // Narrow windows show one column, as VS Code does.
        useInlineViewWhenSpaceIsLimited: true,
        renderSideBySideInlineBreakpoint: 900,
        renderOverviewRuler: false,
        hideUnchangedRegions: { enabled: true },
        minimap: { enabled: false },
        stickyScroll: { enabled: false },
      });
      editor.setModel({ original: models[0]!, modified: models[1]! });
      editor.onDidUpdateDiff(() => live && editor?.revealFirstDiff());
      editor.getModifiedEditor().addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => accept.current());
    });
    return () => {
      live = false;
      editor?.dispose();
      for (const m of models) m.dispose();
    };
  }, [taskId, id, repoId, path]);

  return (
    <section className="review-pane" aria-label={t('review.pane', { path })}>
      <header className="review-pane__bar">
        <FileIcon name={path.split('/').pop() ?? path} />
        <span className="review-pane__path" title={path}>
          {path}
        </span>
        <span className="diff__stats">
          {added > 0 && <span className="edit__added">+{added}</span>}
          {removed > 0 && <span className="edit__removed">−{removed}</span>}
        </span>
        <span className="chat__spacer" />
        <button type="button" className="button button--ghost" onClick={onLater}>
          {t('review.later')}
        </button>
        <button type="button" className="button" onClick={() => onAnswer('deny')}>
          {t('review.reject')}
        </button>
        <button type="button" className="button button--primary" onClick={() => onAnswer('allow')}>
          {t('review.accept')}
        </button>
      </header>
      {missing && <p className="empty empty--center">{t('diff.empty')}</p>}
      <div ref={host} className="editor-pane__host" hidden={missing} />
    </section>
  );
}
