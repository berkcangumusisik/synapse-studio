import { afterEach, describe, expect, it, vi } from 'vitest';
import { IntlMessageFormat } from 'intl-messageformat';
import { CATALOGS, createTranslator, foldForSearch, formatDateTime, formatNumber, lower, upper, type MessageKey } from '@shared/i18n';
import { LOCALES } from '@shared/types';

const argumentNames = (message: string): string[] =>
  [...message.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).sort();

describe('locale catalogs', () => {
  const enKeys = Object.keys(CATALOGS.en).sort();

  it.each(LOCALES)('%s has exactly the English key set', (locale) => {
    expect(Object.keys(CATALOGS[locale]).sort()).toEqual(enKeys);
  });

  it.each(LOCALES)('%s uses the same placeholders as English', (locale) => {
    for (const key of enKeys as MessageKey[]) {
      expect(argumentNames(CATALOGS[locale][key]!), `${locale}:${key}`).toEqual(argumentNames(CATALOGS.en[key]!));
    }
  });

  it.each(LOCALES)('every %s message is valid ICU and formats', (locale) => {
    for (const key of enKeys as MessageKey[]) {
      const message = CATALOGS[locale][key]!;
      const format = new IntlMessageFormat(message, locale);
      const values = Object.fromEntries(argumentNames(message).map((name) => [name, name === 'count' ? 2 : 'X']));
      expect(() => format.format(values), `${locale}:${key}`).not.toThrow();
    }
  });

  it.each(LOCALES)('%s has no empty messages', (locale) => {
    for (const [key, value] of Object.entries(CATALOGS[locale])) expect(value?.trim(), `${locale}:${key}`).toBeTruthy();
  });
});

describe('translator', () => {
  const original = CATALOGS.tr['nav.tasks'];
  afterEach(() => {
    CATALOGS.tr['nav.tasks'] = original;
  });

  it('formats plurals per locale', () => {
    expect(createTranslator('tr')('nav.tasks.count', { count: 1 })).toBe('1 görev');
    expect(createTranslator('tr')('nav.tasks.count', { count: 0 })).toBe('Görev yok');
    expect(createTranslator('en')('nav.tasks.count', { count: 1 })).toBe('1 task');
    expect(createTranslator('en')('nav.tasks.count', { count: 3 })).toBe('3 tasks');
  });

  it('falls back to English and reports a missing key', () => {
    delete CATALOGS.tr['nav.tasks'];
    const onMissing = vi.fn();
    expect(createTranslator('tr', onMissing)('nav.tasks')).toBe('Tasks');
    expect(onMissing).toHaveBeenCalledWith('nav.tasks', 'tr');
  });
});

describe('Turkish text handling', () => {
  it('uses Turkish casing rules', () => {
    expect(upper('istanbul ılık', 'tr')).toBe('İSTANBUL ILIK');
    expect(lower('IŞIK İZMİR', 'tr')).toBe('ışık izmir');
    expect(upper('istanbul', 'en')).toBe('ISTANBUL');
  });

  it('folds search text so either spelling matches', () => {
    expect(foldForSearch('İngilizce')).toBe('ingilizce');
    expect(foldForSearch('TÜRKÇE')).toBe('turkce');
    expect(foldForSearch('Işık')).toBe('isik');
  });

  it('formats dates and numbers with the locale', () => {
    const date = new Date(Date.UTC(2026, 11, 20, 12, 0));
    expect(formatDateTime(date, 'tr')).toMatch(/Ara/);
    expect(formatDateTime(date, 'en')).toMatch(/Dec/);
    expect(formatNumber(1234.5, 'tr')).toBe('1.234,5');
    expect(formatNumber(1234.5, 'en')).toBe('1,234.5');
  });
});
