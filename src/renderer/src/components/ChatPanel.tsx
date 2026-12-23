import type { RefObject } from 'react';
import type { Preferences } from '@shared/types';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { Composer } from './Composer';
import { Icon, Logo } from './Icon';
import { Inspector } from './Inspector';
import { TaskActions, Timeline } from './Timeline';
import { PENDING_STATES } from '@shared/tasks';

import type { OpenFile } from './CenterArea';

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
  onOpenFile: (file: OpenFile) => void;
}

const IDEAS = ['idea.explain', 'idea.bugs', 'idea.tests'] as const;

/** Cursor-style secondary sidebar: the agent conversation with its composer, and agents/limits/approvals. */
export function ChatPanel({ side, onSide, draft, onDraftChange, composerRef, prefs, onPrefsChange, studio, onOpenFile }: Props) {
  const { t } = useI18n();
  const pending = studio.tasks.filter((task) => PENDING_STATES.includes(task.state)).length;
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
        {studio.selectedTask && side === 'chat' && (
          <button type="button" className="icon-button icon-button--small" onClick={() => studio.selectTask(null)} aria-label={t('chat.new')} title={t('chat.new')}>
            <Icon name="plus" size={15} />
          </button>
        )}
      </div>
      <div id="side-panel-chat" role="tabpanel" aria-labelledby="side-chat" className="chat__body" hidden={side !== 'chat'}>
        <div className="chat__scroll">
          {studio.selectedTask ? (
            <Timeline task={studio.selectedTask} events={studio.events} studio={studio} onOpenFile={onOpenFile} />
          ) : (
            <div className="chat__empty">
              <Logo size={26} />
              <p className="chat__emptyTitle">{t('welcome.title')}</p>
              <p className="hint">{studio.repos.length === 0 ? t('center.noRepos') : t('center.conversation.empty')}</p>
              {studio.repos.length > 0 && draft === '' && (
                <div className="chat__ideas">
                  {IDEAS.map((idea) => (
                    <button
                      key={idea}
                      type="button"
                      className="chat__idea"
                      onClick={() => {
                        onDraftChange(t(idea));
                        composerRef.current?.focus();
                      }}
                    >
                      {t(idea)}
                      <Icon name="arrowUp" size={13} />
                    </button>
                  ))}
                </div>
              )}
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
