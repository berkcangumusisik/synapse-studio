// Exports are built only from what the user selected. Each item maps to an allowlisted set of fields;
// conversations, agent messages, terminal output, usage, accounts, local paths, memory and notes never enter.

export type ExportFormat = 'pdf' | 'html' | 'png';

export type ExportItem =
  | { kind: 'variant'; setId: string; key: string }
  | { kind: 'task-plan'; taskId: string }
  | { kind: 'task-review'; taskId: string }
  | { kind: 'task-tests'; taskId: string }
  | { kind: 'task-files'; taskId: string };

export interface ExportRequest {
  items: ExportItem[];
  format: ExportFormat;
  /** Language of the export's own labels; captured content keeps its language. */
  locale: 'tr' | 'en';
  title: string;
}

/** Allowlisted content assembled by the core for one export. */
export type ExportSection =
  | { type: 'variant'; title: string; direction: string; device: string; entry: string; protoLocale: string }
  | { type: 'plan'; title: string; text: string }
  | { type: 'review'; title: string; summary: string; findings: { severity: string; file: string; line: number | null; evidence: string; impact: string; fix: string }[] }
  | { type: 'tests'; title: string; results: { repo: string; command: string; passed: boolean | null }[] }
  | { type: 'files'; title: string; files: string[] };

export type FindingKind = 'email' | 'phone' | 'secret' | 'path' | 'card' | 'ip';

export interface ExportFinding {
  id: string;
  kind: FindingKind;
  /** Partly masked sample, never the full value. */
  sample: string;
  count: number;
}

export interface ExportDraft {
  draftId: string;
  format: ExportFormat;
  locale: 'tr' | 'en';
  /** File the preview shows (inside the app's exports folder). */
  previewPath: string;
  /** Names of the files that will be written. */
  files: string[];
  findings: ExportFinding[];
  /** Redacted finding ids applied to this draft. */
  redacted: string[];
  /** For PNG: the screen as a data URL, for cropping and redaction in the editor. */
  image?: string;
  bytes: number;
}
