// VS Code's own editor (Monaco), loaded on first use. Colours come from the same Shiki Dark+/Light+ themes as
// the rest of the app; workers are bundled files, so nothing is fetched from the network.
import type * as Monaco from 'monaco-editor';
import { allLanguages } from './highlight';

export type MonacoApi = typeof Monaco;
let ready: Promise<MonacoApi> | null = null;
let current: MonacoApi | null = null;
let convert: ((name: string) => Monaco.editor.IStandaloneThemeData) | null = null;

export function loadMonaco(): Promise<MonacoApi> {
  return (ready ??= start());
}

async function start(): Promise<MonacoApi> {
  const [monaco, { shikiToMonaco, textmateThemeToMonacoTheme }, highlighter, editorWorker, tsWorker, jsonWorker, cssWorker, htmlWorker] = await Promise.all([
    import('monaco-editor'),
    import('@shikijs/monaco'),
    allLanguages(),
    import('monaco-editor/editor/editor.worker.js?worker'),
    import('monaco-editor/language/typescript/ts.worker.js?worker'),
    import('monaco-editor/language/json/json.worker.js?worker'),
    import('monaco-editor/language/css/css.worker.js?worker'),
    import('monaco-editor/language/html/html.worker.js?worker'),
  ]);
  const workers: Record<string, new () => Worker> = {
    typescript: tsWorker.default,
    javascript: tsWorker.default,
    json: jsonWorker.default,
    css: cssWorker.default,
    scss: cssWorker.default,
    less: cssWorker.default,
    html: htmlWorker.default,
  };
  self.MonacoEnvironment = { getWorker: (_id, label) => new (workers[label] ?? editorWorker.default)() };

  for (const defaults of [monaco.typescript.typescriptDefaults, monaco.typescript.javascriptDefaults]) {
    // One file is open at a time without its project's packages, so only syntax can be judged fairly.
    defaults.setDiagnosticsOptions({ noSemanticValidation: true, noSuggestionDiagnostics: true });
    defaults.setCompilerOptions({ ...defaults.getCompilerOptions(), jsx: monaco.typescript.JsxEmit.Preserve, allowNonTsExtensions: true, allowJs: true });
  }
  shikiToMonaco(highlighter as never, monaco as never);
  convert = (name) => textmateThemeToMonacoTheme(highlighter.getTheme(name)) as Monaco.editor.IStandaloneThemeData;
  current = monaco;
  applyMonacoTheme();
  new MutationObserver(applyMonacoTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-variant'] });
  return monaco;
}

/** VS Code's token colours on the surface colours of the chosen palette. */
function applyMonacoTheme(): void {
  if (!current || !convert) return;
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const name = root.dataset.theme === 'light' ? 'light-plus' : 'dark-plus';
  const color = (variable: string) => toHex(css.getPropertyValue(variable));
  const surface = color('--bg');
  const theme = convert(name);
  current.editor.defineTheme(name, {
    ...theme,
    colors: {
      ...theme.colors,
      'editor.background': surface,
      'editorGutter.background': surface,
      'minimap.background': surface,
      'editorStickyScroll.background': surface,
      'editor.lineHighlightBackground': color('--bg-hover'),
      'editor.lineHighlightBorder': '#00000000',
      'editorLineNumber.foreground': color('--text-faint'),
      'editorLineNumber.activeForeground': color('--text'),
      'editorWidget.background': color('--bg-raised'),
      'editorWidget.border': color('--border-strong'),
      'editorSuggestWidget.background': color('--bg-raised'),
      'editorSuggestWidget.selectedBackground': color('--bg-active'),
      'editorHoverWidget.background': color('--bg-raised'),
      'input.background': color('--bg-input'),
      'menu.background': color('--bg-raised'),
      'menu.foreground': color('--text'),
      'scrollbarSlider.background': `${color('--text-faint')}40`,
      'scrollbarSlider.hoverBackground': `${color('--text-faint')}80`,
      'scrollbarSlider.activeBackground': `${color('--text-faint')}a0`,
    },
  });
  current.editor.setTheme(name);
}

/** Monaco accepts hex colours only; the page may use any CSS form. */
function toHex(value: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = value.trim() || '#000';
  ctx.fillRect(0, 0, 1, 1);
  return `#${[...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

/** Settings shared by the editor and the review diff. */
export const EDITOR_OPTIONS: Monaco.editor.IEditorOptions & Monaco.editor.IGlobalEditorOptions = {
  automaticLayout: true,
  fontFamily: "'JetBrains Mono Variable', ui-monospace, Menlo, monospace",
  fontSize: 13,
  lineHeight: 20,
  fontLigatures: false,
  smoothScrolling: true,
  cursorBlinking: 'smooth',
  cursorSmoothCaretAnimation: 'on',
  padding: { top: 10, bottom: 10 },
  scrollBeyondLastLine: false,
  bracketPairColorization: { enabled: true },
  guides: { indentation: true, bracketPairs: 'active' },
  minimap: { enabled: true, renderCharacters: false, showSlider: 'mouseover' },
  overviewRulerBorder: false,
  renderLineHighlight: 'line',
  stickyScroll: { enabled: true },
  scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
  // Links in code are text: the app never opens web pages.
  links: false,
  fixedOverflowWidgets: true,
};
