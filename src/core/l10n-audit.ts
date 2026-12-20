// Deterministic localization audit of a target project: no model calls. Reads the project's own locale
// files (JSON, YAML, ARB, Android XML, iOS .strings, RESX) and source code, and reports problems.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { L10nIssue, L10nReport } from '@shared/project';

type Entries = Map<string, string>;

const LOCALE_IN_PATH: RegExp[] = [
  /(?:^|\/)(?:locales?|i18n|lang|langs|translations|messages|l10n)\/([a-z]{2,3}(?:[-_][A-Za-z]{2,4})?)(\.(?:json|ya?ml)$|\/)/i,
  /(?:^|\/)(?:app|intl|messages)_([a-z]{2,3}(?:_[A-Z]{2})?)\.arb$/i,
  /(?:^|\/)values(?:-([a-z]{2,3}(?:-r[A-Z]{2})?))?\/strings\.xml$/,
  /(?:^|\/)([a-z]{2,3}(?:-[A-Z]{2})?|Base)\.lproj\/[^/]+\.strings$/,
  /\.([a-z]{2}(?:-[A-Z]{2})?)\.resx$/,
];

function normaliseLocale(raw: string | undefined, path: string): string {
  if (!raw) return /values\/strings\.xml$/.test(path) ? 'default' : 'default';
  if (raw === 'Base') return 'base';
  const [lang, region] = raw.replace('_', '-').replace('-r', '-').split('-');
  return region ? `${lang!.toLowerCase()}-${region.toUpperCase()}` : lang!.toLowerCase();
}

/** The file's bundle (same layout, locale removed) and locale. */
export function classify(path: string): { bundle: string; locale: string } | null {
  for (const re of LOCALE_IN_PATH) {
    const m = re.exec(path);
    if (!m) continue;
    const locale = normaliseLocale(m[1], path);
    if (/strings\.xml$/.test(path)) return { bundle: path.replace(/values(-[^/]+)?\//, 'values{locale}/'), locale };
    if (!m[1]) return { bundle: path, locale };
    // Replace the locale exactly where the pattern found it, not an earlier look-alike in the path.
    const at = m.index + m[0].indexOf(m[1]);
    return { bundle: `${path.slice(0, at)}{locale}${path.slice(at + m[1].length)}`, locale };
  }
  if (/(?:^|\/)values\/strings\.xml$/.test(path)) return { bundle: path.replace('/values/', '/values{locale}/'), locale: 'default' };
  if (/\.resx$/.test(path) && !/\.[a-z]{2}(-[A-Z]{2})?\.resx$/.test(path)) return { bundle: path.replace(/\.resx$/, '.{locale}.resx'), locale: 'default' };
  return null;
}

function flatten(value: unknown, prefix = '', out: Entries = new Map()): Entries {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k.startsWith('@')) continue; // ARB metadata
      flatten(v, prefix ? `${prefix}.${k}` : k, out);
    }
  } else if (typeof value === 'string') out.set(prefix, value);
  return out;
}

