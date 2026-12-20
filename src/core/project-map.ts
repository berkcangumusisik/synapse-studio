// Project map from source text: symbols, components, routes, schemas, tests, design tokens, packages and a
// relative-import graph. Pattern based (no language servers), so it works for unknown stacks too; precise
// symbol resolution through Tree-sitter or LSP can replace these extractors later without changing the shape.
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import type { ProjectMap } from '@shared/project';

const CODE = /\.(m?[jt]sx?|vue|svelte|py|rb|go|rs|kt|swift|dart|java|cs|php)$/;
const SKIP = /(^|\/)(node_modules|dist|build|out|vendor|\.next|coverage|Pods)\//;

export function buildProjectMap(repoPath: string, files: string[]): ProjectMap {
  const map: ProjectMap = { symbols: [], routes: [], schemas: [], tests: [], tokens: [], packages: [], graph: { nodes: [], edges: [] } };
  const fileSet = new Set(files);
  const edges: [string, string][] = [];

  const read = (path: string) => {
    try {
      if (statSync(join(repoPath, path)).size > 512 * 1024) return null;
      return readFileSync(join(repoPath, path), 'utf8');
    } catch {
      return null;
    }
  };

  for (const path of files) {
    if (SKIP.test(path)) continue;
    if (/(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[^.]+$|_test\.(go|py)$|Tests?\.(swift|kt|java)$/.test(path)) map.tests.push(path);
    if (/(^|\/)(pages|app)\/.*\.(tsx|jsx|ts|js)$/.test(path) && !/(^|\/)_/.test(path)) {
      const route = path.replace(/^.*?(?:^|\/)(?:pages|app)\//, '/').replace(/\/(page|route|index)\.(tsx|jsx|ts|js)$/, '').replace(/\.(tsx|jsx|ts|js)$/, '') || '/';
      if (/(pages|app)\//.test(path)) map.routes.push({ path: route || '/', file: path, kind: 'file' });
    }
    if (/package\.json$/.test(path) && !SKIP.test(path)) {
      const text = read(path);
      if (text) {
        try {
          const pkg = JSON.parse(text) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
          for (const [name, version] of Object.entries(pkg.dependencies ?? {})) map.packages.push({ name, version, dev: false, file: path });
          for (const [name, version] of Object.entries(pkg.devDependencies ?? {})) map.packages.push({ name, version, dev: true, file: path });
        } catch {
          /* ignore */
        }
      }
    }
    const isCss = /\.(css|scss|less)$/.test(path);
    const isSchema = /\.(prisma|sql|graphql|gql)$/.test(path) || /(openapi|swagger)\.(ya?ml|json)$/.test(path);
    if (!CODE.test(path) && !isCss && !isSchema) continue;
    const text = read(path);
    if (!text) continue;
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      const at = { file: path, line: i + 1 };
      let m: RegExpExecArray | null;
      if (isCss) {
        for (const t of line.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) map.tokens.push({ name: t[1]!, value: t[2]!.trim().slice(0, 60), ...at });
        return;
      }
      if (isSchema) {
        if ((m = /^\s*model\s+(\w+)\s*\{/.exec(line))) map.schemas.push({ name: m[1]!, kind: 'prisma', ...at });
        if ((m = /create\s+table\s+(?:if\s+not\s+exists\s+)?["`]?(\w+)/i.exec(line))) map.schemas.push({ name: m[1]!, kind: 'sql', ...at });
        if ((m = /^\s*type\s+(\w+)\s*(?:implements\s+\w+\s*)?\{/.exec(line))) map.schemas.push({ name: m[1]!, kind: 'graphql', ...at });
        if ((m = /^\s{2}(\/[\w/{}.-]*):\s*$/.exec(line))) map.routes.push({ path: m[1]!, kind: 'openapi', file: path });
        return;
      }
      if ((m = /^\s*export\s+(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/.exec(line)) || (m = /^\s*export\s+const\s+([A-Za-z_$][\w$]*)\s*[:=]/.exec(line)))
        map.symbols.push({ name: m[1]!, kind: /^[A-Z]/.test(m[1]!) && /\.(tsx|jsx)$/.test(path) ? 'component' : 'function', ...at });
      else if ((m = /^\s*export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(line))) map.symbols.push({ name: m[1]!, kind: 'class', ...at });
      else if ((m = /^\s*export\s+(?:interface|type)\s+([A-Za-z_$][\w$]*)/.exec(line))) map.schemas.push({ name: m[1]!, kind: 'type', ...at });
      else if ((m = /^\s*(?:def|class)\s+(\w+)/.exec(line)) && /\.py$/.test(path)) map.symbols.push({ name: m[1]!, kind: line.trim().startsWith('class') ? 'class' : 'function', ...at });
      else if ((m = /^\s*(?:pub\s+)?fn\s+(\w+)/.exec(line)) && /\.rs$/.test(path)) map.symbols.push({ name: m[1]!, kind: 'function', ...at });
      else if ((m = /^\s*func\s+(?:\([^)]*\)\s*)?(\w+)/.exec(line)) && /\.(go|swift)$/.test(path)) map.symbols.push({ name: m[1]!, kind: 'function', ...at });
      if ((m = /\b(?:app|router|server)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/.exec(line))) map.routes.push({ path: m[2]!, method: m[1]!.toUpperCase(), kind: 'http', file: path });
      if ((m = /<Route\b[^>]*\bpath=["']([^"']+)["']/.exec(line)) || (m = /\bpath:\s*['"](\/[^'"]*)['"]/.exec(line))) map.routes.push({ path: m[1]!, kind: 'ui', file: path });
      if ((m = /^\s*(?:export\s+)?const\s+(\w+)\s*=\s*z\.object\(/.exec(line))) map.schemas.push({ name: m[1]!, kind: 'zod', ...at });
      for (const imp of line.matchAll(/(?:import|export)\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]|require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
        const spec = imp[1] ?? imp[2] ?? imp[3]!;
        const base = normalize(join(dirname(path), spec));
        const target = [base, ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue', '.svelte', '/index.ts', '/index.tsx', '/index.js'].map((e) => base + e)].find((p) => fileSet.has(p));
        if (target && target !== path) edges.push([path, target]);
      }
    });
  }

  const degree = new Map<string, { in: number; out: number }>();
  const unique = [...new Set(edges.map((e) => e.join('\u0000')))].map((k) => k.split('\u0000') as [string, string]);
  for (const [a, b] of unique) {
    degree.set(a, { in: degree.get(a)?.in ?? 0, out: (degree.get(a)?.out ?? 0) + 1 });
    degree.set(b, { in: (degree.get(b)?.in ?? 0) + 1, out: degree.get(b)?.out ?? 0 });
  }
  // Keep the graph readable: the 80 most connected files and the edges between them.
  const top = [...degree.entries()].sort((x, y) => y[1].in + y[1].out - (x[1].in + x[1].out)).slice(0, 80);
  const keep = new Set(top.map(([f]) => f));
  map.graph = { nodes: top.map(([id, d]) => ({ id, fanIn: d.in, fanOut: d.out })), edges: unique.filter(([a, b]) => keep.has(a) && keep.has(b)) };
  map.symbols = map.symbols.slice(0, 3000);
  map.tokens = map.tokens.slice(0, 1000);
  return map;
}
