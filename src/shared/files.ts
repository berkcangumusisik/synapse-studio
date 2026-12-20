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
}
