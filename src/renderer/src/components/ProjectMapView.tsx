import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ProjectMap } from '@shared/project';
import { foldForSearch, formatNumber, type MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { OpenFile } from '../editor';
import type { Studio } from '../studio';
import { Icon } from './Icon';
import { Page } from './Page';

export function ProjectMapView({ studio, onOpenFile }: { studio: Studio; onOpenFile: (file: OpenFile) => void }) {
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const [repoId, setRepoId] = useState<string>('');
  const [map, setMap] = useState<ProjectMap | null>(null);
  const [query, setQuery] = useState('');
  const repo = studio.repos.find((r) => r.id === repoId) ?? studio.repos[0];
  const symbols = useMemo(() => {
    if (!map) return [];
    const q = foldForSearch(query);
    return map.symbols.filter((s) => !q || foldForSearch(`${s.name} ${s.file}`).includes(q)).slice(0, 80);
  }, [map, query]);
  const id = repo?.id;
  const { call } = studio;
  const load = useCallback(async () => {
    if (!id) return;
    setBusy(true);
    setMap((await call('project.map', { repoId: id })) ?? null);
    setBusy(false);
    // `call` is recreated on every render; the repository is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => void load(), [load]);
  if (!repo) return null;
  const open = (file: string, line?: number) => onOpenFile({ repoId: repo.id, path: file, line });
  const tiles = map
    ? ([
        ['symbols', map.symbols.length],
        ['routes', map.routes.length],
        ['schemas', map.schemas.length],
        ['tests', map.tests.length],
        ['tokens', map.tokens.length],
        ['packages', map.packages.length],
      ] as const)
    : [];
  return (
    <Page
      wide
      title={t('map.title')}
      body={t('map.body')}
      actions={
        <>
          {studio.repos.length > 1 && (
            <select value={repo.id} onChange={(e) => setRepoId(e.target.value)} aria-label={t('project.memory.repo')}>
              {studio.repos.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="icon-button" onClick={() => void load()} disabled={busy} aria-label={t('map.build')} title={t('map.build')}>
            <Icon name="refresh" size={15} />
          </button>
        </>
      }
    >
      {!map && busy && <p className="hint">{t('agent.checking')}</p>}
      {map && (
        <>
          <dl className="tiles" data-testid="map-counts">
            {tiles.map(([key, n]) => (
              <div key={key} className="tile">
                <dd>{formatNumber(n, locale)}</dd>
                <dt>{t(`map.tile.${key}` as MessageKey)}</dt>
              </div>
            ))}
          </dl>
          <h3 className="page__section">{t('map.graph')}</h3>
          <DependencyGraph graph={map.graph} onOpen={open} />
          <h3 className="page__section">{t('map.tile.symbols')}</h3>
          <input className="input page__filter" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('map.search')} aria-label={t('map.search')} />
          <ul className="rows">
            {symbols.map((s) => (
              <li key={`${s.file}:${s.line}:${s.name}`}>
                <button type="button" onClick={() => open(s.file, s.line)}>
                  <span className={`kind kind--${s.kind}`}>{t(`map.kind.${s.kind}`)}</span>
                  <code>{s.name}</code>
                  <span className="rows__path">
                    {s.file}:{s.line}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {map.routes.length > 0 && (
            <>
              <h3 className="page__section">{t('map.routes')}</h3>
              <ul className="rows">
                {map.routes.slice(0, 100).map((r, i) => (
                  <li key={i}>
                    <button type="button" onClick={() => open(r.file)}>
                      <span className="kind">{r.method ?? '—'}</span>
                      <code>{r.path}</code>
                      <span className="rows__path">{r.file}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {map.schemas.length > 0 && (
            <>
              <h3 className="page__section">{t('map.schemas')}</h3>
              <ul className="rows">
                {map.schemas.slice(0, 100).map((s, i) => (
                  <li key={i}>
                    <button type="button" onClick={() => open(s.file, s.line)}>
                      <span className="kind">{s.kind}</span>
                      <code>{s.name}</code>
                      <span className="rows__path">
                        {s.file}:{s.line}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Page>
  );
}

/** Layered import graph: files ordered by depth from files nothing imports. Plain SVG, no extra library. */
function DependencyGraph({ graph, onOpen }: { graph: ProjectMap['graph']; onOpen: (file: string) => void }) {
  const { t } = useI18n();
  const layout = useMemo(() => {
    const ids = graph.nodes.map((n) => n.id);
    const out = new Map(ids.map((id) => [id, [] as string[]]));
    for (const [a, b] of graph.edges) out.get(a)?.push(b);
    const depth = new Map<string, number>();
    const roots = graph.nodes.filter((n) => !graph.edges.some(([, b]) => b === n.id)).map((n) => n.id);
    const queue = (roots.length ? roots : ids.slice(0, 1)).map((id) => [id, 0] as [string, number]);
    while (queue.length) {
      const [id, d] = queue.shift()!;
      if ((depth.get(id) ?? -1) >= d || d > 12) continue;
      depth.set(id, d);
      for (const next of out.get(id) ?? []) queue.push([next, d + 1]);
    }
    for (const id of ids) if (!depth.has(id)) depth.set(id, 0);
    const columns = new Map<number, string[]>();
    for (const [id, d] of depth) columns.set(d, [...(columns.get(d) ?? []), id]);
    const pos = new Map<string, { x: number; y: number }>();
    for (const [d, list] of columns) list.forEach((id, i) => pos.set(id, { x: 20 + d * 190, y: 20 + i * 32 }));
    const width = 40 + Math.max(0, ...[...columns.keys()]) * 190 + 170;
    const height = 40 + Math.max(1, ...[...columns.values()].map((l) => l.length)) * 32;
    return { pos, width, height };
  }, [graph]);
  if (graph.nodes.length === 0) return <p className="hint">{t('map.noGraph')}</p>;
  return (
    <div className="graph" role="img" aria-label={t('map.graph')}>
      <svg width={layout.width} height={layout.height}>
        {graph.edges.map(([a, b], i) => {
          const p = layout.pos.get(a)!;
          const q = layout.pos.get(b)!;
          const [x1, y1, x2, y2] = [p.x + 160, p.y + 11, q.x, q.y + 11];
          return <path key={i} d={`M${x1} ${y1} C${x1 + 24} ${y1} ${x2 - 24} ${y2} ${x2} ${y2}`} className="graph__edge" />;
        })}
        {graph.nodes.map((n) => {
          const p = layout.pos.get(n.id)!;
          return (
            <g key={n.id} className="graph__item" transform={`translate(${p.x},${p.y})`} onClick={() => onOpen(n.id)}>
              <title>{`${n.id} · in ${n.fanIn} · out ${n.fanOut}`}</title>
              <rect width={160} height={22} rx={6} className="graph__node" />
              <text x={9} y={15} className="graph__label">
                {n.id.split('/').pop()}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
