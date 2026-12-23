import type { RefObject } from 'react';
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
import type { EditorStore, OpenFile } from '../editor';
import { EditorTabs } from './EditorTabs';
import { EditorPane, type EditorHandle } from './EditorPane';

export const VIEWS = [
  { id: 'diff', label: 'center.tab.diff', icon: 'scm' },
  { id: 'project', label: 'center.tab.project', icon: 'search' },
  { id: 'preview', label: 'center.tab.preview', icon: 'preview' },
  { id: 'prototypes', label: 'center.tab.prototypes', icon: 'sparkle' },
  { id: 'export', label: 'center.tab.export', icon: 'export' },
  { id: 'documents', label: 'center.tab.documents', icon: 'book' },
  { id: 'office', label: 'center.tab.office', icon: 'agents' },
] as const satisfies readonly { id: string; label: MessageKey; icon: IconName }[];

export type CenterTab = (typeof VIEWS)[number]['id'] | 'file';

interface Props {
  tab: CenterTab;
  /** The view shown last, kept as the first tab next to the open files. */
  view: Exclude<CenterTab, 'file'>;
  onTab: (tab: CenterTab) => void;
  store: EditorStore;
  editorRef: RefObject<EditorHandle | null>;
  onDraftChange: (draft: string) => void;
  onUseForTask: () => void;
  studio: Studio;
}

export function CenterArea({ tab: active, view: lastView, onTab, store, editorRef, onDraftChange, onUseForTask, studio }: Props) {
  const { t } = useI18n();
  const view = VIEWS.find((v) => v.id === lastView)!;
  const file = store.activeTab;
  const repoName = file ? studio.repos.find((r) => r.id === file.repoId)?.name : undefined;
  return (
    <section className="center">
      <EditorTabs
        store={store}
        active={active === 'file'}
        onSelect={(key) => {
          store.activate(key);
          onTab('file');
        }}
      >
        <button type="button" className={`etab etab--view ${active === 'file' ? '' : 'etab--active'}`} onClick={() => onTab(lastView)}>
          <Icon name={view.icon} size={14} />
          <span className="etab__name">{t(view.label)}</span>
        </button>
      </EditorTabs>
      {active === 'file' && file && (
        <div className="editor__crumbs" title={file.path}>
          {[repoName, ...file.path.split('/')].filter(Boolean).map((part, i, all) => (
            <span key={i} className={i === all.length - 1 ? 'editor__crumb--last' : ''}>
              {part}
              {i < all.length - 1 && <Icon name="chevron" size={12} />}
            </span>
          ))}
        </div>
      )}
      <div role="tabpanel" id="editor-panel" aria-labelledby={active === 'file' ? undefined : `tab-${active}`} aria-label={active === 'file' ? file?.path : undefined} className="center__content">
        {active === 'file' && <EditorPane store={store} ref={editorRef} />}
        {active === 'diff' &&
          (studio.selectedTask ? (
            <DiffView task={studio.selectedTask} />
          ) : (
            <div className="welcome">
              <Logo size={56} />
              <h2 className="welcome__title">{t('app.name')}</h2>
              <ul className="welcome__tips">
                <li>
                  <span>{t('welcome.quickOpen')}</span>
                  <kbd>⌘P</kbd>
                </li>
                <li>
                  <span>{t('welcome.palette')}</span>
                  <kbd>⇧⌘P</kbd>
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
                  <kbd>↩</kbd>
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
