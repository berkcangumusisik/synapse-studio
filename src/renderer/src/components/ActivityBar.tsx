import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { Icon, type IconName } from './Icon';
import type { CenterTab } from './CenterArea';
import type { SideTab } from './ChatPanel';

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

/** VS Code-style activity bar: one icon per area, a stripe on the active one. */
export function ActivityBar({ studio, tab, side, navigatorOpen, onToggleNavigator, onSide, onTab, onOpenSettings }: Props) {
  const { t } = useI18n();
  const pending = studio.tasks.filter((task) => task.state === 'awaiting_approval' || task.state === 'needs_decision').length;
  const item = (icon: IconName, label: string, active: boolean, onClick: () => void, badge?: number) => (
    <button type="button" className={`activity__item ${active ? 'activity__item--active' : ''}`} aria-label={label} title={label} aria-pressed={active} onClick={onClick}>
      <Icon name={icon} size={20} />
      {badge ? <span className="activity__badge">{badge > 99 ? '99+' : badge}</span> : null}
    </button>
  );
  return (
    <nav className="activity" aria-label={t('activity.label')}>
      {item('explorer', t('activity.explorer'), navigatorOpen, onToggleNavigator)}
      {item('search', t('center.tab.project'), tab === 'project', () => onTab('project'))}
      {item('diff', t('center.tab.diff'), tab === 'diff', () => onTab('diff'))}
      {item('preview', t('center.tab.preview'), tab === 'preview', () => onTab('preview'))}
      <span className="activity__sep" />
      {item('chat', t('center.tab.conversation'), side === 'chat', () => onSide('chat'))}
      {item('agents', t('activity.agents'), side === 'agents', () => onSide('agents'), pending)}
      <span className="activity__spacer" />
      <button type="button" className="activity__item" onClick={onOpenSettings} aria-keyshortcuts="Meta+Comma" aria-label={t('topbar.settings')} title={t('topbar.settings')}>
        <Icon name="settings" size={20} />
      </button>
    </nav>
  );
}
