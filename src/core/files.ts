import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { FileEntry, FileContent } from '@shared/files';

// Read-only browsing of a connected repository for the explorer. Paths are relative to the repository
// root and may never leave it (symlinks included). Secrets-like files are listed but never read.

const HIDDEN = new Set(['.git', 'node_modules', '.DS_Store']);
const SECRET = /(^|\/)(\.env(\..*)?|.*\.pem|.*\.key|id_rsa.*|\.npmrc|\.netrc|credentials.*)$/i;
const MAX_BYTES = 512 * 1024;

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
  if (SECRET.test(rel)) return { path: rel, text: null, reason: 'secret' };
  const file = await inside(root, rel);
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, MAX_BYTES));
    await handle.read(buffer, 0, buffer.length, 0);
    if (buffer.includes(0)) return { path: rel, text: null, reason: 'binary' };
    return { path: rel, text: buffer.toString('utf8'), truncated: size > MAX_BYTES };
  } finally {
    await handle.close();
  }
}
