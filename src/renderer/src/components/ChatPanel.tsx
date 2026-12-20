import type { RefObject } from 'react';
import type { Preferences } from '@shared/types';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { Composer } from './Composer';
import { Inspector } from './Inspector';
import { TaskActions, Timeline } from './Timeline';

export type SideTab = 'chat' | 'agents';

interface Props {
  side: SideTab;
  onSide: (side: SideTab) => void;
  draft: string;
  onDraftChange: (draft: string) => void;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  prefs: Preferences;
  onPrefsChange: (patch: Partial<Preferences>) => Promise<Preferences>;
  studio: Studio;
}

/** Cursor-style secondary sidebar: the agent conversation with its composer, and agents/limits/approvals. */
export function ChatPanel({ side, onSide, draft, onDraftChange, composerRef, prefs, onPrefsChange, studio }: Props) {
  const { t } = useI18n();
  const pending = studio.tasks.filter((task) => task.state === 'awaiting_approval' || task.state === 'needs_decision').length;
  const tabs: { id: SideTab; label: string; badge?: number }[] = [
    { id: 'chat', label: t('center.tab.conversation') },
    { id: 'agents', label: t('inspector.agents'), badge: pending },
  ];
  return (
    <aside className="chat" aria-label={t('inspector.label')}>
      <div role="tablist" aria-label={t('inspector.label')} className="chat__tabs">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            id={`side-${tab.id}`}
            aria-selected={side === tab.id}
            aria-controls={`side-panel-${tab.id}`}
            tabIndex={side === tab.id ? 0 : -1}
            className="chat__tab"
            onClick={() => onSide(tab.id)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') onSide(side === 'chat' ? 'agents' : 'chat');
            }}
          >
            {tab.label}
            {tab.badge ? <span className="chat__badge">{tab.badge}</span> : null}
          </button>
        ))}
        <span className="chat__spacer" />
      </div>
      <div id="side-panel-chat" role="tabpanel" aria-labelledby="side-chat" className="chat__body" hidden={side !== 'chat'}>
        <div className="chat__scroll">
          {studio.selectedTask ? (
            <Timeline task={studio.selectedTask} events={studio.events} studio={studio} />
          ) : (
            <div className="chat__empty">
              <p className="chat__emptyTitle">{t('welcome.title')}</p>
              <p className="hint">{studio.repos.length === 0 ? t('center.noRepos') : t('center.conversation.empty')}</p>
              {studio.error && (
                <p className="callout callout--error" role="alert">
                  {t('error.title')}: {studio.error}
                </p>
              )}
            </div>
          )}
        </div>
        {studio.selectedTask && <TaskActions task={studio.selectedTask} studio={studio} />}
        <Composer ref={composerRef} draft={draft} onDraftChange={onDraftChange} prefs={prefs} onPrefsChange={onPrefsChange} studio={studio} />
      </div>
      <div id="side-panel-agents" role="tabpanel" aria-labelledby="side-agents" className="chat__body chat__body--agents" hidden={side !== 'agents'}>
        <Inspector studio={studio} />
      </div>
    </aside>
  );
}
