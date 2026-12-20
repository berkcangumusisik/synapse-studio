import { useRef, type KeyboardEvent } from 'react';
import type { Locale } from '@shared/types';
import { LOCALES } from '@shared/types';
import { LOCALE_NAMES } from '@shared/i18n';
import { useI18n } from '../i18n';

/** Segmented radio group for the interface language. Arrow keys move and select, as in a native radio group. */
export function LanguageSwitch({ onChange, id, compact }: { onChange: (locale: Locale) => void; id?: string; compact?: boolean }) {
  const { locale, t } = useI18n();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    const index = (LOCALES.indexOf(locale) + delta + LOCALES.length) % LOCALES.length;
    const next = LOCALES[index]!;
    onChange(next);
    refs.current[index]?.focus();
  };

  return (
    <div role="radiogroup" aria-label={t('language.label')} className="segmented" id={id} onKeyDown={onKeyDown}>
      {LOCALES.map((option, index) => (
        <button
          key={option}
          ref={(el) => {
            refs.current[index] = el;
          }}
          type="button"
          role="radio"
          lang={option}
          aria-checked={option === locale}
          tabIndex={option === locale ? 0 : -1}
          className="segmented__option"
          onClick={() => onChange(option)}
          aria-label={compact ? LOCALE_NAMES[option] : undefined}
          title={compact ? LOCALE_NAMES[option] : undefined}
        >
          {compact ? option.toUpperCase() : LOCALE_NAMES[option]}
        </button>
      ))}
    </div>
  );
}
