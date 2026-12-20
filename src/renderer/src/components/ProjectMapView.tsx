import { useMemo, useState } from 'react';
import type { ProjectMap } from '@shared/project';
import { foldForSearch } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';

export function ProjectMapView({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const [repoId, setRepoId] = useState<string>('');
  const [map, setMap] = useState<ProjectMap | null>(null);
  const [query, setQuery] = useState('');
  const repo = studio.repos.find((r) => r.id === repoId) ?? studio.repos[0];
  const symbols = useMemo(() => {
    if (!map) return [];
    const q = foldForSearch(query);
    return map.symbols.filter((s) => !q || foldForSearch(`${s.name} ${s.file}`).includes(q)).slice(0, 80);
  }, [map, query]);
  if (!repo) return null;
  return (
    <section className="card" aria-labelledby="map-title">
      <h3 id="map-title">{t('map.title')}</h3>
      <div className="toolbar">
        <select value={repo.id} onChange={(e) => setRepoId(e.target.value)} aria-label={t('project.memory.repo')}>
          {studio.repos.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <button type="button" className="button button--small" onClick={async () => setMap((await studio.call('project.map', { repoId: repo.id })) ?? null)}>
          {t('map.build')}
        </button>
      </div>
      {map && (
        <>
          <p className="hint" data-testid="map-counts">
            {t('map.counts', { symbols: map.symbols.length, routes: map.routes.length, schemas: map.schemas.length, tests: map.tests.length, tokens: map.tokens.length, packages: map.packages.length })}
          </p>
          <DependencyGraph graph={map.graph} />
          <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('map.search')} aria-label={t('map.search')} />
          <ul className="l10n__issues">
            {symbols.map((s) => (
              <li key={`${s.file}:${s.line}:${s.name}`}>
                <span className="badge badge--neutral">{t(`map.kind.${s.kind}`)}</span>
                <code>{s.name}</code>
                <code className="hint">
                  {s.file}:{s.line}
                </code>
              </li>
            ))}
          </ul>
          {map.routes.length > 0 && (
            <details>
              <summary>{t('map.routes')}</summary>
              <ul className="mono-list">
                {map.routes.slice(0, 100).map((r, i) => (
                  <li key={i}>
                    <code>
                      {r.method ? `${r.method} ` : ''}
                      {r.path}
                    </code>{' '}
                    <span className="hint">{r.file}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {map.schemas.length > 0 && (
            <details>
              <summary>{t('map.schemas')}</summary>
              <ul className="mono-list">
                {map.schemas.slice(0, 100).map((s, i) => (
                  <li key={i}>
                    <code>{s.name}</code> <span className="hint">{s.kind} · {s.file}:{s.line}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

/** Layered import graph: files ordered by depth from files nothing imports. Plain SVG, no extra library. */
function DependencyGraph({ graph }: { graph: ProjectMap['graph'] }) {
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
    for (const [d, list] of columns) list.forEach((id, i) => pos.set(id, { x: 20 + d * 190, y: 20 + i * 26 }));
    const width = 40 + Math.max(0, ...[...columns.keys()]) * 190 + 170;
    const height = 40 + Math.max(1, ...[...columns.values()].map((l) => l.length)) * 26;
    return { pos, width, height };
  }, [graph]);
  if (graph.nodes.length === 0) return <p className="hint">{t('map.noGraph')}</p>;
  return (
    <div className="graph" role="img" aria-label={t('map.graph')}>
      <svg width={layout.width} height={layout.height}>
        {graph.edges.map(([a, b], i) => {
          const p = layout.pos.get(a)!;
          const q = layout.pos.get(b)!;
          return <line key={i} x1={p.x + 160} y1={p.y + 8} x2={q.x} y2={q.y + 8} className="graph__edge" />;
        })}
        {graph.nodes.map((n) => {
          const p = layout.pos.get(n.id)!;
          return (
            <g key={n.id} transform={`translate(${p.x},${p.y})`}>
              <title>{`${n.id} · in ${n.fanIn} · out ${n.fanOut}`}</title>
              <rect width={160} height={18} rx={4} className="graph__node" />
              <text x={6} y={13} className="graph__label">
                {n.id.split('/').pop()}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
