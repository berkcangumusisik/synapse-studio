import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { audit, classify, parseFile, placeholders } from '../../src/core/l10n-audit';

function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'synapse-l10n-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

describe('locale formats', () => {
  it('parses JSON, YAML, ARB, Android, iOS and RESX', () => {
    expect([...parseFile('a.json', '{"a":{"b":"x"},"c":"y"}')]).toEqual([['a.b', 'x'], ['c', 'y']]);
    expect([...parseFile('config/locales/tr.yml', 'tr:\n  home:\n    title: "Merhaba"\n')]).toEqual([['home.title', 'Merhaba']]);
    expect([...parseFile('lib/l10n/app_tr.arb', '{"hello":"Merhaba","@hello":{"description":"x"}}')]).toEqual([['hello', 'Merhaba']]);
    expect([...parseFile('res/values-tr/strings.xml', '<resources><string name="a">Bir\\\'</string><plurals name="n"><item quantity="one">%d öğe</item><item quantity="other">%d öğe</item></plurals></resources>')]).toEqual([['a', "Bir'"], ['n#one', '%d öğe'], ['n#other', '%d öğe']]);
    expect([...parseFile('tr.lproj/Localizable.strings', '"hello" = "Merhaba %@";\n')]).toEqual([['hello', 'Merhaba %@']]);
    expect([...parseFile('Strings.tr.resx', '<root><data name="Hi" xml:space="preserve"><value>Selam</value></data></root>')]).toEqual([['Hi', 'Selam']]);
    expect(classify('src/locales/tr.json')).toEqual({ bundle: 'src/locales/{locale}.json', locale: 'tr' });
    expect(classify('app/src/main/res/values-pt-rBR/strings.xml')?.locale).toBe('pt-BR');
    expect(placeholders('Merhaba {name}, {count, plural, one {# öğe} other {# öğe}} %1$s %@')).toEqual(['%@', '%s', 'count', 'name']);
  });
});

describe('audit', () => {
  it('finds missing keys, placeholder mismatches, plurals, untranslated text, hardcoded strings and casing risks', () => {
    const dir = repo({
      'src/locales/en.json': JSON.stringify({ title: 'Events', greet: 'Hello {name}', items: '{count, plural, one {# item} other {# items}}', save: 'Save changes' }),
      'src/locales/tr.json': JSON.stringify({ title: 'Etkinlikler', greet: 'Merhaba', items: '{count, plural, one {# öğe}}', save: 'Save changes', extra: 'Fazla' }),
      'app/src/main/res/values/strings.xml': '<resources><string name="ok">OK</string><plurals name="n"><item quantity="one">%d</item><item quantity="other">%d</item></plurals></resources>',
      'app/src/main/res/values-tr/strings.xml': '<resources><plurals name="n"><item quantity="one">%d</item></plurals></resources>',
      'src/App.tsx': 'export const App = () => <div><h1>Etkinlik Listesi</h1><input placeholder="Ara" />{t("title")}</div>;\nconst x = name.toUpperCase();\nconst d = new Date().toLocaleDateString();\n',
    });
    const files = ['src/locales/en.json', 'src/locales/tr.json', 'app/src/main/res/values/strings.xml', 'app/src/main/res/values-tr/strings.xml', 'src/App.tsx'];
    const report = audit(dir, files);
    const has = (kind: string, pred: (i: (typeof report.issues)[number]) => boolean = () => true) => report.issues.some((i) => i.kind === kind && pred(i));
    expect(report.bundles.map((b) => [b.bundle, b.base, b.locales])).toEqual([
      ['src/locales/{locale}.json', 'en', ['en', 'tr']],
      ['app/src/main/res/values{locale}/strings.xml', 'default', ['default', 'tr']],
    ]);
    expect(has('placeholder', (i) => i.key === 'greet' && i.severity === 'critical')).toBe(true);
    expect(has('plural', (i) => i.key === 'items')).toBe(true);
    expect(has('untranslated', (i) => i.key === 'save')).toBe(true);
    expect(has('extra', (i) => i.key === 'extra')).toBe(true);
    expect(has('missing', (i) => i.key === 'ok' && i.locale === 'tr')).toBe(true);
    expect(has('plural', (i) => i.key === 'n' && i.message === 'missing other')).toBe(true);
    expect(has('hardcoded', (i) => i.message === 'Etkinlik Listesi' && i.line === 1)).toBe(true);
    expect(has('hardcoded', (i) => i.message === 'Ara')).toBe(true);
    expect(has('casing', (i) => i.line === 2)).toBe(true);
    expect(has('format', (i) => i.line === 3)).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });
});
