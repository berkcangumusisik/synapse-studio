import type { DarkTheme, Locale, MotionPreference, Preferences, ResponseLanguage, ThemePreference } from '@shared/types';
import { DARK_THEMES } from '@shared/types';
import { LOCALE_NAMES, type MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import { Dialog } from './Dialog';
import { LanguageSwitch } from './LanguageSwitch';
import { StorageSettings } from './StorageSettings';

interface Props {
  open: boolean;
  onClose: () => void;
  prefs: Preferences;
  onLocaleChange: (locale: Locale) => Promise<void>;
  onPrefsChange: (patch: Partial<Preferences>) => Promise<Preferences>;
}

export function SettingsDialog({ open, onClose, prefs, onLocaleChange, onPrefsChange }: Props) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onClose={onClose} labelledBy="settings-title" className="settings">
      <header className="dialog__header">
        <h2 id="settings-title">{t('settings.title')}</h2>
        <button type="button" className="button button--ghost" onClick={onClose}>
          {t('settings.close')}
        </button>
      </header>

      <section className="settings__group" aria-labelledby="settings-language">
        <h3 id="settings-language">{t('settings.language')}</h3>
        <div className="settings__row">
          <span id="settings-ui-language">{t('language.label')}</span>
          <LanguageSwitch onChange={(locale) => void onLocaleChange(locale)} />
        </div>
        <label className="settings__row">
          <span>{t('response.label')}</span>
          <select value={prefs.responseLanguage} onChange={(e) => void onPrefsChange({ responseLanguage: e.target.value as ResponseLanguage })}>
            <option value="follow">{t('response.follow')}</option>
            <option value="tr" lang="tr">
              {LOCALE_NAMES.tr}
            </option>
            <option value="en" lang="en">
              {LOCALE_NAMES.en}
            </option>
          </select>
        </label>
        <p className="hint">{t('response.hint')}</p>
      </section>

      <section className="settings__group" aria-labelledby="settings-appearance">
        <h3 id="settings-appearance">{t('settings.appearance')}</h3>
        <label className="settings__row">
          <span>{t('topbar.theme')}</span>
          <select value={prefs.theme} onChange={(e) => void onPrefsChange({ theme: e.target.value as ThemePreference })}>
            <option value="system">{t('settings.theme.system')}</option>
            <option value="light">{t('settings.theme.light')}</option>
            <option value="dark">{t('settings.theme.dark')}</option>
          </select>
        </label>
        <label className="settings__row">
          <span>{t('settings.darkTheme')}</span>
          <select value={prefs.darkTheme} onChange={(e) => void onPrefsChange({ darkTheme: e.target.value as DarkTheme })}>
            {DARK_THEMES.map((d) => (
              <option key={d} value={d}>
                {t(`settings.darkTheme.${d}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        <label className="settings__row">
          <span>{t('settings.motion')}</span>
          <select value={prefs.motion} onChange={(e) => void onPrefsChange({ motion: e.target.value as MotionPreference })}>
            <option value="system">{t('settings.motion.system')}</option>
            <option value="reduce">{t('settings.motion.reduce')}</option>
          </select>
        </label>
      </section>

      <StorageSettings />

      <section className="settings__group" aria-labelledby="settings-privacy">
        <h3 id="settings-privacy">{t('settings.privacy')}</h3>
        <p className="hint">{t('settings.privacy.body')}</p>
      </section>
    </Dialog>
  );
}
