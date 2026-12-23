import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readText, writeText } from '../../src/core/files';
import { fuzzyFind } from '../../src/renderer/src/fuzzy';
import { commandFor } from '../../src/renderer/src/shortcuts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'synapse-files-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const put = (name: string, data: string | Buffer) => writeFileSync(join(dir, name), data);

describe('saving a file', () => {
  it('writes only over the version that was opened', async () => {
    put('a.ts', 'bir\n');
    const { hash, editable } = await readText(dir, 'a.ts');
    expect(editable).toBe(true);
    expect(await writeText(dir, 'a.ts', 'iki\n', hash!)).toMatchObject({ ok: true });
    expect(await writeText(dir, 'a.ts', 'üç\n', hash!)).toEqual({ ok: false, reason: 'changed_on_disk' });
    expect(readFileSync(join(dir, 'a.ts'), 'utf8')).toBe('iki\n');
  });
  it('keeps files read-only that an editor would alter or cut', async () => {
    const files: [string, string | Buffer, boolean][] = [
      ['bom.txt', '\uFEFFx\n', false],
      ['mixed.txt', 'a\r\nb\n', false],
      ['oldmac.txt', 'a\rb', false],
      ['latin.txt', Buffer.from([0x67, 0xfc]), false],
      ['big.txt', 'x'.repeat(600 * 1024), false],
      ['crlf.txt', 'a\r\nb\r\n', true],
      ['lf.txt', 'a\n\nb\n', true],
    ];
    for (const [name, data, editable] of files) {
      put(name, data);
      const file = await readText(dir, name);
      expect([name, file.editable]).toEqual([name, editable]);
      expect([name, (await writeText(dir, name, 'yeni', file.hash!)).ok]).toEqual([name, editable]);
    }
  });
  it('never leaves the repository, enters .git or touches secrets, even through links', async () => {
    mkdirSync(join(dir, '.git'));
    put('.git/config', 'x');
    put('.env', 'TOKEN=1');
    symlinkSync(join(dir, '.env'), join(dir, 'harmless.txt'));
    symlinkSync('/etc/hosts', join(dir, 'hosts.txt'));
    const { createHash } = await import('node:crypto');
    const hash = createHash('sha256').update('TOKEN=1').digest('hex');
    for (const name of ['.env', 'harmless.txt', '.git/config']) expect(await writeText(dir, name, 'y', hash)).toEqual({ ok: false, reason: 'read_only' });
    expect(await readText(dir, 'harmless.txt')).toMatchObject({ text: null, reason: 'secret' });
    await expect(writeText(dir, 'hosts.txt', 'y', hash)).rejects.toThrow('outside_repository');
    await expect(writeText(dir, '../x', 'y', hash)).rejects.toThrow('outside_repository');
    expect(readFileSync(join(dir, '.env'), 'utf8')).toBe('TOKEN=1');
  });
});

describe('finding files and keys', () => {
  it('ranks names over folders and needs the letters in order', () => {
    const paths = ['src/list/index.ts', 'src/components/List.tsx', 'docs/plist.md'];
    expect(fuzzyFind('list', paths, (p) => p, 3)[0]).toBe('src/components/List.tsx');
    expect(fuzzyFind('sclt', paths, (p) => p, 3)[0]).toBe('src/components/List.tsx');
    expect(fuzzyFind('tsil', paths, (p) => p, 3)).toEqual([]);
  });
  it('maps keys per platform and leaves the rest alone', () => {
    const key = (k: string, mods: Partial<KeyboardEvent>) => ({ key: k, code: `Key${k.toUpperCase()}`, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
    expect(commandFor(key('k', { metaKey: true }), true)).toBe('inline-edit');
    expect(commandFor(key('P', { metaKey: true, shiftKey: true }), true)).toBe('open-command-palette');
    expect(commandFor({ ...key('∫', { metaKey: true, altKey: true }), code: 'KeyB' }, true)).toBe('toggle-inspector');
    expect(commandFor(key('k', { ctrlKey: true }), true)).toBeNull();
    expect(commandFor(key('k', { ctrlKey: true }), false)).toBe('inline-edit');
    expect(commandFor(key('c', { metaKey: true }), true)).toBeNull();
  });
});
