import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Attachments, parseImage } from '../../src/core/attachments';

const jpeg = (n = 8) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(n)]).toString('base64')}`;
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'synapse-att-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('accepts only real JPEG and PNG pictures of a sane size', () => {
  expect(parseImage(jpeg()).mediaType).toBe('image/jpeg');
  for (const bad of ['', 'data:text/html;base64,PGI+', 'data:image/svg+xml;base64,PHN2Zz4=', `data:image/png;base64,${Buffer.from('not a png').toString('base64')}`, 'data:image/jpeg;base64,%%%']) expect(() => parseImage(bad)).toThrow('invalid_image');
  expect(() => parseImage(jpeg(5 * 1024 * 1024))).toThrow('image_too_large');
});
it('gives a picture back by its own name only', () => {
  const store = new Attachments(join(dir, 'a'));
  const name = store.save(parseImage(jpeg()));
  expect(store.read(name)).toBe(jpeg());
  expect(statSync(join(dir, 'a', name)).mode & 0o077).toBe(0);
  for (const other of ['../synapse.db', '/etc/hosts', `${name}/..`, name.replace('.jpg', '.png')]) expect(store.read(other)).toBeNull();
});
