import { useRef } from 'react';
import type { Locale, MotionPreference, Preferences, ResponseLanguage, ThemePreference } from '@shared/types';
import { DARK_THEMES } from '@shared/types';
import { LOCALE_NAMES, type MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import { Dialog } from './Dialog';
import { Icon, type IconName } from './Icon';
import { LanguageSwitch } from './LanguageSwitch';
import { StorageSettings } from './StorageSettings';

interface Props {
  open: boolean;
  onClose: () => void;
  prefs: Preferences;
  onLocaleChange: (locale: Locale) => Promise<void>;
  onPrefsChange: (patch: Partial<Preferences>) => Promise<Preferences>;
}

const SECTIONS: { id: string; icon: IconName; label: MessageKey }[] = [
  { id: 'settings-language', icon: 'globe', label: 'settings.language' },
  { id: 'settings-appearance', icon: 'colorMode', label: 'settings.appearance' },
  { id: 'settings-shortcuts', icon: 'terminal', label: 'settings.shortcuts' },
  { id: 'settings-storage', icon: 'server', label: 'storage.title' },
  { id: 'settings-privacy', icon: 'lock', label: 'settings.privacy' },
];

const SHORTCUTS: [MessageKey, string][] = [
  ['palette.files', '⌘P'],
  ['palette.title', '⇧⌘P'],
  ['ask.label', '⌘K'],
  ['shortcut.mention', '⌘L'],
  ['editor.save', '⌘S'],
  ['menu.closeTab', '⌘W'],
  ['menu.toggleTerminal', '⌘J'],
  ['menu.toggleNavigator', '⌘B'],
  ['menu.toggleInspector', '⌥⌘B'],
  ['shortcut.permission', '⇧Tab'],
  ['shortcut.answer', '1 · 2 · 3'],
  ['chat.stop', 'Esc'],
];

export function SettingsDialog({ open, onClose, prefs, onLocaleChange, onPrefsChange }: Props) {
  const { t } = useI18n();
  const page = useRef<HTMLDivElement>(null);
  const mac = window.synapse.platform === 'darwin';
  return (
    <Dialog open={open} onClose={onClose} labelledBy="settings-title" className="settings">
      <nav className="settings__nav" aria-label={t('settings.title')}>
        <h2 id="settings-title">{t('settings.title')}</h2>
        {SECTIONS.map((s) => (
          <button key={s.id} type="button" onClick={() => page.current?.querySelector(`#${s.id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })}>
            <Icon name={s.icon} size={15} />
            {t(s.label)}
          </button>
        ))}
      </nav>
      <button type="button" className="icon-button settings__close" onClick={onClose} aria-label={t('settings.close')} title={t('settings.close')}>
        <Icon name="close" size={16} />
      </button>
      <div className="settings__page" ref={page}>
        <section className="settings__group" aria-labelledby="settings-language">
          <h3 id="settings-language">{t('settings.language')}</h3>
          <div className="settings__row">
            <span id="settings-ui-language">{t('language.label')}</span>
            <LanguageSwitch onChange={(locale) => void onLocaleChange(locale)} />
          </div>
          <label className="settings__row">
            <span>
              {t('response.label')}
              <small>{t('response.hint')}</small>
            </span>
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
          <div className="settings__themes" role="radiogroup" aria-label={t('settings.darkTheme')}>
            {DARK_THEMES.map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={prefs.theme !== 'light' && prefs.darkTheme === d}
                className={`theme-card theme-card--${d}`}
                onClick={() => void onPrefsChange({ darkTheme: d, ...(prefs.theme === 'light' ? { theme: 'dark' as const } : {}) })}
              >
                <span className="theme-card__window" aria-hidden="true">
                  <span className="theme-card__side" />
                  <span className="theme-card__code">
                    <i style={{ width: '62%' }} />
                    <i style={{ width: '40%' }} />
                    <i style={{ width: '74%' }} />
                    <i style={{ width: '30%' }} />
                  </span>
                </span>
                {t(`settings.darkTheme.${d}` as MessageKey)}
              </button>
            ))}
          </div>
          <label className="settings__row">
            <span>{t('settings.motion')}</span>
            <select value={prefs.motion} onChange={(e) => void onPrefsChange({ motion: e.target.value as MotionPreference })}>
              <option value="system">{t('settings.motion.system')}</option>
              <option value="reduce">{t('settings.motion.reduce')}</option>
            </select>
          </label>
        </section>

        <section className="settings__group" aria-labelledby="settings-shortcuts">
          <h3 id="settings-shortcuts">{t('settings.shortcuts')}</h3>
          <dl className="settings__keys">
            {SHORTCUTS.map(([label, keys]) => (
              <div key={label}>
                <dt>{t(label)}</dt>
                <dd>
                  <kbd>{mac ? keys : keys.replace('⇧⌘', 'Ctrl+Shift+').replace('⌥⌘', 'Ctrl+Alt+').replace('⌘', 'Ctrl+').replace('⇧', 'Shift+')}</kbd>
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <StorageSettings />

        <section className="settings__group" aria-labelledby="settings-privacy">
          <h3 id="settings-privacy">{t('settings.privacy')}</h3>
          <p className="hint">{t('settings.privacy.body')}</p>
        </section>
      </div>
    </Dialog>
  );
}
