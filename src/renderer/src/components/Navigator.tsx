import { useEffect, useState } from 'react';
import type { Repository } from '@shared/tasks';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { Icon } from './Icon';
import { ConnectRepoDialog } from './ConnectRepoDialog';
import { FileIcon } from './FileIcon';
import type { OpenFile } from '../editor';
import type { FileEntry } from '@shared/files';

/** Explorer-style sidebar: repositories and tasks as two collapsible tree sections. */
export function Navigator({ studio, openFile, onOpenFile }: { studio: Studio; openFile: OpenFile | null; onOpenFile: (file: OpenFile, options?: { pin?: boolean }) => void }) {
  const { t } = useI18n();
  const [reposOpen, setReposOpen] = useState(true);
  const [tasksOpen, setTasksOpen] = useState(true);
  const [connectOpen, setConnectOpen] = useState(false);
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
            <button type="button" className="icon-button icon-button--tiny" onClick={() => setConnectOpen(true)} aria-label={t('nav.repositories.connect')} title={t('nav.repositories.connect')}>
              <Icon name="plus" size={14} />
            </button>
          )}
        </h2>
        {reposOpen && (
          <>
            {studio.repos.length === 0 && (
              <div className="tree__empty">
                <p className="hint">{t('nav.repositories.empty')}</p>
                <button type="button" className="button button--primary button--block" onClick={() => setConnectOpen(true)}>
                  <Icon name="folder" size={14} />
                  {t('nav.repositories.connect')}
                </button>
              </div>
            )}
            <ul className="tree__list">
              {studio.repos.map((repo) => (
                <RepoItem key={repo.id} repo={repo} studio={studio} openFile={openFile} onOpenFile={onOpenFile} />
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
      <ConnectRepoDialog open={connectOpen} onClose={() => setConnectOpen(false)} studio={studio} />
    </nav>
  );
}

function RepoItem({ repo, studio, openFile, onOpenFile }: { repo: Repository; studio: Studio; openFile: OpenFile | null; onOpenFile: (file: OpenFile, options?: { pin?: boolean }) => void }) {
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
          <FileTree repoId={repo.id} dir="" depth={0} openFile={openFile} onOpenFile={onOpenFile} />
        </div>
      )}
    </li>
  );
}

/** Lazily loaded folder listing; folders expand in place, files open in the editor. */
function FileTree({ repoId, dir, depth, openFile, onOpenFile }: { repoId: string; dir: string; depth: number; openFile: OpenFile | null; onOpenFile: (file: OpenFile, options?: { pin?: boolean }) => void }) {
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  useEffect(() => {
    window.synapse.request('files.list', { repoId, path: dir }).then(setEntries, () => setEntries([]));
  }, [repoId, dir]);
  if (!entries) return null;
  const pad = { paddingLeft: 40 + depth * 12 };
  return (
    <ul className="tree__list tree__files" role="group">
      {entries.map((e) => {
        const expanded = open.has(e.path);
        const current = openFile?.repoId === repoId && openFile.path === e.path;
        return (
          <li key={e.path}>
            <button
              type="button"
              className="tree__row tree__row--file"
              style={pad}
              aria-expanded={e.kind === 'dir' ? expanded : undefined}
              aria-current={current ? 'true' : undefined}
              title={e.path}
              onDoubleClick={() => e.kind === 'file' && onOpenFile({ repoId, path: e.path }, { pin: true })}
              onClick={() => {
                if (e.kind === 'file') onOpenFile({ repoId, path: e.path });
                else
                  setOpen((prev) => {
                    const next = new Set(prev);
                    if (next.has(e.path)) next.delete(e.path);
                    else next.add(e.path);
                    return next;
                  });
              }}
            >
              {e.kind === 'dir' ? <Icon name={expanded ? 'chevronDown' : 'chevron'} size={16} className="tree__chevron" /> : <span className="tree__chevronSpace" />}
              {e.kind === 'file' && <FileIcon name={e.name} />}
              <span className="tree__label">{e.name}</span>
            </button>
            {e.kind === 'dir' && expanded && <FileTree repoId={repoId} dir={e.path} depth={depth + 1} openFile={openFile} onOpenFile={onOpenFile} />}
          </li>
        );
      })}
    </ul>
  );
}
