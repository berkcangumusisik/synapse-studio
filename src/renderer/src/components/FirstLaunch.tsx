import { useEffect, useRef } from 'react';
import type { Locale } from '@shared/types';
import { LOCALES } from '@shared/types';
import { createTranslator, LOCALE_NAMES } from '@shared/i18n';

/** Shown once, before any setup, while no interface language has been chosen. Fully bilingual. */
export function FirstLaunch({ onChoose }: { onChoose: (locale: Locale) => void }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);
  const tr = createTranslator('tr');
  const en = createTranslator('en');

  return (
    <main className="first-launch" aria-labelledby="first-launch-title">
      <div className="first-launch__card">
        <p className="first-launch__app">Synapse Studio</p>
        <h1 id="first-launch-title">
          <span lang="tr">{tr('firstLaunch.title')}</span>
          <span className="first-launch__divider" aria-hidden="true">
            /
          </span>
          <span lang="en">{en('firstLaunch.title')}</span>
        </h1>
        <div className="first-launch__choices">
          {LOCALES.map((locale, index) => (
            <button
              key={locale}
              ref={index === 0 ? first : undefined}
              type="button"
              lang={locale}
              className="first-launch__choice"
              onClick={() => onChoose(locale)}
            >
              <span className="first-launch__choice-name">{LOCALE_NAMES[locale]}</span>
              <span className="first-launch__choice-hint">{createTranslator(locale)('firstLaunch.body')}</span>
            </button>
          ))}
        </div>
      </div>
    </main>
  );
}
