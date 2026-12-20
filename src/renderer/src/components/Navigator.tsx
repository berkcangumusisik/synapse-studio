import type { TaskSummary } from '@shared/types';
import { useI18n } from '../i18n';

export function Navigator({ tasks }: { tasks: TaskSummary[] }) {
  const { t } = useI18n();
  return (
    <nav className="panel" aria-label={t('nav.label')}>
      <section className="panel__section" aria-labelledby="nav-repos">
        <h2 id="nav-repos" className="panel__heading">
          {t('nav.repositories')}
        </h2>
        <p className="empty">{t('nav.repositories.empty')}</p>
        <button type="button" className="button button--quiet" disabled aria-describedby="nav-repos-later">
          {t('nav.repositories.connect')}
        </button>
        <p id="nav-repos-later" className="hint">
          {t('nav.repositories.connectLater')}
        </p>
      </section>
      <section className="panel__section" aria-labelledby="nav-tasks">
        <h2 id="nav-tasks" className="panel__heading">
          {t('nav.tasks')}
          <span className="panel__count">{t('nav.tasks.count', { count: tasks.length })}</span>
        </h2>
        {tasks.length === 0 ? (
          <p className="empty">{t('nav.tasks.empty')}</p>
        ) : (
          <ul className="list">
            {tasks.map((task) => (
              <li key={task.id} className="list__item">
                <span className="list__title">{task.title}</span>
                <span className={`badge badge--${task.status}`} data-testid={`task-status-${task.id}`}>
                  {t(`status.${task.status}`)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </nav>
  );
}
