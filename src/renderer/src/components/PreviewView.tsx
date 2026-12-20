import { useEffect, useMemo, useState } from 'react';
import type { PreviewSpec, VariantKey } from '@shared/preview';
import { DEVICES } from '@shared/preview';
import { formatNumber } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { PreviewPane } from './PreviewPane';
import { RecorderPanel } from './RecorderPanel';
import { DeviceScreen } from './DeviceScreen';
import type { DeviceInfo } from '@shared/recording';

type Source = { kind: 'server'; repoId: string } | { kind: 'prototype'; setId: string; key: VariantKey } | { kind: 'device'; id: string } | null;

export function PreviewView({ studio }: { studio: Studio }) {
  const { t, locale } = useI18n();
  const [source, setSource] = useState<Source>(null);
  const [device, setDevice] = useState('phone');
  const [landscape, setLandscape] = useState(false);
  const [scheme, setScheme] = useState<'light' | 'dark'>('light');
  const [locales, setLocales] = useState<string[]>(['tr', 'en']);
  const [projectLocales, setProjectLocales] = useState<string[]>([]);
  const [compare, setCompare] = useState(false);
  const [pending, setPending] = useState<{ index: number; locale: string } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [visual, setVisual] = useState<Record<number, { text: string; image?: string | null }>>({});
  const [armed, setArmed] = useState(false);
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
  const [booting, setBooting] = useState<string | null>(null);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const refreshDevices = async () => setDevices(await window.synapse.devices.list());
  const [allDevices, setAllDevices] = useState(false);
  // Running devices first, then Android AVDs, then iPhones/iPads of the newest iOS; the rest on request.
  const newestIos = (devices ?? []).filter((d) => d.kind === 'ios').map((d) => d.os).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  const shownDevices = [...(devices ?? [])]
    .filter((d) => allDevices || d.running || d.kind === 'android' || (d.os === newestIos && /iPhone|iPad/.test(d.name)))
    .sort((a, b) => Number(b.running) - Number(a.running) || (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'android' ? -1 : 1));

  const repoId = source?.kind === 'server' ? source.repoId : source?.kind === 'prototype' ? (studio.prototypes.find((p) => p.id === source.setId)?.repoId ?? null) : null;
  useEffect(() => {
    if (repoId) void studio.call('locales.detect', { repoId }).then((found) => setProjectLocales(found ?? []));
    else setProjectLocales([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoId]);

  const server = source?.kind === 'server' ? studio.servers[source.repoId] : undefined;
  useEffect(() => {
    if (source?.kind === 'server') setUrl(server?.state === 'running' ? server.url : null);
    else if (source?.kind === 'prototype')
      void window.synapse.request('prototypes.entry', { id: source.setId, key: source.key }).then((path) => setUrl(path ? encodeURI(`file://${path}`) : null));
    else setUrl(null);
  }, [source, server?.state, server?.url]);

  const localeOptions = useMemo(() => [...new Set([...projectLocales, 'tr', 'en'])], [projectLocales]);
  const specs: PreviewSpec[] = (compare ? [0, 1] : [0]).map((i) => ({ url: url ?? '', device, landscape, locale: locales[i] ?? 'en', colorScheme: scheme }));

  const readyVariants = studio.prototypes.flatMap((p) => p.variants.filter((v) => v.status === 'ready').map((v) => ({ set: p, v })));

  return (
    <div className="preview-view">
      <aside className="preview-view__sources" aria-label={t('preview.sources')}>
        <h3 className="panel__heading">{t('preview.servers')}</h3>
        {studio.repos.length === 0 && <p className="hint">{t('center.noRepos')}</p>}
        {studio.repos.map((repo) => (
          <ServerItem key={repo.id} studio={studio} repoId={repo.id} selected={source?.kind === 'server' && source.repoId === repo.id} onSelect={() => setSource({ kind: 'server', repoId: repo.id })} />
        ))}
        <h3 className="panel__heading">{t('preview.prototypes')}</h3>
        {readyVariants.length === 0 && <p className="hint">{t('preview.noPrototypes')}</p>}
        {readyVariants.map(({ set, v }) => (
          <button
            key={`${set.id}:${v.key}`}
            type="button"
            className="list__item list__button"
            aria-current={source?.kind === 'prototype' && source.setId === set.id && source.key === v.key ? 'true' : undefined}
            onClick={() => setSource({ kind: 'prototype', setId: set.id, key: v.key })}
          >
            <span className="list__title">
              {v.key} · {set.brief.slice(0, 40)}
            </span>
          </button>
        ))}
        <h3 className="panel__heading">
          {t('rec.devices')}
          <button type="button" className="button button--ghost button--small" onClick={() => void refreshDevices()}>
            {t('agent.refresh')}
          </button>
        </h3>
        {devices === null && <p className="hint">{t('rec.devicesHint')}</p>}
        {devices?.length === 0 && <p className="hint">{t('rec.noDevices')}</p>}
        {devices &&
          shownDevices.map((d) => (
            <div key={d.id} className={`repo ${source?.kind === 'device' && source.id === d.id ? 'repo--selected' : ''}`} data-testid={`device-${d.avd ?? d.id}`}>
              <button type="button" className="list__button list__title" disabled={!d.running} onClick={() => setSource({ kind: 'device', id: d.id })}>
                {d.kind === 'ios' ? '' : '🤖 '}
                {d.name}
              </button>
              <span className="hint">
                {d.os} · {d.running ? t('dev.running') : t('dev.off')}
              </span>
              <div className="memory__actions">
                {!d.running ? (
                  <button
                    type="button"
                    className="button button--small"
                    disabled={booting !== null}
                    onClick={async () => {
                      setBooting(d.id);
                      setDeviceError(null);
                      try {
                        await window.synapse.devices.boot(d.id, false);
                        const list = await window.synapse.devices.list();
                        setDevices(list);
                        const booted = list.find((x) => (d.avd ? x.avd === d.avd : x.id === d.id) && x.running);
                        if (booted) setSource({ kind: 'device', id: booted.id });
                      } catch (err) {
                        setDeviceError(String(err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
                      } finally {
                        setBooting(null);
                      }
                    }}
                  >
                    {booting === d.id ? t('dev.booting') : t('dev.boot')}
                  </button>
                ) : (
                  d.startedBySynapse && (
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={async () => {
                        await window.synapse.devices.shutdown(d.id);
                        if (source?.kind === 'device' && source.id === d.id) setSource(null);
                        await refreshDevices();
                      }}
                    >
                      {t('dev.shutdown')}
                    </button>
                  )
                )}
              </div>
            </div>
          ))}
        {devices && devices.length > shownDevices.length && (
          <button type="button" className="button button--ghost button--small" onClick={() => setAllDevices(true)}>
            {t('dev.showAll', { count: devices.length })}
          </button>
        )}
        {deviceError && <p className="problem">{deviceError}</p>}
        <p className="hint">{t('preview.isolation')}</p>
      </aside>

      <section className="preview-view__main">
        <div className="toolbar" role="toolbar" aria-label={t('preview.toolbar')} hidden={source?.kind === 'device'}>
          <label>
            <span>{t('preview.device')}</span>
            <select value={device} onChange={(e) => setDevice(e.target.value)}>
              {DEVICES.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label} ({d.width}×{d.height})
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="button button--small" aria-pressed={landscape} onClick={() => setLandscape((l) => !l)}>
            {landscape ? t('preview.landscape') : t('preview.portrait')}
          </button>
          <label>
            <span>{t('preview.theme')}</span>
            <select value={scheme} onChange={(e) => setScheme(e.target.value as 'light' | 'dark')}>
              <option value="light">{t('settings.theme.light')}</option>
              <option value="dark">{t('settings.theme.dark')}</option>
            </select>
          </label>
          <label className="toolbar__check">
            <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
            {t('preview.compare')}
          </label>
          <button type="button" className="button button--small" disabled={!url} onClick={() => setReloadToken((n) => n + 1)}>
            {t('preview.reload')}
          </button>
          {url && source?.kind !== 'device' && <RecorderPanel paneIds={specs.map((_, i) => `preview-${i}`)} name={`${device}-${locales.slice(0, specs.length).join('-')}`} onArmedChange={setArmed} />}
        </div>
        {pending && (
          <div className="callout callout--warn" role="alertdialog" aria-label={t('preview.restartTitle')}>
            <p>{t('preview.restartBody', { locale: pending.locale })}</p>
            <div className="actions">
              <button
                type="button"
                className="button button--primary"
                onClick={() => {
                  setLocales((prev) => prev.map((l, i) => (i === pending.index ? pending.locale : l)));
                  setPending(null);
                }}
              >
                {t('preview.restartConfirm')}
              </button>
              <button type="button" className="button" onClick={() => setPending(null)}>
                {t('preview.restartCancel')}
              </button>
            </div>
          </div>
        )}
        {saved && <p className="callout callout--ok">{t('preview.saved', { path: saved })}</p>}
        {source?.kind === 'device' && devices?.find((d) => d.id === source.id) ? (
          <DeviceScreen device={devices.find((d) => d.id === source.id)!} />
        ) : !url ? (
          <p className="empty empty--center">{source ? t('preview.notRunning') : t('preview.pick')}</p>
        ) : (
          <div className={`preview-grid ${compare ? 'preview-grid--two' : ''} ${armed ? 'preview-grid--armed' : ''}`}>
            {specs.map((spec, i) => (
              <figure key={i} className="preview-frame">
                <figcaption className="toolbar">
                  <label>
                    <span>{t('preview.locale')}</span>
                    <select
                      value={locales[i] ?? 'en'}
                      onChange={(e) => (url ? setPending({ index: i, locale: e.target.value }) : setLocales((prev) => prev.map((l, j) => (j === i ? e.target.value : l))))}
                    >
                      {localeOptions.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="button button--small"
                    onClick={async () => setSaved((await window.synapse.preview.screenshot(`preview-${i}`, `${device}-${locales[i]}`)) ?? null)}
                  >
                    {t('preview.screenshot')}
                  </button>
                  <button
                    type="button"
                    className="button button--small"
                    onClick={async () => {
                      await window.synapse.visual.baseline(`preview-${i}`, JSON.stringify([url, spec.device, spec.landscape, spec.locale, spec.colorScheme]));
                      setVisual((v) => ({ ...v, [i]: { text: t('visual.saved') } }));
                    }}
                  >
                    {t('visual.baseline')}
                  </button>
                  <button
                    type="button"
                    className="button button--small"
                    onClick={async () => {
                      const r = await window.synapse.visual.compare(`preview-${i}`, JSON.stringify([url, spec.device, spec.landscape, spec.locale, spec.colorScheme]));
                      setVisual((v) => ({
                        ...v,
                        // Below 0.5% is resampling noise from a slightly different panel size.
                        [i]: r.missing
                          ? { text: t('visual.noBaseline') }
                          : !r.sameSize
                            ? { text: t('visual.sizeChanged') }
                            : (r.percent ?? 0) < 0.5
                              ? { text: t('visual.same') }
                              : { text: t('visual.changed', { percent: formatNumber(r.percent ?? 0, locale) }), image: r.image },
                      }));
                    }}
                  >
                    {t('visual.compare')}
                  </button>
                  {visual[i] && (
                    <span className="hint" data-testid={`visual-${i}`}>
                      {visual[i]!.text}
                    </span>
                  )}
                </figcaption>
                {visual[i]?.image && <img className="visual-diff" src={visual[i]!.image!} alt={t('visual.diffImage')} />}
                <PreviewPane id={`preview-${i}`} spec={spec} reloadToken={reloadToken} label={t('preview.paneLabel', { locale: spec.locale })} />
              </figure>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ServerItem({ studio, repoId, selected, onSelect }: { studio: Studio; repoId: string; selected: boolean; onSelect: () => void }) {
  const { t } = useI18n();
  const repo = studio.repos.find((r) => r.id === repoId)!;
  const status = studio.servers[repoId];
  const [command, setCommand] = useState(repo.devCommand ?? '');
  const running = status?.state === 'running' || status?.state === 'starting';
  return (
    <div className={`repo ${selected ? 'repo--selected' : ''}`}>
      <button type="button" className="list__button list__title" onClick={onSelect} aria-current={selected ? 'true' : undefined}>
        {repo.name}
      </button>
      <input
        className="input input--small"
        value={command}
        aria-label={`${t('preview.devCommand')}: ${repo.name}`}
        placeholder={t('preview.devCommandPlaceholder')}
        onChange={(e) => setCommand(e.target.value)}
        onBlur={() => command.trim() !== (repo.devCommand ?? '') && void studio.call('repos.update', { id: repo.id, devCommand: command.trim() || null })}
      />
      <div className="memory__actions">
        <button
          type="button"
          className="button button--small"
          disabled={!command.trim()}
          onClick={async () => {
            onSelect();
            if (running) await studio.call('servers.stop', { repoId });
            else {
              if (command.trim() !== (repo.devCommand ?? '')) await studio.call('repos.update', { id: repo.id, devCommand: command.trim() || null });
              await studio.call('servers.start', { repoId });
            }
          }}
        >
          {running ? t('preview.stop') : t('preview.start')}
        </button>
        <span className="hint" data-testid={`server-${repoId}`}>
          {status ? t(`preview.state.${status.state}`) : t('preview.state.stopped')}
          {status?.url ? ` · ${status.url}` : ''}
        </span>
      </div>
    </div>
  );
}
