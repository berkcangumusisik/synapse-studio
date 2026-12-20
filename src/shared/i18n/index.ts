// Interface translations. Local catalogs only: switching language never calls a model.
// Messages use ICU MessageFormat (plurals, select). Missing keys fall back to English and are reported.
import { IntlMessageFormat } from 'intl-messageformat';
import type { Locale } from '../types';
import en from './locales/en.json';
import tr from './locales/tr.json';

export type MessageKey = keyof typeof en;
export type MessageValues = Record<string, string | number>;
export type Translator = (key: MessageKey, values?: MessageValues) => string;

export const FALLBACK_LOCALE: Locale = 'en';

/** Language names are always shown in their own language, so a user can find theirs in any interface. */
export const LOCALE_NAMES: Record<Locale, string> = { tr: 'Türkçe', en: 'English' };

export const CATALOGS: Record<Locale, Partial<Record<MessageKey, string>>> = { en, tr };

const cache = new Map<string, IntlMessageFormat>();

export function createTranslator(
  locale: Locale,
  onMissing: (key: string, locale: Locale) => void = () => {},
): Translator {
  return (key, values) => {
    let source = CATALOGS[locale][key];
    let sourceLocale = locale;
    if (source === undefined) {
      onMissing(key, locale);
      source = CATALOGS[FALLBACK_LOCALE][key];
      sourceLocale = FALLBACK_LOCALE;
    }
    if (source === undefined) return key;
    const cacheKey = `${sourceLocale}\u0000${key}`;
    let format = cache.get(cacheKey);
    if (!format) {
      format = new IntlMessageFormat(source, sourceLocale);
      cache.set(cacheKey, format);
    }
    return String(format.format(values));
  };
}

/** Locale-aware case helpers. Never use toUpperCase/toLowerCase on user-facing text: "i" must become "İ" in Turkish. */
export const upper = (text: string, locale: Locale): string => text.toLocaleUpperCase(locale);
export const lower = (text: string, locale: Locale): string => text.toLocaleLowerCase(locale);

/** Case- and accent-tolerant matching for search fields, using both Turkish and English folding. */
export function foldForSearch(text: string): string {
  return text
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i');
}

export function formatDateTime(date: Date | string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date));
}

export function formatNumber(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale).format(value);
}
