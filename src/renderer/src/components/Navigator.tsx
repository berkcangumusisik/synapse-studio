import { useState } from 'react';
import type { Repository } from '@shared/tasks';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { Icon } from './Icon';

/** Explorer-style sidebar: repositories and tasks as two collapsible tree sections. */
export function Navigator({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const [reposOpen, setReposOpen] = useState(true);
  const [tasksOpen, setTasksOpen] = useState(true);
  return (
    <nav className="explorer" aria-label={t('nav.label')}>
      <div className="explorer__title">{t('nav.explorer')}</div>
      <section className="tree" aria-labelledby="nav-repos">
        <h2 className="tree__heading">
          <button type="button" className="tree__toggle" aria-expanded={reposOpen} onClick={() => setReposOpen((v) => !v)} id="nav-repos">
            <Icon name="chevronDown" size={14} className="tree__chevron" />
            {t('nav.repositories')}
          </button>
          {studio.repos.length > 0 && (
            <button type="button" className="icon-button icon-button--tiny" onClick={() => void studio.connectRepo()} aria-label={t('nav.repositories.connect')} title={t('nav.repositories.connect')}>
              <Icon name="plus" size={14} />
            </button>
          )}
        </h2>
        {reposOpen && (
          <>
            {studio.repos.length === 0 && (
              <div className="tree__empty">
                <p className="hint">{t('nav.repositories.empty')}</p>
                <button type="button" className="button button--primary button--block" onClick={() => void studio.connectRepo()}>
                  <Icon name="folder" size={14} />
                  {t('nav.repositories.connect')}
                </button>
              </div>
            )}
            <ul className="tree__list">
              {studio.repos.map((repo) => (
                <RepoItem key={repo.id} repo={repo} studio={studio} />
              ))}
            </ul>
          </>
        )}
      </section>
      <section className="tree" aria-labelledby="nav-tasks">
        <h2 className="tree__heading">
          <button type="button" className="tree__toggle" aria-expanded={tasksOpen} onClick={() => setTasksOpen((v) => !v)} id="nav-tasks">
            <Icon name="chevronDown" size={14} className="tree__chevron" />
            {t('nav.tasks')}
          </button>
          <span className="tree__count" title={t('nav.tasks.count', { count: studio.tasks.length })}>
            {studio.tasks.length || ''}
          </span>
          <button
            type="button"
            className="icon-button icon-button--tiny"
            onClick={() => studio.selectTask(null)}
            aria-pressed={studio.selectedTask === null}
            aria-label={t('nav.tasks.new')}
            title={t('nav.tasks.new')}
          >
            <Icon name="plus" size={14} />
          </button>
        </h2>
        {tasksOpen &&
          (studio.tasks.length === 0 ? (
            <p className="tree__empty hint">{t('nav.tasks.empty')}</p>
          ) : (
            <ul className="tree__list" aria-label={t('nav.tasks')}>
              {studio.tasks.map((task) => {
                const state = t(`state.${task.state}` as MessageKey);
                return (
                  <li key={task.id}>
                    <button
                      type="button"
                      className="tree__row tree__row--task"
                      aria-current={studio.selectedTask?.id === task.id ? 'true' : undefined}
                      onClick={() => studio.selectTask(task.id)}
                      data-testid={`task-${task.id}`}
                      title={`${task.title} · ${state}`}
                    >
                      <span className={`task-dot task-dot--${task.state}`} aria-hidden="true" />
                      <span className="tree__label">{task.title}</span>
                      <span className="sr-only">{state}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ))}
      </section>
    </nav>
  );
}

function RepoItem({ repo, studio }: { repo: Repository; studio: Studio }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(true);
  const [testCommand, setTestCommand] = useState(repo.testCommand ?? '');
  const changed = testCommand.trim() !== (repo.testCommand ?? '');
  return (
    <li className="repo-node">
      <div className="tree__row repo-node__row">
        <button type="button" className="tree__toggle tree__toggle--row" aria-expanded={open} onClick={() => setOpen((v) => !v)} title={repo.path}>
          <Icon name="chevronDown" size={14} className="tree__chevron" />
          <Icon name="folder" size={14} className="repo-node__icon" />
          <span className="tree__label repo-node__name">{repo.name}</span>
        </button>
        <button type="button" className="icon-button icon-button--tiny tree__hover" onClick={() => void studio.removeRepo(repo.id)} aria-label={`${t('nav.repo.remove')}: ${repo.name}`} title={t('nav.repo.remove')}>
          <Icon name="close" size={12} />
        </button>
      </div>
      {open && (
        <div className="repo-node__children">
          <span className="tree__row tree__row--leaf" title={t('nav.repo.base', { branch: repo.baseBranch })}>
            <Icon name="branch" size={13} />
            <span className="tree__label tree__mono">{repo.baseBranch}</span>
          </span>
          <form
            className="tree__row tree__row--leaf repo-node__tests"
            onSubmit={(event) => {
              event.preventDefault();
              void studio.updateRepo(repo.id, { testCommand: testCommand.trim() || null });
            }}
          >
            <Icon name="check" size={13} />
            <input
              id={`tests-${repo.id}`}
              className="tree__input"
              value={testCommand}
              placeholder={t('nav.repo.testsPlaceholder')}
              aria-label={`${t('nav.repo.tests')}: ${repo.name}`}
              title={t('nav.repo.tests')}
              onChange={(e) => setTestCommand(e.target.value)}
            />
            {changed && (
              <button type="submit" className="button button--small button--primary">
                {t('nav.repo.save')}
              </button>
            )}
          </form>
        </div>
      )}
    </li>
  );
}
