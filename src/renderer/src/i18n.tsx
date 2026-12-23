import { createContext, useContext, useEffect, useMemo, type Context, type ReactNode } from 'react';
import type { Locale } from '@shared/types';
import { createTranslator, formatDateTime, LOCALE_NAMES, type Translator } from '@shared/i18n';

interface I18nValue {
  locale: Locale;
  t: Translator;
  formatDate: (value: Date | string) => string;
}

// Kept across live updates in development; a new context would break the open window.
const I18nContext: Context<I18nValue | null> = (import.meta.hot?.data.context as Context<I18nValue | null> | undefined) ?? createContext<I18nValue | null>(null);
if (import.meta.hot) import.meta.hot.data.context = I18nContext;

const reportMissing = (key: string, locale: Locale) => {
  if (import.meta.env.DEV) console.warn(`[i18n] Missing "${key}" in ${LOCALE_NAMES[locale]}; using English.`);
};

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const value = useMemo<I18nValue>(
    () => ({ locale, t: createTranslator(locale, reportMissing), formatDate: (v) => formatDateTime(v, locale) }),
    [locale],
  );
  useEffect(() => {
    // Drives CSS text-transform casing (i → İ in Turkish), hyphenation and screen-reader pronunciation.
    document.documentElement.lang = locale;
    document.title = value.t('app.name');
  }, [locale, value]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside I18nProvider');
  return value;
}
