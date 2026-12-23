import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PreviewSpec, VariantKey } from '@shared/preview';
import { DEVICES } from '@shared/preview';
import type { MessageKey } from '@shared/i18n';
import { formatNumber } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { PreviewPane } from './PreviewPane';
import { RecorderPanel } from './RecorderPanel';
import { DeviceScreen } from './DeviceScreen';
import { buildCommand, MobileStage, type BuildPrompt } from './MobileStage';
import type { MobileApp } from '@shared/mobile';
import type { OpenFile } from '../editor';
import { AppErrorsPanel, fixMessage } from './AppErrorsPanel';
import { MarkScreen, type MarkedScreen } from './MarkScreen';
import { savedRole } from './Composer';
import { coverPreviews } from '../previews';
import { Icon } from './Icon';
import type { DeviceInfo } from '@shared/recording';

type Source = { kind: 'server'; repoId: string } | { kind: 'prototype'; setId: string; key: VariantKey } | { kind: 'device'; id: string; /** Whose app is open on it. */ repoId?: string } | null;

export function PreviewView({ studio, onRunInTerminal, onOpenFile, onShowChat }: { studio: Studio; onRunInTerminal: (repoId: string, command: string) => void; onOpenFile: (file: OpenFile) => void; onShowChat: () => void }) {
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
  // Real simulators and emulators are listed as soon as the view opens.
  useEffect(() => {
    void refreshDevices().catch(() => setDevices([]));
  }, []);
  // A mobile project has no page for the browser: its own app is opened on a simulator or emulator instead.
  const [mobile, setMobile] = useState<{ repoId: string; app: MobileApp } | null>(null);
  const [prompt, setPrompt] = useState<BuildPrompt | null>(null);
  const [opening, setOpening] = useState(false);
  const lastSource = useRef<string | null>(null);
  const appRepoId = source?.kind === 'server' || source?.kind === 'device' ? (source.repoId ?? null) : null;
  const detectApp = async (id: string) => {
    const app = await window.synapse.request('mobile.detect', { repoId: id }).catch(() => null);
    setMobile(app ? { repoId: id, app } : null);
    return app;
  };
  const isMobile = mobile !== null && mobile.repoId === appRepoId;
  useEffect(() => {
    if (!appRepoId) return;
    void detectApp(appRepoId);
    // The bundler may be started or stopped outside Synapse too.
    const timer = isMobile ? setInterval(() => void detectApp(appRepoId), 4000) : undefined;
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appRepoId, isMobile, studio.servers[appRepoId ?? '']?.state]);
  // The project whose screen is shown: the app's own, or the server that was picked last.
  const lastServer = lastSource.current?.startsWith('server:') ? lastSource.current.slice(7) : studio.repos.length === 1 ? studio.repos[0]!.id : null;
  const editRepoId = source?.kind === 'prototype' ? null : (appRepoId ?? lastServer);
  const [marking, setMarking] = useState<{ picture: string; where: string; pane: string | null } | null>(null);
  useEffect(() => {
    // The native preview is drawn above the page; the frozen picture takes its place while marking.
    coverPreviews('mark', marking !== null);
    return () => coverPreviews('mark', false);
  }, [marking]);
  const closeMark = useCallback(() => setMarking(null), []);
  const sendMark = async (text: string, { image, region }: MarkedScreen): Promise<boolean> => {
    if (!marking || !editRepoId) return false;
    const element = marking.pane && region ? await window.synapse.preview.elementAt(marking.pane, region.x + region.w / 2, region.y + region.h / 2).catch(() => null) : null;
    const message = [text, t(region ? 'mark.noteRegion' : 'mark.noteScreen', { where: marking.where }), element && `${t('mark.element')}: ${element}`].filter(Boolean).join('\n\n');
    const chat = studio.selectedTask;
    // Small changes in a row belong together: go on in the open chat when it is free.
    const sent =
      chat?.mode.intent === 'chat' && chat.state === 'chat' && chat.repoIds.includes(editRepoId)
        ? await studio.sendChat(chat.id, message, image)
        : await studio.startChat(message, [editRepoId], 'ask', 'balanced', isMobile ? 'mobile' : savedRole(), image);
    if (sent) {
      setMarking(null);
      onShowChat();
    }
    return sent;
  };
  const watchErrors = (target: DeviceInfo, repoId: string) => studio.call('errors.watch', { repoId, device: { kind: target.kind, name: target.name } });
  /** Makes sure the project's bundler runs, then opens the app; asks to build it when it is not installed. */
  const openApp = async (target: DeviceInfo, repoId: string) => {
    setOpening(true);
    try {
      let app = await detectApp(repoId);
      if (!app) return;
      if (app.framework !== 'flutter' && !app.metro) {
        const repo = studio.repos.find((r) => r.id === repoId);
        if (!repo?.devCommand) throw new Error('no_metro');
        if (!(await studio.call('servers.start', { repoId }))) return;
        for (let i = 0; i < 60 && !app?.metro; i++) {
          await new Promise((r) => setTimeout(r, 1000));
          app = await detectApp(repoId);
        }
      }
      const result = await window.synapse.devices.runApp(target.id, repoId);
      if (result === 'no_metro') throw new Error('no_metro');
      if (result === 'opened') {
        setPrompt(null);
        // The app was just restarted, so no other debugger is connected to it now.
        await watchErrors(target, repoId);
        return;
      }
      const command = app && buildCommand(app, target);
      if (!command) throw new Error('launch_failed');
      setPrompt({ device: target, command });
      setSource({ kind: 'server', repoId });
    } finally {
      setOpening(false);
    }
  };
  const lastWebUrl = useRef<string | null>(null);
  useEffect(() => {
    if (url) lastWebUrl.current = url;
  }, [url]);
  /** Boots a simulator or emulator when needed, shows its live screen and opens the running dev server in it. */
  const pickRealDevice = async (id: string) => {
    const target = devices?.find((d) => d.id === id);
    if (!target) return;
    setDeviceError(null);
    try {
      let live = target;
      if (!target.running) {
        setBooting(id);
        await window.synapse.devices.boot(id, false);
        const list = await window.synapse.devices.list();
        setDevices(list);
        live = list.find((d) => (target.avd ? d.avd === target.avd : d.id === target.id) && d.running) ?? target;
      }
      const repoId = isMobile ? appRepoId! : undefined;
      setSource({ kind: 'device', id: live.id, repoId });
      if (repoId) return await openApp(live, repoId);
      const web = lastWebUrl.current;
      if (web && web.startsWith('http://')) await window.synapse.devices.openUrl(live.id, web);
    } catch (e) {
      const code = String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      setDeviceError(t(`dev.error.${code}` as MessageKey) === `dev.error.${code}` ? code : t(`dev.error.${code}` as MessageKey));
    } finally {
      setBooting(null);
    }
  };
  const [allDevices, setAllDevices] = useState(false);
  // Running devices first, then Android AVDs, then iPhones/iPads of the newest iOS; the rest on request.
  const newestIos = (devices ?? []).filter((d) => d.kind === 'ios').map((d) => d.os).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  // By default: running devices, Android AVDs, and one iPhone and one iPad of the newest iOS. The rest on request.
  const newestOf = (re: RegExp) => (devices ?? []).filter((d) => d.kind === 'ios' && d.os === newestIos && re.test(d.name)).sort((a, b) => a.name.length - b.name.length)[0]?.id;
  const picks = new Set([newestOf(/^iPhone/), newestOf(/^iPad/)]);
  const shownDevices = [...(devices ?? [])]
    .filter((d) => allDevices || d.running || d.kind === 'android' || picks.has(d.id))
    .sort((a, b) => Number(b.running) - Number(a.running) || (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'android' ? -1 : 1));

  const repoId = source?.kind === 'server' ? source.repoId : source?.kind === 'prototype' ? (studio.prototypes.find((p) => p.id === source.setId)?.repoId ?? null) : null;
  // Detect again when the repository's index changes: it is built in the background after connecting.
  const indexStamp = repoId ? JSON.stringify(studio.indexStatus[repoId] ?? null) : '';
  useEffect(() => {
    if (repoId) void studio.call('locales.detect', { repoId }).then((found) => setProjectLocales(found ?? []));
    else setProjectLocales([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoId, indexStamp]);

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

  // Default to the first repository's dev server so the setup card is right there.
  useEffect(() => {
    if (!source && studio.repos[0]) setSource({ kind: 'server', repoId: studio.repos[0].id });
  }, [source, studio.repos]);
  const sourceValue = source?.kind === 'server' ? `server:${source.repoId}` : source?.kind === 'prototype' ? `proto:${source.setId}:${source.key}` : lastSource.current;
  const deviceLabel = DEVICES.find((d) => d.id === device)?.label ?? device;
  const realDevice = source?.kind === 'device' ? devices?.find((d) => d.id === source.id) : undefined;
  const serverRepo = source?.kind === 'server' ? studio.repos.find((r) => r.id === source.repoId) : undefined;

  return (
    <div className="pv">
      <div className="pv__bar" role="toolbar" aria-label={t('preview.toolbar')}>
        <label className="pv__field" title={t('preview.sources')}>
          <Icon name={source?.kind === 'prototype' ? 'sparkle' : 'server'} size={14} />
          <span className="sr-only">{t('preview.sources')}</span>
          <select
            value={sourceValue ?? ''}
            onChange={(e) => {
              const [kind, a, b] = e.target.value.split(':');
              lastSource.current = e.target.value;
              if (kind === 'server') setSource({ kind: 'server', repoId: a! });
              else if (kind === 'proto') setSource({ kind: 'prototype', setId: a!, key: b as VariantKey });
            }}
          >
            {studio.repos.length === 0 && <option value="">{t('center.noRepos')}</option>}
            {studio.repos.length > 0 && (
              <optgroup label={t('preview.servers')}>
                {studio.repos.map((r) => (
                  <option key={r.id} value={`server:${r.id}`}>
                    {r.name}
                  </option>
                ))}
              </optgroup>
            )}
            {readyVariants.length > 0 && (
              <optgroup label={t('preview.prototypes')}>
                {readyVariants.map(({ set, v }) => (
                  <option key={`${set.id}:${v.key}`} value={`proto:${set.id}:${v.key}`}>
                    {v.key} · {set.brief.slice(0, 40)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <span className="pv__sep" />
        <DevicePicker
          devices={shownDevices}
          total={devices?.length ?? 0}
          showAll={() => setAllDevices(true)}
          current={source?.kind === 'device' ? devices?.find((d) => d.id === source.id) ?? null : null}
          preset={device}
          booting={booting}
          onPreset={(id) => {
            setDevice(id);
            if (source?.kind === 'device') setSource(source.repoId ? { kind: 'server', repoId: source.repoId } : null);
          }}
          onPick={(id) => void pickRealDevice(id)}
          onShutdown={async (id) => {
            await window.synapse.devices.shutdown(id);
            if (source?.kind === 'device' && source.id === id) setSource(source.repoId ? { kind: 'server', repoId: source.repoId } : null);
            await refreshDevices();
          }}
          onRefresh={() => void refreshDevices()}
        />
        {booting && (
          <span className="working">
            <span className="spinner" aria-hidden="true" />
            {t('dev.booting')}
          </span>
        )}
        {source?.kind === 'device' && isMobile && (
          <button type="button" className="button" disabled={opening || !realDevice} onClick={() => void pickRealDevice(source.id)}>
            <Icon name="refresh" size={14} />
            {opening ? t('mobile.opening') : t('mobile.reopen')}
          </button>
        )}
        {source?.kind !== 'device' && !isMobile && (
          <>
            <button type="button" className="icon-button" aria-pressed={landscape} onClick={() => setLandscape((l) => !l)} aria-label={landscape ? t('preview.landscape') : t('preview.portrait')} title={landscape ? t('preview.landscape') : t('preview.portrait')}>
              <Icon name="rotate" size={15} />
            </button>
            <label className="pv__field pv__field--compact" title={t('preview.theme')}>
              <Icon name="colorMode" size={14} />
              <span className="sr-only">{t('preview.theme')}</span>
              <select value={scheme} onChange={(e) => setScheme(e.target.value as 'light' | 'dark')}>
                <option value="light">{t('settings.theme.light')}</option>
                <option value="dark">{t('settings.theme.dark')}</option>
              </select>
            </label>
            <label className="pv__toggle" title={t('preview.compare')}>
              <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
              <Icon name="split" size={14} />
              <span className="sr-only">{t('preview.compare')}</span>
            </label>
            <button type="button" className="icon-button" disabled={!url} onClick={() => setReloadToken((n) => n + 1)} aria-label={t('preview.reload')} title={t('preview.reload')}>
              <Icon name="refresh" size={15} />
            </button>
          </>
        )}
        <span className="pv__spacer" />
        {serverRepo && !(isMobile && !studio.servers[serverRepo.id]) && studio.servers[serverRepo.id] && studio.servers[serverRepo.id]!.state !== 'stopped' && (
          <span className="pv__server">
            <span className={`status-dot status-dot--${studio.servers[serverRepo.id]!.state === 'running' ? 'ok' : 'error'}`} aria-hidden="true" />
            <span data-testid={`server-${serverRepo.id}`}>
              {t(`preview.state.${studio.servers[serverRepo.id]!.state}`)}
              {studio.servers[serverRepo.id]!.url ? ` · ${studio.servers[serverRepo.id]!.url}` : ''}
            </span>
            <button type="button" className="button button--small" onClick={() => void studio.call('servers.stop', { repoId: serverRepo.id })}>
              {t('preview.stop')}
            </button>
          </span>
        )}
        {url && source?.kind !== 'device' && !isMobile && <RecorderPanel paneIds={specs.map((_, i) => `preview-${i}`)} name={`${device}-${locales.slice(0, specs.length).join('-')}`} onArmedChange={setArmed} />}
      </div>
      {pending && (
        <div className="callout callout--warn pv__notice" role="alertdialog" aria-label={t('preview.restartTitle')}>
          <p>{t('preview.restartBody', { locale: pending.locale })}</p>
          <div className="actions">
            <button
              type="button"
              className="button button--primary button--small"
              onClick={() => {
                setLocales((prev) => prev.map((l, i) => (i === pending.index ? pending.locale : l)));
                setPending(null);
              }}
            >
              {t('preview.restartConfirm')}
            </button>
            <button type="button" className="button button--small" onClick={() => setPending(null)}>
              {t('preview.restartCancel')}
            </button>
          </div>
        </div>
      )}
      {saved && <p className="callout callout--ok pv__notice">{t('preview.saved', { path: saved })}</p>}
      {deviceError && <p className="callout callout--error pv__notice">{deviceError}</p>}
      <div className="pv__stage" title={marking ? undefined : t('preview.isolation')}>
        {/* Over the preview, not instead of it: the page keeps its state. */}
        {marking && <MarkScreen picture={marking.picture} onSend={sendMark} onClose={closeMark} />}
        {booting ? (
          <div className="pv__setup pv__booting" role="status">
            <span className="spinner pv__spinner" aria-hidden="true" />
            <h3>{devices?.find((d) => d.id === booting)?.name ?? ''}</h3>
            <p className="hint">{t('dev.booting')}</p>
          </div>
        ) : realDevice ? (
          isMobile ? (
            <div className="device-errors">
              <DeviceScreen device={realDevice} onMark={editRepoId ? (picture) => setMarking({ picture, where: realDevice.name, pane: null }) : undefined} />
              <AppErrorsPanel
                watch={studio.appErrors[mobile.repoId] ?? null}
                onWatch={mobile.app.framework === 'flutter' ? null : () => void watchErrors(realDevice, mobile.repoId)}
                onOpenFile={onOpenFile}
                onDismiss={(id) => void studio.call('errors.dismiss', { repoId: mobile.repoId, id })}
                onFix={(error) => {
                  onShowChat();
                  void studio.startChat(fixMessage(t, error, realDevice.name), [mobile.repoId], 'ask', 'balanced', 'mobile').then((started) => {
                    // If the same error happens again it comes back, so an error that stays away is fixed.
                    if (started) void studio.call('errors.dismiss', { repoId: mobile.repoId, id: error.id });
                  });
                }}
              />
            </div>
          ) : (
            <DeviceScreen device={realDevice} onMark={editRepoId ? (picture) => setMarking({ picture, where: realDevice.name, pane: null }) : undefined} />
          )
        ) : serverRepo && isMobile ? (
          <MobileStage
            app={mobile.app}
            repo={serverRepo}
            studio={studio}
            devices={shownDevices}
            total={devices?.length ?? 0}
            busy={opening}
            prompt={prompt}
            onShowAll={() => setAllDevices(true)}
            onRun={(id) => void pickRealDevice(id)}
            onBuild={(command) => {
              onRunInTerminal(serverRepo.id, command);
              setPrompt(null);
            }}
            onDismiss={() => setPrompt(null)}
          />
        ) : serverRepo && !url ? (
          <ServerItem key={serverRepo.id} studio={studio} repoId={serverRepo.id} />
        ) : !url ? (
          <p className="pv__empty">{source ? t('preview.notRunning') : t('preview.pick')}</p>
        ) : (
          <div className={`preview-grid ${compare ? 'preview-grid--two' : ''} ${armed ? 'preview-grid--armed' : ''}`}>
            {specs.map((spec, i) => (
              <figure key={i} className="preview-frame">
                <PreviewPane id={`preview-${i}`} spec={spec} reloadToken={reloadToken} label={t('preview.paneLabel', { locale: spec.locale })} />
                <figcaption className="pv__caption">
                  <span className="pv__device">{deviceLabel}</span>
                  <label className="pv__field pv__field--compact">
                    <Icon name="globe" size={13} />
                    <span className="sr-only">{t('preview.locale')}</span>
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
                  <span className="pv__spacer" />
                  {editRepoId && (
                    <button
                      type="button"
                      className="button button--small"
                      onClick={async () => {
                        const picture = await window.synapse.preview.capture(`preview-${i}`);
                        if (picture) setMarking({ picture, where: `${deviceLabel} · ${spec.locale}`, pane: `preview-${i}` });
                      }}
                    >
                      <Icon name="edit" size={13} />
                      {t('mark.title')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-button icon-button--small"
                    aria-label={t('preview.screenshot')}
                    title={t('preview.screenshot')}
                    onClick={async () => setSaved((await window.synapse.preview.screenshot(`preview-${i}`, `${device}-${locales[i]}`)) ?? null)}
                  >
                    <Icon name="camera" size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button icon-button--small"
                    aria-label={t('visual.baseline')}
                    title={t('visual.baseline')}
                    onClick={async () => {
                      await window.synapse.visual.baseline(`preview-${i}`, JSON.stringify([url, spec.device, spec.landscape, spec.locale, spec.colorScheme]));
                      setVisual((v) => ({ ...v, [i]: { text: t('visual.saved') } }));
                    }}
                  >
                    <Icon name="bookmark" size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button icon-button--small"
                    aria-label={t('visual.compare')}
                    title={t('visual.compare')}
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
                    <Icon name="diffIcon" size={14} />
                  </button>
                </figcaption>
                {visual[i] && (
                  <span className="pv__visual" data-testid={`visual-${i}`}>
                    {visual[i]!.text}
                  </span>
                )}
                {visual[i]?.image && <img className="visual-diff" src={visual[i]!.image!} alt={t('visual.diffImage')} />}
              </figure>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ServerItem({ studio, repoId }: { studio: Studio; repoId: string }) {
  const { t } = useI18n();
  const repo = studio.repos.find((r) => r.id === repoId)!;
  const status = studio.servers[repoId];
  const [command, setCommand] = useState(repo.devCommand ?? '');
  const starting = status?.state === 'starting';
  return (
    <form
      className="pv__setup"
      onSubmit={async (e) => {
        e.preventDefault();
        if (command.trim() !== (repo.devCommand ?? '')) await studio.call('repos.update', { id: repo.id, devCommand: command.trim() || null });
        await studio.call('servers.start', { repoId });
      }}
    >
      <Icon name="server" size={28} />
      <h3>{repo.name}</h3>
      <p className="hint">{t('preview.notRunning')}</p>
      <div className="pv__setupRow">
        <input
          className="input"
          value={command}
          aria-label={`${t('preview.devCommand')}: ${repo.name}`}
          placeholder={t('preview.devCommandPlaceholder')}
          onChange={(e) => setCommand(e.target.value)}
        />
        <button type="submit" className="button button--primary" disabled={!command.trim() || starting}>
          <Icon name="play" size={14} />
          {t('preview.start')}
        </button>
      </div>
      {status && status.state !== 'stopped' && (
        <span className="hint" data-testid={`server-${repoId}`}>
          {t(`preview.state.${status.state}`)}
        </span>
      )}
      {status?.state === 'stopped' && (
        <span className="hint" data-testid={`server-${repoId}`}>
          {t('preview.state.stopped')}
        </span>
      )}
    </form>
  );
}

/** Device menu: real simulators and emulators on this Mac first, then size emulation for the browser preview. */
function DevicePicker({
  devices,
  total,
  showAll,
  current,
  preset,
  booting,
  onPreset,
  onPick,
  onShutdown,
  onRefresh,
}: {
  devices: DeviceInfo[];
  total: number;
  showAll: () => void;
  current: DeviceInfo | null;
  preset: string;
  booting: string | null;
  onPreset: (id: string) => void;
  onPick: (id: string) => void;
  onShutdown: (id: string) => Promise<void>;
  onRefresh: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const size = DEVICES.find((d) => d.id === preset);
  return (
    <div className="dp" ref={root}>
      <button type="button" className="pv__field dp__trigger" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="deviceMobile" size={14} />
        <span className="sr-only">{t('preview.device')}: </span>
        <span className="dp__current">{current ? current.name : size?.label}</span>
        <span className={`dp__kind ${current ? 'dp__kind--real' : ''}`}>{current ? (current.kind === 'ios' ? 'Simulator' : 'Emulator') : t('preview.emulated')}</span>
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div className="dp__menu" role="dialog" aria-label={t('preview.sources')}>
          <div className="dp__head">
            <span>{t('rec.devices')}</span>
            <button type="button" className="icon-button icon-button--tiny" onClick={onRefresh} aria-label={t('agent.refresh')} title={t('agent.refresh')}>
              <Icon name="refresh" size={13} />
            </button>
          </div>
          {devices.length === 0 && <p className="dp__empty">{t('rec.noDevices')}</p>}
          <ul className="dp__list">
            {devices.map((d) => (
              <li key={d.id} className={`dp__row ${current?.id === d.id ? 'dp__row--current' : ''}`} data-testid={`device-${d.avd ?? d.id}`}>
                <button type="button" className="dp__pick" disabled={booting !== null} onClick={() => (onPick(d.id), setOpen(false))}>
                  <Icon name="deviceMobile" size={16} />
                  <span className="dp__name">
                    <span>{d.name}</span>
                    <span className="dp__meta">
                      <span className={`status-dot status-dot--${d.running ? 'ok' : 'off'}`} aria-hidden="true" />
                      {d.os} · {d.running ? t('dev.running').toLocaleLowerCase() : t('dev.off').toLocaleLowerCase()}
                    </span>
                  </span>
                </button>
                {!d.running && (
                  <button type="button" className="button button--small" disabled={booting !== null} onClick={() => (onPick(d.id), setOpen(false))}>
                    {booting === d.id ? t('dev.booting') : t('dev.boot')}
                  </button>
                )}
                {d.running && d.startedBySynapse && (
                  <button type="button" className="button button--small" onClick={() => void onShutdown(d.id)}>
                    {t('dev.shutdown')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {total > devices.length && (
            <button type="button" className="dp__more" onClick={showAll}>
              {t('dev.showAll', { count: total })}
            </button>
          )}
          <div className="dp__head dp__head--sep">
            <span>{t('preview.sizes')}</span>
          </div>
          <ul className="dp__list dp__list--sizes">
            {DEVICES.map((d) => (
              <li key={d.id}>
                <button type="button" className={`dp__size ${!current && preset === d.id ? 'dp__size--current' : ''}`} onClick={() => (onPreset(d.id), setOpen(false))}>
                  <span>{d.label}</span>
                  <span className="dp__meta">
                    {d.width}×{d.height}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
