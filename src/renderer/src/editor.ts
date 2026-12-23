// Open files, their unsaved text and what is on disk. Unsaved text survives a restart (like VS Code's hot
// exit), so closing the app never asks and never loses work.
import { useCallback, useEffect, useRef, useState } from 'react';
import type * as Monaco from 'monaco-editor';
import type { FileContent } from '@shared/files';
import { loadMonaco, type MonacoApi } from './monaco';

export interface OpenFile {
  repoId: string;
  path: string;
  line?: number;
}
export interface EditorTab {
  key: string;
  repoId: string;
  path: string;
  /** Replaced by the next file opened from the explorer, until it is edited or pinned. */
  preview: boolean;
  dirty: boolean;
  /** The file changed on disk while it has unsaved text here. */
  conflict: boolean;
  editable: boolean;
  problem?: FileContent['reason'] | 'missing';
}
interface Doc {
  model: Monaco.editor.ITextModel;
  hash: string;
  saved: number;
  view: Monaco.editor.ICodeEditorViewState | null;
}
interface Persisted {
  tabs: { repoId: string; path: string; preview: boolean }[];
  active: string | null;
  unsaved: Record<string, { text: string; hash: string }>;
}

const STORE = 'synapse.editor';
export const keyOf = (f: { repoId: string; path: string }) => `${f.repoId}/${f.path}`;
const restore = (): Persisted => {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Persisted | null;
    if (raw && Array.isArray(raw.tabs)) return raw;
  } catch {
    /* a damaged entry must never stop the app from opening */
  }
  return { tabs: [], active: null, unsaved: {} };
};

export type SaveProblem = { key: string; reason: 'repo_busy' | 'read_only' | 'failed'; detail?: string };

