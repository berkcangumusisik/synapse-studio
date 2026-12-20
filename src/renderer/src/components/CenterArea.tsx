import { useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { Preferences } from '@shared/types';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { Composer } from './Composer';
import { Timeline } from './Timeline';
import { DiffView } from './DiffView';
import { ProjectView } from './ProjectView';
import { PreviewView } from './PreviewView';
import { PrototypesView } from './PrototypesView';
import { ExportView } from './ExportView';
import { DocumentsView } from './DocumentsView';
import { OfficeView } from './OfficeView';
import { Logo } from './Icon';

const TABS = [
  { id: 'conversation', label: 'center.tab.conversation' },
  { id: 'diff', label: 'center.tab.diff' },
  { id: 'project', label: 'center.tab.project' },
  { id: 'preview', label: 'center.tab.preview' },
  { id: 'prototypes', label: 'center.tab.prototypes' },
  { id: 'export', label: 'center.tab.export' },
  { id: 'documents', label: 'center.tab.documents' },
  { id: 'office', label: 'center.tab.office' },
] as const satisfies readonly { id: string; label: MessageKey }[];

interface Props {
  draft: string;
  onDraftChange: (draft: string) => void;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  prefs: Preferences;
  onPrefsChange: (patch: Partial<Preferences>) => Promise<Preferences>;
  studio: Studio;
}

export function CenterArea({ draft, onDraftChange, composerRef, prefs, onPrefsChange, studio }: Props) {
  const { t } = useI18n();
  const [active, setActive] = useState<(typeof TABS)[number]['id']>('conversation');
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: KeyboardEvent) => {
    const index = TABS.findIndex((tab) => tab.id === active);
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    const next = (index + delta + TABS.length) % TABS.length;
    setActive(TABS[next]!.id);
    tabRefs.current[next]?.focus();
  };

  return (
    <section className="center">
      <div role="tablist" aria-label={t('center.tabs')} className="tabs" onKeyDown={onKeyDown}>
        {TABS.map((tab, index) => (
          <button
            key={tab.id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            role="tab"
            type="button"
            id={`tab-${tab.id}`}
            aria-selected={tab.id === active}
            aria-controls={`tabpanel-${tab.id}`}
            tabIndex={tab.id === active ? 0 : -1}
            className="tabs__tab"
            onClick={() => setActive(tab.id)}
          >
            {t(tab.label)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`tabpanel-${active}`} aria-labelledby={`tab-${active}`} className="center__content">
        {active === 'conversation' &&
          (studio.selectedTask ? (
            <Timeline task={studio.selectedTask} events={studio.events} studio={studio} />
          ) : (
            <div className="welcome">
              <Logo size={48} />
              <h2 className="welcome__title">{t('welcome.title')}</h2>
              <p className="welcome__lead">{studio.repos.length === 0 ? t('center.noRepos') : t('center.conversation.empty')}</p>
              <ul className="welcome__tips">
                <li>
                  <kbd>/</kbd> {t('welcome.slash')}
                </li>
                <li>
                  <kbd>⌘K</kbd> {t('welcome.palette')}
                </li>
                <li>
                  <kbd>⌘↩</kbd> {t('welcome.send')}
                </li>
              </ul>
              {studio.error && (
                <p className="callout callout--error" role="alert">
                  {t('error.title')}: {studio.error}
                </p>
              )}
            </div>
          ))}
        {active === 'diff' && <DiffView task={studio.selectedTask} />}
        {active === 'project' && <ProjectView studio={studio} />}
        {active === 'preview' && <PreviewView studio={studio} />}
        {active === 'export' && <ExportView studio={studio} />}
        {active === 'documents' && <DocumentsView />}
        {active === 'office' && <OfficeView studio={studio} />}
        {active === 'prototypes' && (
          <PrototypesView
            studio={studio}
            onUseForTask={(text) => {
              onDraftChange(text);
              setActive('conversation');
            }}
          />
        )}
      </div>
      {/* The composer stays mounted on every tab so its draft is never lost. */}
      <Composer ref={composerRef} draft={draft} onDraftChange={onDraftChange} prefs={prefs} onPrefsChange={onPrefsChange} studio={studio} />
    </section>
  );
}
