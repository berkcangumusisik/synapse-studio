import { useState } from 'react';
import type { Memory, MemoryKind, SearchHit } from '@shared/project';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import { L10nAudit } from './L10nAudit';
import { ProjectMapView } from './ProjectMapView';
import type { Studio } from '../studio';

const KINDS: MemoryKind[] = ['convention', 'preference', 'decision', 'summary'];

/** Local project intelligence: index status per repository, search, and editable memory. */
export function ProjectView({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [exported, setExported] = useState<string | null>(null);

  const search = async () => {
    if (!query.trim()) return setHits(null);
    setHits(await window.synapse.request('index.search', { query }));
  };

  return (
    <div className="project">
      <section className="card" aria-labelledby="project-index">
        <h3 id="project-index">{t('project.index')}</h3>
        <p className="hint">{t('project.index.note')}</p>
        <ul className="mono-list">
          {studio.repos.map((repo) => {
            const status = studio.indexStatus[repo.id];
            const key = `project.index.status.${status?.status ?? 'none'}` as MessageKey;
            return (
              <li key={repo.id} className="project__row">
                <span className="list__title">{repo.name}</span>
                <span className="hint" data-testid={`index-${repo.id}`}>
                  {t(key, { files: status?.files ?? 0, skipped: status?.skipped ?? 0 })}
                </span>
                <button type="button" className="button button--small" onClick={() => void studio.reindex(repo.id)} disabled={status?.status === 'indexing'}>
                  {t('project.index.update')}
                </button>
              </li>
            );
          })}
        </ul>
        <form
          className="project__search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('project.search')} placeholder={t('project.search')} />
          <button type="submit" className="button">
            {t('project.search')}
          </button>
        </form>
        {hits && (
          <ul className="hits" aria-label={t('project.search')}>
            {hits.length === 0 && <li className="hint">{t('project.search.empty')}</li>}
            {hits.map((h) => (
              <li key={`${h.repoId}:${h.path}`} className="hit">
                <code>
                  {h.repo}/{h.path}
                </code>
                <span className="hint">{h.snippet}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ProjectMapView studio={studio} />
      <L10nAudit studio={studio} />

      <section className="card" aria-labelledby="project-memory">
        <h3 id="project-memory">
          {t('project.memory')}
          <button
            type="button"
            className="button button--small"
            onClick={async () => {
              const path = await studio.exportMemory();
              if (path) setExported(path);
            }}
          >
            {t('project.memory.export')}
          </button>
        </h3>
        <p className="hint">{t('project.memory.note')}</p>
        {exported && <p className="callout callout--ok">{t('project.memory.exported', { path: exported })}</p>}
        <NewMemory studio={studio} />
        {studio.memories.length === 0 ? (
          <p className="empty">{t('project.memory.empty')}</p>
        ) : (
          <ul className="memories">
            {studio.memories.map((m) => (
              <MemoryItem key={m.id} memory={m} studio={studio} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function NewMemory({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<MemoryKind>('convention');
  const [repoId, setRepoId] = useState<string>('');
  const [text, setText] = useState('');
  return (
    <form
      className="memory-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        await studio.memoryAction('memory.create', { kind, text, repoId: repoId || null });
        setText('');
      }}
    >
      <label>
        <span className="sr-only">{t('project.memory.kind')}</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as MemoryKind)} aria-label={t('project.memory.kind')}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`memory.kind.${k}`)}
            </option>
          ))}
        </select>
      </label>
      <select value={repoId} onChange={(e) => setRepoId(e.target.value)} aria-label={t('project.memory.repo')}>
        <option value="">{t('project.memory.global')}</option>
        {studio.repos.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
      <input className="input" value={text} onChange={(e) => setText(e.target.value)} aria-label={t('project.memory.text')} placeholder={t('project.memory.text')} />
      <button type="submit" className="button" disabled={!text.trim()}>
        {t('project.memory.add')}
      </button>
    </form>
  );
}

function MemoryItem({ memory, studio }: { memory: Memory; studio: Studio }) {
  const { t, formatDate } = useI18n();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(memory.text);
  const repo = studio.repos.find((r) => r.id === memory.repoId);
  return (
    <li className={`memory ${memory.pinned ? 'memory--pinned' : ''}`} data-testid={`memory-${memory.id}`}>
      <div className="memory__head">
        <span className="badge badge--info">{t(`memory.kind.${memory.kind}`)}</span>
        <span className="hint">{repo?.name ?? t('project.memory.global')}</span>
        <time className="hint" dateTime={memory.updatedAt}>
          {formatDate(memory.updatedAt)}
        </time>
        {memory.stale && <span className="badge badge--warn">{t('project.memory.stale')}</span>}
      </div>
      {editing ? (
        <form
          className="memory-form"
          onSubmit={async (e) => {
            e.preventDefault();
            await studio.memoryAction('memory.update', { id: memory.id, text });
            setEditing(false);
          }}
        >
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} aria-label={t('project.memory.text')} />
          <button type="submit" className="button button--small">
            {t('project.memory.save')}
          </button>
        </form>
      ) : (
        <p className="prose">{memory.text}</p>
      )}
      {memory.sources.length > 0 && (
        <details>
          <summary className="hint">{t('project.memory.sources')}</summary>
          <ul className="mono-list">
            {memory.sources.map((s) => (
              <li key={`${s.repoId}:${s.path}`}>
                <code>{s.path}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="memory__actions">
        <button type="button" className="button button--ghost button--small" onClick={() => void studio.memoryAction('memory.update', { id: memory.id, pinned: !memory.pinned })} aria-pressed={memory.pinned}>
          {memory.pinned ? t('project.memory.unpin') : t('project.memory.pin')}
        </button>
        {!editing && (
          <button type="button" className="button button--ghost button--small" onClick={() => setEditing(true)}>
            {t('project.memory.edit')}
          </button>
        )}
        {memory.stale && (
          <button type="button" className="button button--ghost button--small" onClick={() => void studio.memoryAction('memory.confirm', { id: memory.id })}>
            {t('project.memory.confirm')}
          </button>
        )}
        <button type="button" className="button button--ghost button--small" onClick={() => void studio.memoryAction('memory.delete', { id: memory.id })}>
          {t('project.memory.delete')}
        </button>
      </div>
    </li>
  );
}