/** Minimal YAML subset used by locale files: nested maps of strings. */
export function parseYaml(text: string): Entries {
  const out: Entries = new Map();
  const stack: { indent: number; key: string }[] = [];
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    const m = /^\s*("?)([^":]+)\1\s*:\s*(.*)$/.exec(raw);
    if (!m) continue;
    while (stack.length && stack[stack.length - 1]!.indent >= indent) stack.pop();
    const key = m[2]!.trim();
    const value = m[3]!.trim();
    if (!value) stack.push({ indent, key });
    else out.set([...stack.map((s) => s.key), key].join('.'), value.replace(/^(['"])(.*)\1$/, '$2'));
  }
  // Rails style files start with the locale as the root key: drop it so locales compare.
  const roots = new Set([...out.keys()].map((k) => k.split('.')[0]));
  if (roots.size === 1 && /^[a-z]{2}(-[A-Z]{2})?$/.test([...roots][0]!)) return new Map([...out].map(([k, v]) => [k.split('.').slice(1).join('.'), v]));
  return out;
}

const xmlText = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\\'/g, "'");

export function parseFile(path: string, text: string): Entries {
  if (/\.(json|arb)$/.test(path)) return flatten(JSON.parse(text));
  if (/\.ya?ml$/.test(path)) return parseYaml(text);
  const out: Entries = new Map();
  if (/strings\.xml$/.test(path)) {
    for (const m of text.matchAll(/<string\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/string>/g)) out.set(m[1]!, xmlText(m[2]!));
    for (const m of text.matchAll(/<plurals\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/plurals>/g))
      for (const q of m[2]!.matchAll(/<item\s+quantity="([^"]+)"[^>]*>([\s\S]*?)<\/item>/g)) out.set(`${m[1]}#${q[1]}`, xmlText(q[2]!));
    return out;
  }
  if (/\.strings$/.test(path)) {
    for (const m of text.matchAll(/^\s*"((?:[^"\\]|\\.)+)"\s*=\s*"((?:[^"\\]|\\.)*)"\s*;/gm)) out.set(m[1]!, m[2]!);
    return out;
  }
  if (/\.resx$/.test(path)) {
    for (const m of text.matchAll(/<data\s+name="([^"]+)"[^>]*>\s*<value>([\s\S]*?)<\/value>/g)) out.set(m[1]!, xmlText(m[2]!));
    return out;
  }
  return out;
}

/** Placeholders in any common syntax: {name}, {{name}}, %s, %1$d, %@, ICU arguments. */
export function placeholders(value: string): string[] {
  const found = new Set<string>();
  for (const m of value.matchAll(/\{\{\s*(\w+)\s*\}\}|\{\s*(\w+)\s*[,}]|%(\d+\$)?[@sdif]|%\{(\w+)\}|:\b(\w+)\b(?=\s|$)/g)) {
    const name = m[1] ?? m[2] ?? m[4] ?? (m[0].startsWith('%') ? m[0].replace(/^%\d+\$/, '%') : null);
    if (name) found.add(name);
  }
  return [...found].sort();
}

const SOURCE = /\.(tsx|jsx|vue|svelte|swift|kt|dart)$/;

/** Visible text written directly in UI code instead of a translation key (heuristic). */
export function hardcodedStrings(path: string, text: string): { line: number; text: string }[] {
  const hits: { line: number; text: string }[] = [];
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (/^\s*(\/\/|\*|import |export \{)/.test(line)) return;
    const candidates: string[] = [];
    if (/\.(tsx|jsx|vue|svelte)$/.test(path)) {
      for (const m of line.matchAll(/>\s*([\p{L}][^<>{}=]*\p{L}[^<>{}]*?)\s*</gu)) candidates.push(m[1]!);
      for (const m of line.matchAll(/\b(?:placeholder|title|aria-label|alt)="([^"{}]*\p{L}{2,}[^"]*)"/gu)) candidates.push(m[1]!);
    } else for (const m of line.matchAll(/\bText\(\s*["']([^"'$]*\p{L}{2,}[^"']*)["']/gu)) candidates.push(m[1]!);
    for (const c of candidates) if (/\p{L}{2,}/u.test(c) && c.trim().split(/\s+/).length >= 1 && !/^[A-Z0-9_.]+$/.test(c.trim())) hits.push({ line: i + 1, text: c.trim().slice(0, 80) });
  });
  return hits;
}

/** Casing and formatting that break in Turkish or other locales. */
export function localeRisks(path: string, text: string): { line: number; kind: L10nIssue['kind']; text: string }[] {
  const out: { line: number; kind: L10nIssue['kind']; text: string }[] = [];
  text.split('\n').forEach((line, i) => {
    if (/\.(toUpperCase|toLowerCase)\(\s*\)/.test(line) && !/\.(test|spec)\./.test(path)) out.push({ line: i + 1, kind: 'casing', text: line.trim().slice(0, 100) });
    if (/\.(toLocaleDateString|toLocaleString|toLocaleTimeString)\(\s*\)/.test(line)) out.push({ line: i + 1, kind: 'format', text: line.trim().slice(0, 100) });
    if (/['"`]\s*(?:\$|€|₺|TL)\s*['"`]\s*\+|\+\s*['"`]\s*(?:\$|€|₺|TL)\s*['"`]/.test(line)) out.push({ line: i + 1, kind: 'format', text: line.trim().slice(0, 100) });
  });
  return out;
}

const PLURAL_CATEGORIES: Record<string, string[]> = { en: ['one', 'other'], tr: ['one', 'other'], de: ['one', 'other'], fr: ['one', 'other'], ar: ['zero', 'one', 'two', 'few', 'many', 'other'], ru: ['one', 'few', 'many', 'other'], ja: ['other'] };
const RTL = /^(ar|he|fa|ur)(-|$)/;

export function audit(repoPath: string, files: string[]): L10nReport {
  const issues: L10nIssue[] = [];
  const bundles = new Map<string, Map<string, { path: string; entries: Entries }>>();
  for (const path of files) {
    const info = classify(path);
    if (!info) continue;
    let entries: Entries;
    try {
      if (statSync(join(repoPath, path)).size > 2 * 1024 * 1024) continue;
      entries = parseFile(path, readFileSync(join(repoPath, path), 'utf8'));
    } catch {
      issues.push({ severity: 'major', kind: 'parse', file: path, message: 'parse_error' });
      continue;
    }
    if (entries.size === 0) continue;
    if (!bundles.has(info.bundle)) bundles.set(info.bundle, new Map());
    bundles.get(info.bundle)!.set(info.locale, { path, entries });
  }

  const summary: L10nReport['bundles'] = [];
  for (const [bundle, locales] of bundles) {
    const order = ['en', 'en-US', 'default', 'base'];
    const baseLocale = order.find((l) => locales.has(l)) ?? [...locales.keys()][0]!;
    const base = locales.get(baseLocale)!;
    summary.push({ bundle, base: baseLocale, locales: [...locales.keys()].sort(), keys: base.entries.size });
    for (const [locale, { path, entries }] of locales) {
      if (locale === baseLocale) continue;
      for (const [key, value] of base.entries) {
        const translated = entries.get(key);
        if (translated === undefined) {
          if (key.includes('#')) continue; // plural forms differ per language; checked below
          issues.push({ severity: 'major', kind: 'missing', locale, key, file: path, message: 'missing_key' });
          continue;
        }
        if (!translated.trim()) issues.push({ severity: 'major', kind: 'empty', locale, key, file: path, message: 'empty_value' });
        else if (translated === value && value.length > 3 && /\p{L}{3,}/u.test(value) && !/^[A-Z0-9_%{}\s.:-]+$/.test(value)) issues.push({ severity: 'minor', kind: 'untranslated', locale, key, file: path, message: 'same_as_base' });
        const a = placeholders(value);
        const b = placeholders(translated);
        if (a.join('|') !== b.join('|')) issues.push({ severity: 'critical', kind: 'placeholder', locale, key, file: path, message: `${a.join(', ') || '—'} ≠ ${b.join(', ') || '—'}` });
        if (/\{\s*\w+\s*,\s*plural\s*,/.test(translated)) {
          const needed = PLURAL_CATEGORIES[locale.split('-')[0]!] ?? ['other'];
          const has = [...translated.matchAll(/(?:^|[\s,{])(zero|one|two|few|many|other|=\d+)\s*\{/g)].map((m) => m[1]);
          const missingForms = needed.filter((c) => c === 'other' && !has.includes(c));
          if (missingForms.length) issues.push({ severity: 'major', kind: 'plural', locale, key, file: path, message: `missing ${missingForms.join(', ')}` });
        }
      }
      for (const key of entries.keys()) if (!base.entries.has(key) && !key.includes('#')) issues.push({ severity: 'minor', kind: 'extra', locale, key, file: path, message: 'not_in_base' });
      // Android/ICU plural groups must keep an "other" form.
      const pluralKeys = new Set([...entries.keys()].filter((k) => k.includes('#')).map((k) => k.split('#')[0]!));
      for (const k of pluralKeys) if (!entries.has(`${k}#other`)) issues.push({ severity: 'major', kind: 'plural', locale, key: k, file: path, message: 'missing other' });
    }
  }

  const allLocales = new Set(summary.flatMap((b) => b.locales));
  const rtl = [...allLocales].some((l) => RTL.test(l));
  for (const path of files) {
    if (!SOURCE.test(path) && !/\.(ts|js|css|scss)$/.test(path)) continue;
    if (/(^|\/)(node_modules|dist|build|vendor|__tests__)\/|\.(test|spec|stories)\./.test(path)) continue;
    let text: string;
    try {
      if (statSync(join(repoPath, path)).size > 512 * 1024) continue;
      text = readFileSync(join(repoPath, path), 'utf8');
    } catch {
      continue;
    }
    if (SOURCE.test(path)) for (const h of hardcodedStrings(path, text)) issues.push({ severity: 'minor', kind: 'hardcoded', file: path, line: h.line, message: h.text });
    if (/\.(tsx|jsx|ts|js|vue|svelte|swift|kt|dart)$/.test(path)) for (const r of localeRisks(path, text)) issues.push({ severity: r.kind === 'casing' ? 'major' : 'minor', kind: r.kind, file: path, line: r.line, message: r.text });
    if (rtl && /\.(css|scss)$/.test(path))
      text.split('\n').forEach((line, i) => {
        if (/\b(margin|padding)-(left|right)\b|\b(left|right)\s*:/.test(line)) issues.push({ severity: 'nit', kind: 'rtl', file: path, line: i + 1, message: line.trim().slice(0, 100) });
      });
  }
  const counts: Record<string, number> = {};
  for (const i of issues) counts[i.kind] = (counts[i.kind] ?? 0) + 1;
  return { bundles: summary, issues: issues.slice(0, 2000), counts, truncated: issues.length > 2000 };
}
