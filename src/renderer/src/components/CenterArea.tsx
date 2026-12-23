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
import { FileView } from './FileView';
import { FileIcon } from './FileIcon';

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
export interface OpenFile {
  repoId: string;
  path: string;
}

interface Props {
  tab: CenterTab;
  file: OpenFile | null;
  onDraftChange: (draft: string) => void;
  onUseForTask: () => void;
  studio: Studio;
}

export function CenterArea({ tab: active, file, onDraftChange, onUseForTask, studio }: Props) {
  const { t } = useI18n();
  const view = VIEWS.find((v) => v.id === active);
  const repoName = file ? studio.repos.find((r) => r.id === file.repoId)?.name : undefined;
  return (
    <section className="center">
      <div className="editor__bar">
        {active === 'file' && file ? (
          <span className="editor__crumbs" title={file.path}>
            <FileIcon name={file.path.split('/').pop() ?? file.path} />
            {[repoName, ...file.path.split('/')].filter(Boolean).map((part, i, all) => (
              <span key={i} className={i === all.length - 1 ? 'editor__crumb--last' : ''}>
                {part}
                {i < all.length - 1 && <Icon name="chevron" size={12} />}
              </span>
            ))}
          </span>
        ) : (
          <span className="editor__crumbs">
            {view && <Icon name={view.icon} size={14} />}
            <span className="editor__crumb--last">{view ? t(view.label) : ''}</span>
          </span>
        )}
      </div>
      <div role="tabpanel" id="editor-panel" aria-labelledby={active === 'file' ? undefined : `tab-${active}`} aria-label={active === 'file' ? file?.path : undefined} className="center__content">
        {active === 'file' && file && <FileView repoId={file.repoId} path={file.path} stamp={studio.events.length} />}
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
