import { createHash } from 'node:crypto';
import { lstat, open, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { FileEntry, FileContent, SaveResult } from '@shared/files';
import { SECRET_PATTERN } from './project-index';

// The user's own browsing and editing of a connected repository. Paths are relative to the repository root
// and may never leave it (symlinks included). Secrets-like files are listed but never read or written.

const HIDDEN = new Set(['.git', 'node_modules', '.DS_Store']);
const SECRET = /(^|\/)(\.env(\..*)?|.*\.pem|.*\.key|id_rsa.*|\.npmrc|\.netrc|credentials.*)$/i;
const MAX_BYTES = 512 * 1024;

const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

/** Text an editor would silently change on save: a byte order mark, or more than one kind of line ending. */
export const normalizes = (text: string): boolean => text.startsWith('\uFEFF') || (/\r\n/.test(text) && /(^|[^\r])\n/.test(text)) || /\r(?!\n)/.test(text);

async function inside(root: string, rel: string): Promise<string> {
  if (rel.includes('\0') || rel.startsWith('/') || rel.split(/[\\/]/).includes('..')) throw new Error('outside_repository');
  const realRoot = await realpath(root);
  const target = await realpath(join(realRoot, rel));
  if (target !== realRoot && !target.startsWith(realRoot + sep)) throw new Error('outside_repository');
  return target;
}

export async function listDir(root: string, rel: string): Promise<FileEntry[]> {
  const dir = await inside(root, rel);
  const names = await readdir(dir);
  const entries: FileEntry[] = [];
  for (const name of names) {
    if (HIDDEN.has(name)) continue;
    const info = await lstat(join(dir, name)).catch(() => null);
    if (!info) continue;
    const path = relative(await realpath(root), join(dir, name)).split(sep).join('/');
    entries.push({ name, path, kind: info.isDirectory() ? 'dir' : 'file' });
  }
  return entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));
}

export async function readText(root: string, rel: string): Promise<FileContent> {
  if (SECRET.test(rel) || SECRET_PATTERN.test(rel)) return { path: rel, text: null, reason: 'secret' };
  const file = await inside(root, rel);
  // A link with a harmless name may still point at a secret.
  const real = relative(await realpath(root), file).split(sep).join('/');
  if (SECRET.test(real) || SECRET_PATTERN.test(real)) return { path: rel, text: null, reason: 'secret' };
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, MAX_BYTES));
    await handle.read(buffer, 0, buffer.length, 0);
    if (buffer.includes(0)) return { path: rel, text: null, reason: 'binary' };
    const text = buffer.toString('utf8');
    const truncated = size > MAX_BYTES;
    return { path: rel, text, truncated, hash: sha(buffer), editable: !truncated && Buffer.from(text, 'utf8').equals(buffer) && !normalizes(text) };
  } finally {
    await handle.close();
  }
}

/** Saves an existing text file, only if it still holds what the editor opened. Never creates files. */
export async function writeText(root: string, rel: string, text: string, baseHash: string): Promise<SaveResult> {
  const file = await inside(root, rel);
  // Checked on the real path too, so a link with a harmless name cannot lead to a secret or into .git.
  const real = relative(await realpath(root), file).split(sep).join('/');
  if ([rel, real].some((p) => SECRET.test(p) || SECRET_PATTERN.test(p) || p.split('/').includes('.git'))) return { ok: false, reason: 'read_only' };
  const current = await readFile(file);
  if (current.length > MAX_BYTES || current.includes(0) || !Buffer.from(current.toString('utf8'), 'utf8').equals(current) || normalizes(current.toString('utf8'))) return { ok: false, reason: 'read_only' };
  if (sha(current) !== baseHash) return { ok: false, reason: 'changed_on_disk' };
  await writeFile(file, text, 'utf8');
  return { ok: true, hash: sha(text) };
}
