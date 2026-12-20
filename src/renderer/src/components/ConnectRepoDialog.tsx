import { useEffect, useMemo, useState } from 'react';
import type { GitHubRepo, GitHubStatus } from '@shared/github';
import { foldForSearch } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { Dialog } from './Dialog';
import { BrandMark, Icon } from './Icon';

/** Connect a repository: clone one of your GitHub repositories, or pick a local folder. */
export function ConnectRepoDialog({ open, onClose, studio }: { open: boolean; onClose: () => void; studio: Studio }) {
  const { t, formatDate } = useI18n();
  const [status, setStatus] = useState<(GitHubStatus & { parent: string }) | null>(null);
  const [repos, setRepos] = useState<GitHubRepo[] | null>(null);
  const [query, setQuery] = useState('');
  const [cloning, setCloning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    void window.synapse.github.status().then((s) => {
      setStatus(s);
      if (s.state === 'ready') void window.synapse.github.repos().then(setRepos, () => setError(t('github.listFailed')));
    });
  }, [open, t]);

  const shown = useMemo(() => {
    const q = foldForSearch(query.trim());
    return (repos ?? []).filter((r) => !q || foldForSearch(`${r.fullName} ${r.description}`).includes(q));
  }, [repos, query]);
  const connected = new Set(studio.repos.map((r) => r.name));

  const clone = async (fullName: string) => {
    setCloning(fullName);
    setError(null);
    try {
      await studio.cloneRepo(fullName);
      onClose();
    } catch (e) {
      setError(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      setCloning(null);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} labelledBy="connect-title" className="connect">
      <header className="dialog__header">
        <h2 id="connect-title">{t('nav.repositories.connect')}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label={t('github.close')}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <section className="connect__github" aria-label="GitHub">
        <div className="connect__account">
          <BrandMark brand="github" size={18} />
          {status === null && <span className="hint">{t('agent.checking')}</span>}
          {status?.state === 'missing' && <span className="hint">{t('github.missing')}</span>}
          {status?.state === 'signed_out' && (
            <span className="hint">
              {t('github.signedOut')} <code>gh auth login</code>
            </span>
          )}
          {status?.state === 'ready' && <strong>{status.login}</strong>}
          {status?.state === 'ready' && (
            <button type="button" className="connect__parent" onClick={() => void window.synapse.github.chooseParent().then((parent) => setStatus((s) => (s ? { ...s, parent } : s)))} title={t('github.changeParent')}>
              <Icon name="folder" size={13} />
              <span>{status.parent.replace(/^\/Users\/[^/]+/, '~')}</span>
            </button>
          )}
        </div>
        {status?.state === 'ready' && (
          <>
            <label className="connect__search">
              <Icon name="search" size={14} />
              <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('github.search')} aria-label={t('github.search')} autoFocus />
            </label>
            <ul className="connect__list" aria-label={t('github.repos')}>
              {repos === null && <li className="hint connect__empty">{t('agent.checking')}</li>}
              {repos !== null && shown.length === 0 && <li className="hint connect__empty">{t('project.search.empty')}</li>}
              {shown.map((r) => {
                const name = r.fullName.split('/')[1]!;
                const done = connected.has(name);
                return (
                  <li key={r.fullName} className="connect__row">
                    <Icon name={r.private ? 'lock' : 'repo'} size={15} />
                    <span className="connect__name">
                      <span>
                        <span className="connect__owner">{r.fullName.split('/')[0]}/</span>
                        <strong>{name}</strong>
                      </span>
                      {r.description && <span className="connect__desc">{r.description}</span>}
                    </span>
                    <span className="connect__meta">
                      {r.language && <span>{r.language}</span>}
                      <span>{formatDate(r.updatedAt)}</span>
                    </span>
                    <button type="button" className="button button--small" disabled={done || cloning !== null} onClick={() => void clone(r.fullName)} aria-label={`${t('github.clone')}: ${r.fullName}`}>
                      {done ? t('github.connected') : cloning === r.fullName ? t('github.cloning') : t('github.clone')}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {error && (
          <p className="callout callout--error" role="alert">
            {error}
          </p>
        )}
      </section>
      <footer className="connect__footer">
        <button
          type="button"
          className="button"
          onClick={() => {
            onClose();
            void studio.connectRepo();
          }}
        >
          <Icon name="folderOpened" size={14} />
          {t('github.local')}
        </button>
      </footer>
    </Dialog>
  );
}
