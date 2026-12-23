import { useState, type RefObject } from 'react';
import type { MessageKey } from '@shared/i18n';
import type { MenuCommand } from '@shared/types';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { DiffView } from './DiffView';
import { ProjectView } from './ProjectView';
import { PreviewView } from './PreviewView';
import { PrototypesView } from './PrototypesView';
import { ExportView } from './ExportView';
import { DocumentsView } from './DocumentsView';
import { OfficeView } from './OfficeView';
import { Icon, type IconName } from './Icon';
import { HomeView } from './HomeView';
import { ErrorBoundary } from './ErrorBoundary';
import type { EditorStore, OpenFile } from '../editor';
import { EditorTabs } from './EditorTabs';
import { EditorPane, type EditorHandle, type Lines } from './EditorPane';
import { ReviewPane } from './ReviewPane';
import { locate } from './EditCard';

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
  onAsk: (text: string, lines: Lines) => Promise<boolean>;
  run: (command: MenuCommand) => void;
  onRunInTerminal: (repoId: string, command: string) => void;
  onDraftChange: (draft: string) => void;
  onUseForTask: () => void;
  studio: Studio;
}

export function CenterArea({ tab: active, view: lastView, onTab, store, editorRef, onAsk, run, onRunInTerminal, onDraftChange, onUseForTask, studio }: Props) {
  const { t } = useI18n();
  const view = VIEWS.find((v) => v.id === lastView)!;
  const file = store.activeTab;
  const repoName = file ? studio.repos.find((r) => r.id === file.repoId)?.name : undefined;
  // Without a task there are no changes to show; the same place is the start screen.
  const home = lastView === 'diff' && !studio.selectedTask;
  const openInEditor = (file: OpenFile) => {
    store.open(file);
    onTab('file');
  };
  const proposal = usePendingEdit(studio);
  const [later, setLater] = useState<string | null>(null);
  const review = proposal && proposal.id !== later && (active === 'file' || active === 'diff') ? proposal : null;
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
          <Icon name={home ? 'explorer' : view.icon} size={14} />
          <span className="etab__name">{t(home ? 'home.title' : view.label)}</span>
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
        <ErrorBoundary title={t('crash.title')} retry={t('crash.retry')} resetKey={active}>
        {review && (
          <ReviewPane
            key={review.id}
            {...review}
            onLater={() => setLater(review.id)}
            onAnswer={(decision) => {
              void studio.answerEdit(review.taskId, review.id, decision);
              if (decision === 'allow' && active === 'file') store.open({ repoId: review.repoId, path: review.path });
            }}
          />
        )}
        {active === 'file' && <EditorPane store={store} ref={editorRef} onAsk={onAsk} />}
        {active === 'diff' &&
          (studio.selectedTask ? (
            <DiffView task={studio.selectedTask} studio={studio} />
          ) : (
            <HomeView
              studio={studio}
              store={store}
              run={run}
              onOpenFile={(key) => {
                store.activate(key);
                onTab('file');
              }}
            />
          ))}
        {active === 'project' && <ProjectView studio={studio} onOpenFile={openInEditor} />}
        {active === 'preview' && <PreviewView studio={studio} onRunInTerminal={onRunInTerminal} onOpenFile={openInEditor} onShowChat={onUseForTask} />}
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
        </ErrorBoundary>
      </div>
    </section>
  );
}

/** The edit the selected chat is waiting for, if its file belongs to a connected repository. */
function usePendingEdit(studio: Studio) {
  const task = studio.selectedTask;
  if (task?.state !== 'chat_waiting') return null;
  const answered = new Set(studio.events.flatMap((e) => (e.data.kind === 'edit_answer' ? [e.data.id] : [])));
  for (const { data } of studio.events) {
    if (data.kind !== 'edit' || data.auto || answered.has(data.id)) continue;
    const file = locate(data.path, studio.repos);
    if (file) return { taskId: task.id, id: data.id, repoId: file.repoId, path: file.path, added: data.preview.added, removed: data.preview.removed };
  }
  return null;
}
