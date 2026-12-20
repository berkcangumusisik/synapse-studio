import type { Ref } from 'react';
import type { Preferences, ResponseLanguage } from '@shared/types';
import { LOCALE_NAMES } from '@shared/i18n';
import { useI18n } from '../i18n';

interface Props {
  ref?: Ref<HTMLTextAreaElement>;
  draft: string;
  onDraftChange: (draft: string) => void;
  prefs: Preferences;
  onPrefsChange: (patch: Partial<Preferences>) => Promise<Preferences>;
}

export function Composer({ ref, draft, onDraftChange, prefs, onPrefsChange }: Props) {
  const { t } = useI18n();
  return (
    <form className="composer" onSubmit={(event) => event.preventDefault()} aria-label={t('composer.label')}>
      <label htmlFor="composer-input" className="sr-only">
        {t('composer.label')}
      </label>
      <textarea
        id="composer-input"
        ref={ref}
        className="composer__input"
        rows={3}
        value={draft}
        placeholder={t('composer.placeholder')}
        onChange={(event) => onDraftChange(event.target.value)}
      />
      <div className="composer__bar">
        <label className="composer__field">
          <span>{t('response.label')}</span>
          <select
            value={prefs.responseLanguage}
            aria-describedby="response-hint"
            onChange={(event) => void onPrefsChange({ responseLanguage: event.target.value as ResponseLanguage })}
          >
            <option value="follow">{t('response.follow')}</option>
            <option value="tr" lang="tr">
              {LOCALE_NAMES.tr}
            </option>
            <option value="en" lang="en">
              {LOCALE_NAMES.en}
            </option>
          </select>
        </label>
        <span id="response-hint" className="hint composer__hint">
          {t('response.hint')}
        </span>
        <button type="submit" className="button button--primary" disabled aria-describedby="send-disabled">
          {t('composer.send')}
        </button>
        <span id="send-disabled" className="sr-only">
          {t('composer.sendDisabled')}
        </span>
      </div>
    </form>
  );
}
