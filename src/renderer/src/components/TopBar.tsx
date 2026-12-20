import type { Locale } from '@shared/types';
import type { Task } from '@shared/tasks';
import { useI18n } from '../i18n';
import { LanguageSwitch } from './LanguageSwitch';
import { Icon, Logo } from './Icon';
import { StateBadge } from './StateBadge';

interface Props {
  task: Task | null;
  onLocaleChange: (locale: Locale) => void;
  onOpenPalette: () => void;
  onOpenSettings: () => void;
}

export function TopBar({ task, onLocaleChange, onOpenPalette, onOpenSettings }: Props) {
  const { t } = useI18n();
  return (
    <header className="topbar">
      <span className="topbar__brand">
        <Logo size={22} />
        <span className="topbar__title">{t('app.name')}</span>
      </span>
      {task && (
        <span className="topbar__crumb" title={task.title}>
          <Icon name="chevron" size={14} />
          <span className="topbar__task">{task.title}</span>
          <StateBadge state={task.state} />
        </span>
      )}
      <div className="topbar__actions">
        <button type="button" className="topbar__search" onClick={onOpenPalette} aria-keyshortcuts="Meta+K">
          <Icon name="search" size={14} />
          <span>{t('topbar.commandPalette')}</span>
          <kbd>⌘K</kbd>
        </button>
        <LanguageSwitch onChange={onLocaleChange} />
        <button type="button" className="icon-button" onClick={onOpenSettings} aria-keyshortcuts="Meta+Comma" aria-label={t('topbar.settings')} title={t('topbar.settings')}>
          <Icon name="settings" size={17} />
        </button>
      </div>
    </header>
  );
}