export function useEditor(stamp: string) {
  const [initial] = useState(restore);
  const [tabs, setTabs] = useState<EditorTab[]>(() =>
    initial.tabs.map((t) => ({ ...t, key: keyOf(t), dirty: Boolean(initial.unsaved[keyOf(t)]), conflict: false, editable: true })),
  );
  const [active, setActive] = useState<string | null>(initial.active);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [closing, setClosing] = useState<EditorTab | null>(null);
  const [reveal, setReveal] = useState<{ key: string; line: number; n: number } | null>(null);
  const docs = useRef(new Map<string, Doc>());
  const loading = useRef(new Map<string, Promise<Doc | null>>());
  const unsaved = useRef(initial.unsaved);
  const state = useRef({ tabs, active });
  state.current = { tabs, active };

  const patch = useCallback((key: string, change: Partial<EditorTab>) => setTabs((prev) => prev.map((t) => (t.key === key ? { ...t, ...change } : t))), []);

  const persist = useCallback(() => {
    const data: Persisted = { tabs: state.current.tabs.map(({ repoId, path, preview }) => ({ repoId, path, preview })), active: state.current.active, unsaved: {} };
    for (const tab of state.current.tabs) {
      const doc = docs.current.get(tab.key);
      if (tab.dirty) data.unsaved[tab.key] = doc ? { text: doc.model.getValue(), hash: doc.hash } : unsaved.current[tab.key]!;
      if (!data.unsaved[tab.key]) delete data.unsaved[tab.key];
    }
    try {
      localStorage.setItem(STORE, JSON.stringify(data));
    } catch {
      /* storage full: the text is still in the editor */
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(persist, 250);
    return () => clearTimeout(timer);
  }, [tabs, active, persist]);
  useEffect(() => {
    window.addEventListener('beforeunload', persist);
    return () => window.removeEventListener('beforeunload', persist);
  }, [persist]);

  /** Loads a file into a Monaco model once; later calls share it. */
  const load = useCallback(
    (tab: { key: string; repoId: string; path: string }): Promise<Doc | null> => {
      const existing = docs.current.get(tab.key);
      if (existing) return Promise.resolve(existing);
      const running = loading.current.get(tab.key);
      if (running) return running;
      const job = (async () => {
        const [monaco, file] = await Promise.all([loadMonaco(), window.synapse.request('files.read', { repoId: tab.repoId, path: tab.path }).catch(() => null)]);
        const kept = unsaved.current[tab.key];
        if (!file || (file.text === null && !kept)) {
          patch(tab.key, { problem: file?.reason ?? 'missing', editable: false });
          return null;
        }
        // Replaced by another preview while it was loading.
        if (!state.current.tabs.some((t) => t.key === tab.key)) return null;
        const model = createModel(monaco, tab, file.text ?? '');
        const doc: Doc = { model, hash: file.hash ?? '', saved: model.getAlternativeVersionId(), view: null };
        docs.current.set(tab.key, doc);
        patch(tab.key, { editable: file.editable !== false, problem: undefined });
        model.onDidChangeContent(() => {
          const dirty = model.getAlternativeVersionId() !== doc.saved;
          setTabs((prev) => {
            const t = prev.find((x) => x.key === tab.key);
            return !t || (t.dirty === dirty && !(dirty && t.preview)) ? prev : prev.map((x) => (x.key === tab.key ? { ...x, dirty, preview: dirty ? false : x.preview, conflict: dirty && x.conflict } : x));
          });
          if (dirty) scheduled(persist);
        });
        if (kept) {
          delete unsaved.current[tab.key];
          model.pushEditOperations([], [{ range: model.getFullModelRange(), text: kept.text }], () => null);
          patch(tab.key, { dirty: true, preview: false, conflict: kept.hash !== doc.hash });
          doc.hash = kept.hash;
        }
        return doc;
      })().finally(() => loading.current.delete(tab.key));
      loading.current.set(tab.key, job);
      return job;
    },
    [patch, persist],
  );

  const drop = useCallback((key: string) => {
    docs.current.get(key)?.model.dispose();
    docs.current.delete(key);
    delete unsaved.current[key];
  }, []);

  const open = useCallback(
    (file: OpenFile, options: { pin?: boolean } = {}) => {
      const key = keyOf(file);
      setTabs((prev) => {
        const found = prev.find((t) => t.key === key);
        if (found) return options.pin && found.preview ? prev.map((t) => (t.key === key ? { ...t, preview: false } : t)) : prev;
        const tab: EditorTab = { key, repoId: file.repoId, path: file.path, preview: !options.pin, dirty: false, conflict: false, editable: true };
        const at = prev.findIndex((t) => t.preview);
        if (at < 0) return [...prev, tab];
        if (options.pin) return [...prev, tab];
        const replaced = prev[at]!.key;
        queueMicrotask(() => drop(replaced));
        return prev.map((t, i) => (i === at ? tab : t));
      });
      setActive(key);
      if (file.line) setReveal({ key, line: file.line, n: Date.now() });
    },
    [drop],
  );

  const forget = useCallback(
    (key: string) => {
      const { tabs: all, active: now } = state.current;
      const at = all.findIndex((t) => t.key === key);
      const rest = all.filter((t) => t.key !== key);
      setTabs(rest);
      if (now === key) setActive(rest[Math.min(at, rest.length - 1)]?.key ?? null);
      setClosing(null);
      setProblem((p) => (p?.key === key ? null : p));
      queueMicrotask(() => drop(key));
    },
    [drop],
  );

  const save = useCallback(
    async (key: string, overwrite = false): Promise<boolean> => {
      const tab = state.current.tabs.find((t) => t.key === key);
      if (!tab) return false;
      const doc = await load(tab);
      if (!doc || !tab.editable) return false;
      if (doc.model.getAlternativeVersionId() === doc.saved) return true;
      const version = doc.model.getAlternativeVersionId();
      const text = doc.model.getValue();
      try {
        let baseHash = doc.hash;
        if (overwrite) baseHash = (await window.synapse.request('files.read', { repoId: tab.repoId, path: tab.path })).hash ?? baseHash;
        const result = await window.synapse.request('files.write', { repoId: tab.repoId, path: tab.path, text, baseHash });
        if (result.ok) {
          doc.hash = result.hash;
          doc.saved = version;
          patch(key, { dirty: doc.model.getAlternativeVersionId() !== version, conflict: false });
          setProblem(null);
          return true;
        }
        if (result.reason === 'changed_on_disk') patch(key, { conflict: true });
        else setProblem({ key, reason: result.reason, detail: result.detail });
      } catch (err) {
        setProblem({ key, reason: 'failed', detail: err instanceof Error ? err.message : String(err) });
      }
      return false;
    },
    [load, patch],
  );

  /** Takes the version on disk. Undo brings the replaced text back. */
  const reload = useCallback(
    async (key: string) => {
      const tab = state.current.tabs.find((t) => t.key === key);
      const doc = docs.current.get(key);
      if (!tab || !doc) return;
      const file = await window.synapse.request('files.read', { repoId: tab.repoId, path: tab.path }).catch(() => null);
      if (!file || file.text === null || docs.current.get(key) !== doc) return;
      if (file.text !== doc.model.getValue()) doc.model.pushEditOperations([], [{ range: doc.model.getFullModelRange(), text: file.text }], () => null);
      doc.hash = file.hash ?? '';
      doc.saved = doc.model.getAlternativeVersionId();
      patch(key, { dirty: false, conflict: false, editable: file.editable !== false });
    },
    [patch],
  );

  // When agents report work, open files follow the disk; files with unsaved text only say that it changed.
  useEffect(() => {
    for (const [key, doc] of docs.current) {
      const tab = state.current.tabs.find((t) => t.key === key);
      if (!tab) continue;
      void window.synapse.request('files.read', { repoId: tab.repoId, path: tab.path }).then(
        (file) => {
          if (!file.hash || file.hash === doc.hash) return;
          if (doc.model.getAlternativeVersionId() !== doc.saved) patch(key, { conflict: true });
          else void reload(key);
        },
        () => undefined,
      );
    }
  }, [stamp, patch, reload]);

  const requestClose = useCallback(
    (key: string) => {
      const tab = state.current.tabs.find((t) => t.key === key);
      if (tab?.dirty) setClosing(tab);
      else forget(key);
    },
    [forget],
  );

  return {
    tabs,
    active,
    activeTab: tabs.find((t) => t.key === active) ?? null,
    problem,
    closing,
    reveal,
    open,
    activate: setActive,
    pin: useCallback((key: string) => patch(key, { preview: false }), [patch]),
    close: requestClose,
    closeNow: forget,
    cancelClose: useCallback(() => setClosing(null), []),
    save,
    reload,
    load,
    dismissProblem: useCallback(() => setProblem(null), []),
  };
}
export type EditorStore = ReturnType<typeof useEditor>;

let timer: ReturnType<typeof setTimeout> | undefined;
function scheduled(run: () => void) {
  clearTimeout(timer);
  timer = setTimeout(run, 400);
}

const LANGUAGES: Record<string, string> = { tsx: 'typescript', jsx: 'javascript', mts: 'typescript', cts: 'typescript' };
export function createModel(monaco: MonacoApi, file: { repoId: string; path: string }, text: string, scheme = 'file'): Monaco.editor.ITextModel {
  const uri = monaco.Uri.from({ scheme, path: `/${file.repoId}/${file.path}` });
  monaco.editor.getModel(uri)?.dispose();
  return monaco.editor.createModel(text, LANGUAGES[file.path.split('.').pop() ?? ''], uri);
}
