import type { Locale } from '@shared/types';
import { useI18n } from '../i18n';
import { LanguageSwitch } from './LanguageSwitch';
import { Icon, Logo } from './Icon';

interface Props {
  onLocaleChange: (locale: Locale) => void;
  onOpenPalette: () => void;
  navigatorOpen: boolean;
  inspectorOpen: boolean;
  onToggleNavigator: () => void;
  onToggleInspector: () => void;
}

export function TopBar({ onLocaleChange, onOpenPalette, navigatorOpen, inspectorOpen, onToggleNavigator, onToggleInspector }: Props) {
  const { t } = useI18n();
  return (
    <header className="topbar">
      <span className="topbar__brand">
        <Logo size={16} />
        <span className="topbar__title">{t('app.name')}</span>
      </span>
      <button type="button" className="topbar__search" onClick={onOpenPalette} aria-keyshortcuts="Meta+Shift+P">
        <Icon name="search" size={13} />
        <span>{t('topbar.commandPalette')}</span>
        <kbd>⇧⌘P</kbd>
      </button>
      <div className="topbar__actions">
        <LanguageSwitch onChange={onLocaleChange} compact />
        <button type="button" className="icon-button icon-button--small" onClick={onToggleNavigator} aria-label={t('palette.cmd.toggleNavigator')} title={t('palette.cmd.toggleNavigator')} aria-pressed={navigatorOpen}>
          <Icon name="panelLeft" size={15} />
        </button>
        <button type="button" className="icon-button icon-button--small" onClick={onToggleInspector} aria-label={t('palette.cmd.toggleInspector')} title={t('palette.cmd.toggleInspector')} aria-pressed={inspectorOpen}>
          <Icon name="panelRight" size={15} />
        </button>
      </div>
    </header>
  );
}
