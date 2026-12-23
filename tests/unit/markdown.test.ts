import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../../src/renderer/src/markdown';
import { parseDiff } from '../../src/renderer/src/diff';
import { guessRole } from '@shared/modes';

describe('agent replies as Markdown', () => {
  it('splits headings, lists, code, tables and text', () => {
    const blocks = parseMarkdown('# Başlık\n\nmetin\ndevam\n\n- a\n  - b\n- c\n\n1. x\n\n```ts\nconst a = 1;\n\n# kod\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n> not');
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'text', 'list', 'list', 'code', 'table', 'quote']);
    expect(blocks[2]).toMatchObject({ ordered: false, items: [{ text: 'a', depth: 0 }, { text: 'b', depth: 1 }, { text: 'c', depth: 0 }] });
    expect(blocks[4]).toEqual({ type: 'code', lang: 'ts', text: 'const a = 1;\n\n# kod' });
  });
  it('ends on any input, including text that is still being written', () => {
    for (const text of ['```ts\nconst', '- ', '#', '|', '> ', '**a', '~~~', '#yok', '|--|--|', '  1) x']) expect(() => parseMarkdown(text)).not.toThrow();
    expect(parseMarkdown('```ts\nconst')).toEqual([{ type: 'code', lang: 'ts', text: 'const' }]);
  });
});

describe('diff files', () => {
  it('numbers lines and does not mistake content for headers', () => {
    const [a, b] = parseDiff('diff --git a/x.sql b/x.sql\nindex 1..2 100644\n--- a/x.sql\n+++ b/x.sql\n@@ -3,2 +3,2 @@ ctx\n keep\n--- eski yorum\n+-- yeni yorum\ndiff --git a/n.ts b/n.ts\nnew file mode 100644\n--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1 @@\n+x\n');
    expect(a).toMatchObject({ path: 'x.sql', status: 'changed', added: 1, removed: 1 });
    expect(a!.lines).toEqual([{ type: '@', text: 'ctx', before: null, after: null }, { type: ' ', text: 'keep', before: 3, after: 3 }, { type: '-', text: '-- eski yorum', before: 4, after: null }, { type: '+', text: '-- yeni yorum', before: null, after: 4 }]);
    expect(b).toMatchObject({ path: 'n.ts', status: 'new', added: 1 });
  });
});

describe('guessRole', () => {
  it('matches the request to a specialist or to nobody', () => {
    expect([guessRole('Login API ekle'), guessRole('iOS bildirimi'), guessRole('Arayüz düzeni'), guessRole('filter.spec.ts'), guessRole('Merhaba')]).toEqual(['backend', 'mobile', 'frontend', 'tests', null]);
  });
});
