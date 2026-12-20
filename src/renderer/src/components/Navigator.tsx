import { useState } from 'react';
import type { Repository } from '@shared/tasks';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { StateBadge } from './StateBadge';
import { Icon } from './Icon';

export function Navigator({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  return (
    <nav className="panel" aria-label={t('nav.label')}>
      <section className="panel__section" aria-labelledby="nav-repos">
        <h2 id="nav-repos" className="panel__heading">
          {t('nav.repositories')}
          {studio.repos.length > 0 && (
            <button type="button" className="icon-button icon-button--small" onClick={() => void studio.connectRepo()} aria-label={t('nav.repositories.connect')} title={t('nav.repositories.connect')}>
              <Icon name="plus" size={14} />
            </button>
          )}
        </h2>
        {studio.repos.length === 0 && <p className="empty">{t('nav.repositories.empty')}</p>}
        <ul className="list">
          {studio.repos.map((repo) => (
            <RepoItem key={repo.id} repo={repo} studio={studio} />
          ))}
        </ul>
        {studio.repos.length === 0 && (
          <button type="button" className="button button--quiet" onClick={() => void studio.connectRepo()}>
            <Icon name="folder" size={14} />
            {t('nav.repositories.connect')}
          </button>
        )}
      </section>
      <section className="panel__section" aria-labelledby="nav-tasks">
        <h2 id="nav-tasks" className="panel__heading">
          {t('nav.tasks')}
          <span className="panel__count">{t('nav.tasks.count', { count: studio.tasks.length })}</span>
        </h2>
        <button type="button" className="button button--new" onClick={() => studio.selectTask(null)} aria-pressed={studio.selectedTask === null}>
          <Icon name="plus" size={15} />
          {t('nav.tasks.new')}
        </button>
        {studio.tasks.length === 0 ? (
          <p className="empty">{t('nav.tasks.empty')}</p>
        ) : (
          <ul className="list" aria-label={t('nav.tasks')}>
            {studio.tasks.map((task) => (
              <li key={task.id}>
                <button
                  type="button"
                  className="list__item list__button"
                  aria-current={studio.selectedTask?.id === task.id ? 'true' : undefined}
                  onClick={() => studio.selectTask(task.id)}
                  data-testid={`task-${task.id}`}
                >
                  <span className={`task-dot task-dot--${task.state}`} aria-hidden="true" />
                  <span className="list__title">{task.title}</span>
                  <StateBadge state={task.state} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </nav>
  );
}

function RepoItem({ repo, studio }: { repo: Repository; studio: Studio }) {
  const { t } = useI18n();
  const [testCommand, setTestCommand] = useState(repo.testCommand ?? '');
  const changed = testCommand.trim() !== (repo.testCommand ?? '');
  return (
    <li className="repo">
      <div className="repo__head">
        <Icon name="folder" size={15} className="repo__icon" />
        <span className="list__title repo__name" title={repo.path}>
          {repo.name}
        </span>
        <button type="button" className="icon-button icon-button--small repo__remove" onClick={() => void studio.removeRepo(repo.id)} aria-label={`${t('nav.repo.remove')}: ${repo.name}`} title={t('nav.repo.remove')}>
          <Icon name="close" size={13} />
        </button>
      </div>
      <span className="repo__branch" title={t('nav.repo.base', { branch: repo.baseBranch })}>
        <Icon name="branch" size={12} />
        {repo.baseBranch}
      </span>
      <form
        className="repo__form"
        onSubmit={(event) => {
          event.preventDefault();
          void studio.updateRepo(repo.id, { testCommand: testCommand.trim() || null });
        }}
      >
        <label className="sr-only" htmlFor={`tests-${repo.id}`}>
          {t('nav.repo.tests')}
        </label>
        <span className="repo__label" aria-hidden="true">
          Test
        </span>
        <input
          id={`tests-${repo.id}`}
          className="input input--small"
          value={testCommand}
          placeholder={t('nav.repo.testsPlaceholder')}
          aria-label={`${t('nav.repo.tests')}: ${repo.name}`}
          onChange={(e) => setTestCommand(e.target.value)}
        />
        {changed && (
          <button type="submit" className="button button--small">
            {t('nav.repo.save')}
          </button>
        )}
      </form>
    </li>
  );
}
