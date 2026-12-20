import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { buildProjectMap } from '../../src/core/project-map';

it('maps symbols, components, routes, schemas, tests, tokens, packages and imports', () => {
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ dependencies: { react: '^19' }, devDependencies: { vitest: '^5' } }),
    'src/App.tsx': "import { List } from './List';\nimport { api } from './api';\nexport function App() { return <List />; }\n<Route path=\"/events\" />\n",
    'src/List.tsx': "import { api } from './api';\nexport const List = () => null;\n",
    'src/api.ts': "export async function fetchEvents() {}\nexport interface Event { id: string }\nexport const EventSchema = z.object({});\nrouter.get('/api/events', h);\n",
    'src/List.test.tsx': 'test("x", () => {});\n',
    'src/theme.css': ':root { --color-accent: #3b5bdb; }\n',
    'prisma/schema.prisma': 'model Event {\n  id String @id\n}\n',
    'app/events/[id]/page.tsx': 'export default function Page() {}\n',
  };
  const dir = mkdtempSync(join(tmpdir(), 'synapse-map-'));
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  const map = buildProjectMap(dir, Object.keys(files));
  expect(map.symbols.map((s) => `${s.kind}:${s.name}`)).toEqual(expect.arrayContaining(['component:App', 'component:List', 'function:fetchEvents', 'component:Page']));
  expect(map.routes.map((r) => `${r.kind}:${r.method ?? ''}${r.path}`)).toEqual(expect.arrayContaining(['ui:/events', 'http:GET/api/events', 'file:/events/[id]']));
  expect(map.schemas.map((s) => `${s.kind}:${s.name}`)).toEqual(expect.arrayContaining(['type:Event', 'zod:EventSchema', 'prisma:Event']));
  expect(map.tests).toEqual(['src/List.test.tsx']);
  expect(map.tokens[0]).toMatchObject({ name: '--color-accent', value: '#3b5bdb' });
  expect(map.packages.map((p) => `${p.name}:${p.dev}`)).toEqual(['react:false', 'vitest:true']);
  expect(map.graph.edges.sort()).toEqual([['src/App.tsx', 'src/List.tsx'], ['src/App.tsx', 'src/api.ts'], ['src/List.tsx', 'src/api.ts']]);
  expect(map.graph.nodes.find((n) => n.id === 'src/api.ts')).toMatchObject({ fanIn: 2, fanOut: 0 });
  rmSync(dir, { recursive: true, force: true });
});
