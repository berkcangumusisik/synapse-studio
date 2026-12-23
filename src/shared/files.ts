export interface FileEntry {
  name: string;
  /** Relative to the repository root, with forward slashes. */
  path: string;
  kind: 'dir' | 'file';
}

export interface FileContent {
  path: string;
  text: string | null;
  truncated?: boolean;
  reason?: 'binary' | 'secret';
  /** SHA-256 of the bytes on disk; a save must name it, so newer changes are never overwritten. */
  hash?: string;
  /** False when saving could lose content: only part of the file was read, or it is not valid UTF-8. */
  editable?: boolean;
}

export type SaveResult = { ok: true; hash: string } | { ok: false; reason: 'changed_on_disk' | 'repo_busy' | 'read_only'; detail?: string };
