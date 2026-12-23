import { createHighlighterCore, type HighlighterCore } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';

// VS Code's own Dark+ and Light+ themes through Shiki, with the JavaScript regex engine (no WASM, no network).
// Languages load on first use, so opening the app stays fast.

const LANGS: Record<string, () => Promise<unknown>> = {
  ts: () => import('shiki/langs/typescript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  js: () => import('shiki/langs/javascript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  md: () => import('shiki/langs/markdown.mjs'),
  py: () => import('shiki/langs/python.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  rs: () => import('shiki/langs/rust.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  kt: () => import('shiki/langs/kotlin.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  sh: () => import('shiki/langs/shellscript.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
};
const ALIAS: Record<string, string> = { mjs: 'js', cjs: 'js', mts: 'ts', cts: 'ts', yml: 'yaml', bash: 'sh', zsh: 'sh', htm: 'html', markdown: 'md', jsonc: 'json' };
const NAMES: Record<string, string> = { ts: 'typescript', js: 'javascript', md: 'markdown', py: 'python', rs: 'rust', kt: 'kotlin', sh: 'shellscript' };

let core: Promise<HighlighterCore> | null = null;
const loaded = new Set<string>();

function highlighter(): Promise<HighlighterCore> {
  core ??= createHighlighterCore({
    themes: [import('shiki/themes/dark-plus.mjs'), import('shiki/themes/light-plus.mjs')],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  });
  return core;
}

/** The shared highlighter with every language loaded, for the editor. .tsx covers plain TypeScript too. */
export async function allLanguages(): Promise<HighlighterCore> {
  const hl = await highlighter();
  await Promise.all(
    Object.keys(LANGS)
      .filter((key) => !loaded.has(key))
      .map(async (key) => {
        await hl.loadLanguage((await LANGS[key]!()) as never);
        loaded.add(key);
      }),
  );
  return hl;
}

export function languageFor(path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const key = ALIAS[ext] ?? ext;
  return LANGS[key] ? key : null;
}

export interface Token {
  content: string;
  color?: string;
  fontStyle?: number;
}

/** Tokenized lines in VS Code colours, or null when the language is unknown. */
export async function highlight(code: string, path: string, dark: boolean): Promise<Token[][] | null> {
  const key = languageFor(path);
  if (!key) return null;
  const hl = await highlighter();
  if (!loaded.has(key)) {
    await hl.loadLanguage((await LANGS[key]!()) as never);
    loaded.add(key);
  }
  return hl.codeToTokensBase(code, { lang: NAMES[key] ?? key, theme: dark ? 'dark-plus' : 'light-plus' }) as Token[][];
}
