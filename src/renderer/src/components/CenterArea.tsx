import { useRef, type KeyboardEvent } from 'react';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { DiffView } from './DiffView';
import { ProjectView } from './ProjectView';
import { PreviewView } from './PreviewView';
import { PrototypesView } from './PrototypesView';
import { ExportView } from './ExportView';
import { DocumentsView } from './DocumentsView';
import { OfficeView } from './OfficeView';
import { Logo, Icon, type IconName } from './Icon';

const TABS = [
  { id: 'diff', label: 'center.tab.diff', icon: 'diff' },
  { id: 'project', label: 'center.tab.project', icon: 'search' },
  { id: 'preview', label: 'center.tab.preview', icon: 'panelRight' },
  { id: 'prototypes', label: 'center.tab.prototypes', icon: 'sparkle' },
  { id: 'export', label: 'center.tab.export', icon: 'export' },
  { id: 'documents', label: 'center.tab.documents', icon: 'explorer' },
  { id: 'office', label: 'center.tab.office', icon: 'agents' },
] as const satisfies readonly { id: string; label: MessageKey; icon: IconName }[];

export type CenterTab = (typeof TABS)[number]['id'];

interface Props {
  tab: CenterTab;
  onTab: (tab: CenterTab) => void;
  onDraftChange: (draft: string) => void;
  onUseForTask: () => void;
  studio: Studio;
}

export function CenterArea({ tab: active, onTab: setActive, onDraftChange, onUseForTask, studio }: Props) {
  const { t } = useI18n();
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
            <Icon name={tab.icon} size={14} />
            {t(tab.label)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`tabpanel-${active}`} aria-labelledby={`tab-${active}`} className="center__content">
        {active === 'diff' &&
          (studio.selectedTask ? (
            <DiffView task={studio.selectedTask} />
          ) : (
            <div className="welcome">
              <Logo size={56} />
              <h2 className="welcome__title">{t('app.name')}</h2>
              <ul className="welcome__tips">
                <li>
                  <span>{t('welcome.palette')}</span>
                  <kbd>⌘K</kbd>
                </li>
                <li>
                  <span>{t('welcome.chat')}</span>
                  <kbd>⌘L</kbd>
                </li>
                <li>
                  <span>{t('welcome.slash')}</span>
                  <kbd>/</kbd>
                </li>
                <li>
                  <span>{t('welcome.send')}</span>
                  <kbd>⌘↩</kbd>
                </li>
              </ul>
            </div>
          ))}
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
              onUseForTask();
            }}
          />
        )}
      </div>
    </section>
  );
}
