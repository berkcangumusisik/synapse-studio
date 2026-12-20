import type { Locale } from '@shared/types';
import { useI18n } from '../i18n';
import { LanguageSwitch } from './LanguageSwitch';

interface Props {
  onLocaleChange: (locale: Locale) => void;
  onOpenPalette: () => void;
  onOpenSettings: () => void;
}

export function TopBar({ onLocaleChange, onOpenPalette, onOpenSettings }: Props) {
  const { t } = useI18n();
  return (
    <header className="topbar">
      <span className="topbar__title">{t('app.name')}</span>
      <div className="topbar__actions">
        <button type="button" className="button button--ghost topbar__palette" onClick={onOpenPalette} aria-keyshortcuts="Meta+K">
          <span>{t('topbar.commandPalette')}</span>
          <kbd>⌘K</kbd>
        </button>
        <LanguageSwitch onChange={onLocaleChange} />
        <button type="button" className="button button--ghost" onClick={onOpenSettings} aria-keyshortcuts="Meta+Comma">
          {t('topbar.settings')}
        </button>
      </div>
    </header>
  );
}
