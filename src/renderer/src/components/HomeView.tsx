import type { MessageKey } from '@shared/i18n';
import type { MenuCommand } from '@shared/types';
import { useI18n } from '../i18n';
import type { EditorStore } from '../editor';
import type { Studio } from '../studio';
import { FileIcon } from './FileIcon';
import { Icon, Logo, type IconName } from './Icon';

const ACTIONS: { command: MenuCommand; icon: IconName; label: MessageKey; hint: MessageKey; keys: string }[] = [
  { command: 'focus-composer', icon: 'chat', label: 'home.chat', hint: 'home.chatHint', keys: '⌘L' },
  { command: 'quick-open', icon: 'search', label: 'home.file', hint: 'home.fileHint', keys: '⌘P' },
  { command: 'toggle-terminal', icon: 'terminal', label: 'home.terminal', hint: 'home.terminalHint', keys: '⌘J' },
  { command: 'open-command-palette', icon: 'sparkle', label: 'home.commands', hint: 'home.commandsHint', keys: '⇧⌘P' },
];

/** The first screen: start something, or go on with what was open. */
export function HomeView({ studio, store, run, onOpenFile }: { studio: Studio; store: EditorStore; run: (command: MenuCommand) => void; onOpenFile: (key: string) => void }) {
  const { t, formatDate } = useI18n();
  const recent = [...studio.tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  return (
    <div className="home">
      <div className="home__brand">
        <Logo size={34} />
        <h2>{t('app.name')}</h2>
      </div>
      <div className="home__actions">
        {ACTIONS.map((a) => (
          <button key={a.command} type="button" className="home__action" onClick={() => run(a.command)}>
            <Icon name={a.icon} size={18} />
            <span className="home__label">{t(a.label)}</span>
            <span className="home__hint">{t(a.hint)}</span>
            <kbd>{a.keys}</kbd>
          </button>
        ))}
      </div>
      {(recent.length > 0 || store.tabs.length > 0) && (
        <div className="home__columns">
          {recent.length > 0 && (
            <section aria-labelledby="home-recent">
              <h3 id="home-recent">{t('home.recent')}</h3>
              <ul>
                {recent.map((task) => (
                  <li key={task.id}>
                    <button type="button" className="home__row" onClick={() => studio.selectTask(task.id)}>
                      <span className={`task-dot task-dot--${task.state}`} aria-hidden="true" />
                      <span className="home__name">{task.title}</span>
                      <time dateTime={task.updatedAt}>{formatDate(task.updatedAt)}</time>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {store.tabs.length > 0 && (
            <section aria-labelledby="home-files">
              <h3 id="home-files">{t('editor.tabs')}</h3>
              <ul>
                {store.tabs.slice(0, 6).map((tab) => (
                  <li key={tab.key}>
                    <button type="button" className="home__row" onClick={() => onOpenFile(tab.key)}>
                      <FileIcon name={tab.path.split('/').pop()!} />
                      <span className="home__name">{tab.path.split('/').pop()}</span>
                      <span className="home__path">{tab.path.split('/').slice(0, -1).join('/')}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
