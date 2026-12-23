import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import type { RepoDiff, Task } from '@shared/tasks';
import { useI18n } from '../i18n';
import { parseDiff } from '../diff';
import type { Studio } from '../studio';
import { FileIcon } from './FileIcon';
import { Icon } from './Icon';

/** The task's changes against its base commits, read straight from git: one card per file. */
export function DiffView({ task, studio }: { task: Task | null; studio: Studio }) {
  const { t } = useI18n();
  const [diffs, setDiffs] = useState<RepoDiff[] | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [writing, setWriting] = useState<{ file: string; line: number; old: boolean } | null>(null);
  const load = useCallback(() => {
    if (task) void window.synapse.request('tasks.diff', { taskId: task.id }).then(setDiffs);
  }, [task]);
  useEffect(() => {
    setDiffs(null);
    setComments([]);
    setWriting(null);
  }, [task?.id]);
  useEffect(load, [task?.id, task?.state, load]);
  const repos = useMemo(() => (diffs ?? []).filter((d) => d.diff.trim()).map((d) => ({ ...d, parsed: parseDiff(d.diff) })), [diffs]);

  const canComment = task !== null && (task.mode.intent === 'chat' ? task.state === 'chat' : ['ready', 'needs_decision'].includes(task.state));
  const send = async () => {
    if (!task) return;
    const text = [t('comment.intro'), ...comments.map((c) => `- ${c.file}:${c.line} — ${c.text}\n  > ${c.code.trim().slice(0, 200)}`)].join('\n');
    if (await studio.comment(task, text)) setComments([]);
  };

  if (!task) return <p className="empty empty--center">{t('diff.noTask')}</p>;
  if (!diffs) return null;
  if (repos.length === 0) return <p className="empty empty--center">{t('diff.empty')}</p>;
  return (
    <div className="diff">
      {repos.map((d, i) => (
        <section key={d.repo} className="diff__repo" aria-label={d.name}>
          <h3 className="diff__title">
            {d.name}
            <span className="hint">{t('diff.files', { count: d.files.length })}</span>
            <Stats added={d.parsed.reduce((n, f) => n + f.added, 0)} removed={d.parsed.reduce((n, f) => n + f.removed, 0)} />
            {i === 0 && (
              <button type="button" className="icon-button icon-button--small diff__refresh" onClick={load} aria-label={t('diff.refresh')} title={t('diff.refresh')}>
                <Icon name="refresh" size={14} />
              </button>
            )}
          </h3>
          {d.truncated && <p className="callout callout--warn">{t('diff.truncated')}</p>}
          {d.parsed.map((f) => (
            <details key={f.path} className="diff-file" open={f.lines.length < 600}>
              <summary className="diff-file__head">
                <Icon name="chevron" size={13} className="tools__chevron" />
                <FileIcon name={f.path.split('/').pop() ?? f.path} />
                <span className="diff-file__path" title={f.path}>
                  {f.path}
                </span>
                {f.status !== 'changed' && <span className={`diff-file__status diff-file__status--${f.status}`}>{t(`diff.file.${f.status}`)}</span>}
                <Stats added={f.added} removed={f.removed} />
              </summary>
              <pre className="diff-file__body" tabIndex={0}>
                {f.lines.map((l, j) => {
                  const name = repos.length > 1 ? `${d.name}/${f.path}` : f.path;
                  const line = l.after ?? l.before ?? 0;
                  const at = { file: name, line, old: l.type === '-' };
                  const same = (c: { file: string; line: number; old: boolean } | null) => c !== null && c.file === at.file && c.line === at.line && c.old === at.old;
                  return (
                  l.type === '@' ? (
                    j === 0 && !l.text ? null : (
                    <span key={j} className="diff-file__hunk">
                      {l.text ? `⋯ ${l.text}` : '⋯'}
                    </span>
                    )
                  ) : (
                    <Fragment key={j}>
                    <span className={`edit__line ${l.type === '+' ? 'edit__line--add' : l.type === '-' ? 'edit__line--del' : ''}`}>
                      {canComment && (
                        <button type="button" className="diff-comment__add" tabIndex={-1} onClick={() => setWriting(at)} aria-label={t('comment.add', { line: String(line) })} title={t('comment.add', { line: String(line) })}>
                          +
                        </button>
                      )}
                      <span className="edit__num" aria-hidden="true">{l.before}</span>
                      <span className="edit__num" aria-hidden="true">{l.after}</span>
                      <span className="edit__sign">{l.type}</span>
                      {l.text || ' '}
                    </span>
                    {comments.filter(same).map((c, k) => (
                      <span key={k} className="diff-comment">
                        <Icon name="chat" size={13} />
                        <span className="diff-comment__text">{c.text}</span>
                        <button type="button" className="icon-button icon-button--tiny" onClick={() => setComments((prev) => prev.filter((x) => x !== c))} aria-label={t('comment.remove')} title={t('comment.remove')}>
                          <Icon name="close" size={12} />
                        </button>
                      </span>
                    ))}
                    {same(writing) && (
                      <CommentBox
                        onCancel={() => setWriting(null)}
                        onSave={(text) => {
                          setComments((prev) => [...prev, { ...at, code: l.text, text }]);
                          setWriting(null);
                        }}
                      />
                    )}
                    </Fragment>
                  )
                  );
                })}
              </pre>
            </details>
          ))}
        </section>
      ))}
      {comments.length > 0 && (
        <div className="diff-send" role="group" aria-label={t('comment.count', { count: comments.length })}>
          <span>{t('comment.count', { count: comments.length })}</span>
          <button type="button" className="button button--ghost" onClick={() => setComments([])}>
            {t('comment.clear')}
          </button>
          <button type="button" className="button button--primary" disabled={!canComment} onClick={() => void send()}>
            {t('comment.send')}
          </button>
        </div>
      )}
    </div>
  );
}

interface Comment {
  file: string;
  line: number;
  /** On a removed line, numbered as in the old file. */
  old: boolean;
  code: string;
  text: string;
}

function CommentBox({ onSave, onCancel }: { onSave: (text: string) => void; onCancel: () => void }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  return (
    <form
      className="diff-comment diff-comment--new"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onSave(text.trim());
      }}
    >
      <input autoFocus className="input" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), e.preventDefault(), onCancel())} placeholder={t('comment.placeholder')} aria-label={t('comment.placeholder')} />
      <button type="submit" className="button button--small button--primary" disabled={!text.trim()}>
        {t('comment.save')}
      </button>
    </form>
  );
}

function Stats({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="diff__stats">
      {added > 0 && <span className="edit__added">+{added}</span>}
      {removed > 0 && <span className="edit__removed">−{removed}</span>}
    </span>
  );
}
