import type { TaskSummary } from '@shared/types';
import { useI18n } from '../i18n';

export function Inspector({ tasks }: { tasks: TaskSummary[] }) {
  const { t, formatDate } = useI18n();
  const pending = tasks.filter((task) => task.status === 'awaiting_approval');
  return (
    <aside className="panel" aria-label={t('inspector.label')}>
      <section className="panel__section" aria-labelledby="insp-agents">
        <h2 id="insp-agents" className="panel__heading">
          {t('inspector.agents')}
        </h2>
        <p className="empty">{t('inspector.agents.empty')}</p>
      </section>
      <section className="panel__section" aria-labelledby="insp-approvals">
        <h2 id="insp-approvals" className="panel__heading">
          {t('inspector.approvals')}
        </h2>
        {pending.length === 0 ? (
          <p className="empty">{t('inspector.approvals.empty')}</p>
        ) : (
          <ul className="list">
            {pending.map((task) => (
              <li key={task.id} className="approval" data-testid={`approval-${task.id}`}>
                <span className="list__title">{task.title}</span>
                <span className="approval__meta">
                  <span className="badge badge--awaiting_approval">{t('status.awaiting_approval')}</span>
                  {task.fixture && <span className="badge badge--fixture">{t('inspector.approvals.fixture')}</span>}
                  <time dateTime={task.createdAt}>{formatDate(task.createdAt)}</time>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
