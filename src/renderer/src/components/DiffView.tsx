import { useCallback, useEffect, useState } from 'react';
import type { RepoDiff, Task } from '@shared/tasks';
import { useI18n } from '../i18n';

/** Unified diff of the task's repositories against their base commits, read straight from git. */
export function DiffView({ task }: { task: Task | null }) {
  const { t } = useI18n();
  const [diffs, setDiffs] = useState<RepoDiff[] | null>(null);
  const load = useCallback(() => {
    if (task) void window.synapse.request('tasks.diff', { taskId: task.id }).then(setDiffs);
  }, [task]);
  useEffect(() => {
    setDiffs(null);
    load();
  }, [task?.id, task?.state, load]);

  if (!task) return <p className="empty empty--center">{t('diff.noTask')}</p>;
  if (!diffs) return null;
  const nonEmpty = diffs.filter((d) => d.diff.trim());
  return (
    <div className="diff">
      <div className="diff__bar">
        <button type="button" className="button button--small" onClick={load}>
          {t('diff.refresh')}
        </button>
      </div>
      {nonEmpty.length === 0 && <p className="empty empty--center">{t('diff.empty')}</p>}
      {nonEmpty.map((d) => (
        <section key={d.repo} className="diff__repo" aria-label={d.name}>
          <h3>
            {d.name} <span className="hint">{t('diff.files', { count: d.files.length })}</span>
          </h3>
          {d.truncated && <p className="callout callout--warn">{t('diff.truncated')}</p>}
          <pre className="diff__body">
            {d.diff.split('\n').map((line, i) => (
              <span key={i} className={lineClass(line)}>
                {line}
                {'\n'}
              </span>
            ))}
          </pre>
        </section>
      ))}
    </div>
  );
}

function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) return 'diff__meta';
  if (line.startsWith('@@')) return 'diff__hunk';
  if (line.startsWith('+')) return 'diff__add';
  if (line.startsWith('-')) return 'diff__del';
  return '';
}
