import { useEffect, useRef, useState } from 'react';
import type { EditDecision, Repository, TaskEventData } from '@shared/tasks';
import { useI18n } from '../i18n';
import type { OpenFile } from '../editor';

type EditData = Extract<TaskEventData, { kind: 'edit' }>;
type AnswerData = Extract<TaskEventData, { kind: 'edit_answer' }>;

/** Finds the connected repository a path belongs to, including the /private form macOS uses. */
export function locate(path: string, repos: Pick<Repository, 'id' | 'path'>[]): OpenFile | null {
  const clean = path.replace(/^\/private(?=\/)/, '');
  for (const repo of repos) {
    const root = repo.path.replace(/^\/private(?=\/)/, '');
    if (clean.startsWith(`${root}/`)) return { repoId: repo.id, path: clean.slice(root.length + 1) };
  }
  return null;
}

/** One edit in a direct chat: the real diff and, while it waits, the three choices Claude Code offers. */
export function EditCard({
  data,
  answer,
  active,
  repos,
  onAnswer,
  onOpenFile,
}: {
  data: EditData;
  answer?: AnswerData;
  /** The turn is still waiting for this answer. */
  active: boolean;
  repos: Repository[];
  onAnswer: (decision: EditDecision, feedback?: string) => void;
  onOpenFile: (file: OpenFile) => void;
}) {
  const { t } = useI18n();
  const [feedback, setFeedback] = useState('');
  const file = locate(data.path, repos);
  const shown = file?.path ?? data.path;
  const waiting = active && !data.auto && !answer;
  const refused = answer?.decision === 'deny' || answer?.decision === 'expired';
  const [open, setOpen] = useState(true);
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!waiting) return;
    // 1, 2 and 3 answer only when they cannot mean anything else: never from a field (Monaco's is a plain
    // element), not even an empty one,
    // and never for a card the user cannot see.
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const field = el instanceof HTMLElement && (el.isContentEditable || el.closest('input, textarea, select, .monaco-editor, .xterm') !== null);
      const visible = root.current !== null && root.current.getClientRects().length > 0;
      if (field || !visible || e.repeat || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
      const decision = ({ '1': 'allow', '2': 'allow_all', '3': 'deny' } as const)[e.key];
      if (!decision) return;
      e.preventDefault();
      onAnswer(decision);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [waiting, onAnswer]);

  let line = 0;
  return (
    <section ref={root} className={`edit ${waiting ? 'edit--waiting' : ''} ${refused ? 'edit--refused' : ''}`} aria-label={t('edit.label', { path: shown })}>
      <header className="edit__head">
        <span className="tool__dot" aria-hidden="true">⏺</span>
        <strong>{data.preview.created ? t('edit.create') : t('edit.update')}</strong>
        <button type="button" className="edit__path" title={shown} disabled={!file || waiting} onClick={() => file && onOpenFile(file)}>
          {shown}
        </button>
        <span className="edit__stats">
          {data.preview.added > 0 && <span className="edit__added">+{data.preview.added}</span>}
          {data.preview.removed > 0 && <span className="edit__removed">−{data.preview.removed}</span>}
        </span>
        {!waiting && (
          <button type="button" className="edit__fold" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? t('edit.hide') : t('edit.show')}
          </button>
        )}
      </header>
      {(open || waiting) && data.preview.lines.length > 0 && (
        <pre className="edit__diff" tabIndex={0}>
          {data.preview.lines.map((l, i) => {
            if (l.type === '@') {
              line = Number(l.text);
              return i === 0 ? null : <span key={i} className="edit__gap" aria-hidden="true">⋯</span>;
            }
            const number = l.type === '-' ? '' : line++;
            return (
              <span key={i} className={`edit__line ${l.type === '+' ? 'edit__line--add' : l.type === '-' ? 'edit__line--del' : ''}`}>
                <span className="edit__num" aria-hidden="true">{number}</span>
                <span className="edit__sign">{l.type}</span>
                {l.text || ' '}
              </span>
            );
          })}
          {data.preview.truncated && <span className="edit__gap">{t('diff.truncated')}</span>}
        </pre>
      )}
      {waiting && (
        <div className="edit__ask" role="group" aria-label={t('edit.question', { path: shown })}>
          <p className="edit__question">{t('edit.question', { path: shown })}</p>
          <button type="button" className="edit__option edit__option--main" onClick={() => onAnswer('allow')}>
            <kbd aria-hidden="true">1</kbd>
            {t('edit.allow')}
          </button>
          <button type="button" className="edit__option" onClick={() => onAnswer('allow_all')}>
            <kbd aria-hidden="true">2</kbd>
            {t('edit.allowAll')}
          </button>
          <form
            className="edit__refuse"
            onSubmit={(e) => {
              e.preventDefault();
              onAnswer('deny', feedback);
            }}
          >
            <button type="submit" className="edit__option">
              <kbd aria-hidden="true">3</kbd>
              {t('edit.deny')}
            </button>
            <input className="edit__feedback" value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder={t('edit.feedback')} aria-label={t('edit.feedback')} />
          </form>
        </div>
      )}
      {answer && answer.decision !== 'allow' && (
        <p className="edit__result">
          <span aria-hidden="true">⎿ </span>
          {t(`edit.answer.${answer.decision}`)}
          {answer.feedback ? `: ${answer.feedback}` : ''}
        </p>
      )}
    </section>
  );
}
