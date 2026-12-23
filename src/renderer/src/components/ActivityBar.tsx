import type { KeyboardEvent } from 'react';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { Icon } from './Icon';
import { VIEWS, type CenterTab } from './CenterArea';
import type { SideTab } from './ChatPanel';
import { PENDING_STATES } from '@shared/tasks';

interface Props {
  studio: Studio;
  tab: CenterTab;
  side: SideTab | null;
  navigatorOpen: boolean;
  onToggleNavigator: () => void;
  onSide: (side: SideTab) => void;
  onTab: (tab: CenterTab) => void;
  onOpenSettings: () => void;
}

/** VS Code-style activity bar: the explorer toggle, one tab per editor view, then chat and agents. */
export function ActivityBar({ studio, tab, side, navigatorOpen, onToggleNavigator, onSide, onTab, onOpenSettings }: Props) {
  const { t } = useI18n();
  const shown = VIEWS;
  const pending = studio.tasks.filter((task) => PENDING_STATES.includes(task.state)).length;
  const appErrors = Object.values(studio.appErrors).reduce((n, w) => n + w.errors.length, 0);
  const onKeyDown = (event: KeyboardEvent) => {
    const index = shown.findIndex((v) => v.id === tab);
    const delta = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    const next = shown[(index + delta + shown.length) % shown.length]!;
    onTab(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  };
  return (
    <nav className="activity" aria-label={t('activity.label')}>
      <button type="button" className={`activity__item ${navigatorOpen ? 'activity__item--active' : ''}`} aria-label={t('activity.explorer')} title={t('activity.explorer')} aria-pressed={navigatorOpen} onClick={onToggleNavigator}>
        <Icon name="explorer" size={22} />
      </button>
      <div role="tablist" aria-orientation="vertical" aria-label={t('center.tabs')} className="activity__tabs" onKeyDown={onKeyDown}>
        {shown.map((view) => {
          const label = view.id === 'preview' && appErrors > 0 ? `${t(view.label)} · ${t('errors.badge', { count: appErrors })}` : t(view.label);
          const selected = tab === view.id;
          return (
            <button
              key={view.id}
              id={`tab-${view.id}`}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls="editor-panel"
              tabIndex={selected ? 0 : -1}
              aria-label={label}
              title={label}
              className={`activity__item ${selected ? 'activity__item--active' : ''}`}
              onClick={() => onTab(view.id)}
            >
              <Icon name={view.icon} size={22} />
              {view.id === 'preview' && appErrors > 0 && <span className="activity__badge activity__badge--error">{appErrors > 99 ? '99+' : appErrors}</span>}
            </button>
          );
        })}
      </div>
      <span className="activity__spacer" />
      <button type="button" className={`activity__item ${side === 'chat' ? 'activity__item--on' : ''}`} aria-label={t('center.tab.conversation')} title={`${t('center.tab.conversation')} (⌘L)`} aria-pressed={side === 'chat'} onClick={() => onSide('chat')}>
        <Icon name="chat" size={22} />
      </button>
      <button type="button" className={`activity__item ${side === 'agents' ? 'activity__item--on' : ''}`} aria-label={t('activity.agents')} title={t('activity.agents')} aria-pressed={side === 'agents'} onClick={() => onSide('agents')}>
        <Icon name="robot" size={22} />
        {pending ? <span className="activity__badge">{pending > 99 ? '99+' : pending}</span> : null}
      </button>
      <button type="button" className="activity__item" onClick={onOpenSettings} aria-keyshortcuts="Meta+Comma" aria-label={t('topbar.settings')} title={t('topbar.settings')}>
        <Icon name="settings" size={22} />
      </button>
    </nav>
  );
}
