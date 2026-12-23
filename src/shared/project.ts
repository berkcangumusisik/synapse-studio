// Local project intelligence shared by core and renderer: index status, search hits and memory.

export interface IndexStatus {
  repoId: string;
  status: 'none' | 'indexing' | 'ready' | 'error';
  files: number;
  skipped: number;
  updatedAt: string | null;
}

export interface SearchHit {
  repoId: string;
  repo: string;
  path: string;
  snippet: string;
}

/**
 * Memory is stored per kind and never tied to a provider account: changing the Claude or Codex
 * sign-in keeps it. Only pinned entries and repository conventions are offered to new tasks.
 */
export type MemoryKind = 'preference' | 'convention' | 'decision' | 'summary';

export interface MemorySource {
  repoId: string;
  path: string;
  /** Content hash when the memory was written; a different current hash marks it stale. */
  hash: string | null;
}

export interface Memory {
  id: string;
  kind: MemoryKind;
  repoId: string | null;
  taskId: string | null;
  text: string;
  sources: MemorySource[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  /** Computed when listed: a source file changed since the memory was written. */
  stale?: boolean;
}

export interface L10nIssue {
  severity: 'critical' | 'major' | 'minor' | 'nit';
  kind: 'missing' | 'extra' | 'empty' | 'untranslated' | 'placeholder' | 'plural' | 'hardcoded' | 'casing' | 'format' | 'rtl' | 'parse';
  locale?: string;
  key?: string;
  file: string;
  line?: number;
  message: string;
}

export interface L10nReport {
  bundles: { bundle: string; base: string; locales: string[]; keys: number }[];
  issues: L10nIssue[];
  counts: Record<string, number>;
  truncated: boolean;
}

export interface ProjectMap {
  symbols: { name: string; kind: 'function' | 'class' | 'component'; file: string; line: number }[];
  routes: { path: string; method?: string; kind: 'file' | 'http' | 'ui' | 'openapi'; file: string }[];
  schemas: { name: string; kind: 'prisma' | 'sql' | 'graphql' | 'type' | 'zod'; file: string; line: number }[];
  tests: string[];
  tokens: { name: string; value: string; file: string; line: number }[];
  packages: { name: string; version: string; dev: boolean; file: string }[];
  graph: { nodes: { id: string; fanIn: number; fanOut: number }[]; edges: [string, string][] };
}

export interface TextQuery {
  text: string;
  matchCase?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  /** Comma-separated names, folders or globs, e.g. "src, *.ts". */
  include?: string;
}
export interface TextMatch {
  line: number;
  text: string;
}
export interface TextSearchResult {
  files: { repoId: string; repo: string; path: string; matches: TextMatch[] }[];
  /** More matches exist than are shown. */
  truncated: boolean;
  /** The regular expression is not valid. */
  badPattern?: boolean;
}
