import { useState } from 'react';
import type { Memory, MemoryKind } from '@shared/project';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { OpenFile } from '../editor';
import type { Studio } from '../studio';
import { Icon, type IconName } from './Icon';
import { L10nAudit } from './L10nAudit';
import { EmptyState, Page } from './Page';
import { ProjectMapView } from './ProjectMapView';
import { SearchPane } from './SearchPane';

const KINDS: MemoryKind[] = ['convention', 'preference', 'decision', 'summary'];
const TABS = [
  { id: 'search', icon: 'search' },
  { id: 'rules', icon: 'bookmark' },
  { id: 'map', icon: 'agents' },
  { id: 'l10n', icon: 'globe' },
] as const satisfies readonly { id: string; icon: IconName }[];
type Tab = (typeof TABS)[number]['id'];

/** Knowing the project: find text, keep rules for the agents, see its structure, check translations. */
export function ProjectView({ studio, onOpenFile }: { studio: Studio; onOpenFile: (file: OpenFile) => void }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('search');
  return (
    <div className="project2">
      <div className="subtabs" role="tablist" aria-label={t('center.tab.project')}>
        {TABS.map((x) => (
          <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} className="subtabs__tab" onClick={() => setTab(x.id)}>
            <Icon name={x.icon} size={14} />
            {t(`project.tab.${x.id}` as MessageKey)}
          </button>
        ))}
      </div>
      {studio.repos.length === 0 ? (
        <EmptyState icon="folder" title={t('center.noRepos')} />
      ) : (
        <>
          {tab === 'search' && <SearchPane studio={studio} onOpenFile={onOpenFile} />}
          {tab === 'rules' && <Rules studio={studio} />}
          {tab === 'map' && <ProjectMapView studio={studio} onOpenFile={onOpenFile} />}
          {tab === 'l10n' && <L10nAudit studio={studio} onOpenFile={onOpenFile} />}
        </>
      )}
    </div>
  );
}

function Rules({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const [exported, setExported] = useState<string | null>(null);
  const pinnedFirst = [...studio.memories].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  return (
    <Page
      title={t('project.memory')}
      body={t('project.memory.note')}
      actions={
        studio.memories.length > 0 && (
          <button
            type="button"
            className="button"
            onClick={async () => {
              const path = await studio.exportMemory();
              if (path) setExported(path);
            }}
          >
            {t('project.memory.export')}
          </button>
        )
      }
    >
      {exported && <p className="callout callout--ok">{t('project.memory.exported', { path: exported })}</p>}
      <NewMemory studio={studio} />
      {studio.memories.length === 0 ? (
        <EmptyState icon="bookmark" title={t('project.memory.empty')} body={t('rules.emptyBody')} />
      ) : (
        <ul className="rules">
          {pinnedFirst.map((m) => (
            <MemoryItem key={m.id} memory={m} studio={studio} />
          ))}
        </ul>
      )}
    </Page>
  );
}

function NewMemory({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<MemoryKind>('convention');
  const [repoId, setRepoId] = useState<string>('');
  const [text, setText] = useState('');
  return (
    <form
      className="rule-new"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        await studio.memoryAction('memory.create', { kind, text, repoId: repoId || null });
        setText('');
      }}
    >
      <textarea
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }}
        aria-label={t('project.memory.text')}
        placeholder={t('rules.placeholder')}
      />
      <div className="rule-new__bar">
        <select value={kind} onChange={(e) => setKind(e.target.value as MemoryKind)} aria-label={t('project.memory.kind')}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`memory.kind.${k}`)}
            </option>
          ))}
        </select>
        <select value={repoId} onChange={(e) => setRepoId(e.target.value)} aria-label={t('project.memory.repo')}>
          <option value="">{t('project.memory.global')}</option>
          {studio.repos.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <button type="submit" className="button button--primary" disabled={!text.trim()}>
          {t('project.memory.add')}
        </button>
      </div>
    </form>
  );
}

function MemoryItem({ memory, studio }: { memory: Memory; studio: Studio }) {
  const { t, formatDate } = useI18n();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(memory.text);
  const repo = studio.repos.find((r) => r.id === memory.repoId);
  const act = (method: 'memory.update' | 'memory.confirm' | 'memory.delete', params: object) => void studio.memoryAction(method, { id: memory.id, ...params } as never);
  return (
    <li className={`memory rule ${memory.pinned ? 'rule--pinned' : ''}`} data-testid={`memory-${memory.id}`}>
      {editing ? (
        <form
          className="rule__edit"
          onSubmit={async (e) => {
            e.preventDefault();
            await studio.memoryAction('memory.update', { id: memory.id, text });
            setEditing(false);
          }}
        >
          <input autoFocus className="input" value={text} onChange={(e) => setText(e.target.value)} aria-label={t('project.memory.text')} />
          <button type="submit" className="button button--primary">
            {t('project.memory.save')}
          </button>
        </form>
      ) : (
        <p className="rule__text">{memory.text}</p>
      )}
      <div className="rule__meta">
        <span>{t(`memory.kind.${memory.kind}`)}</span>
        <span>{repo?.name ?? t('project.memory.global')}</span>
        <time dateTime={memory.updatedAt}>{formatDate(memory.updatedAt)}</time>
        {memory.sources.length > 0 && <span title={memory.sources.map((x) => x.path).join('\n')}>{t('rules.sources', { count: memory.sources.length })}</span>}
        {memory.stale && (
          <button type="button" className="rule__stale" onClick={() => act('memory.confirm', {})} title={t('project.memory.confirm')}>
            <Icon name="warning" size={12} /> {t('project.memory.stale')}
          </button>
        )}
      </div>
      <div className="rule__actions">
        <button type="button" className="icon-button" onClick={() => act('memory.update', { pinned: !memory.pinned })} aria-pressed={memory.pinned} aria-label={memory.pinned ? t('project.memory.unpin') : t('project.memory.pin')} title={memory.pinned ? t('project.memory.unpin') : t('project.memory.pin')}>
          <Icon name="star" size={15} />
        </button>
        {!editing && (
          <button type="button" className="icon-button" onClick={() => setEditing(true)} aria-label={t('project.memory.edit')} title={t('project.memory.edit')}>
            <Icon name="edit" size={15} />
          </button>
        )}
        <button type="button" className="icon-button" onClick={() => act('memory.delete', {})} aria-label={t('project.memory.delete')} title={t('project.memory.delete')}>
          <Icon name="trashIcon" size={15} />
        </button>
      </div>
    </li>
  );
}
