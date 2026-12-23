import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { DeviceInfo } from '@shared/recording';
import { useI18n } from '../i18n';
import { Icon } from './Icon';
import { usePopover } from '../popover';
import { useDeviceRecorder } from './RecorderPanel';

const LOCALES: Record<string, string> = { tr: 'tr-TR', en: 'en-US', de: 'de-DE' };
/** Android's own navigation signs. */
const NAV = [
  { key: 'back', label: 'dev.back', d: 'M9.5 2 2.5 6l7 4z' },
  { key: 'home', label: 'dev.home', d: 'M10.5 6a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0z' },
  { key: 'recents', label: 'dev.recents', d: 'M2 2h8v8H2z' },
] as const;

/** Live screen of a real simulator/emulator. Android taps and swipes go to the device through adb. */
export function DeviceScreen({ device, onMark }: { device: DeviceInfo; /** Marks a place on the current picture; absent when no repository is known. */ onMark?: (picture: string) => void }) {
  const { t } = useI18n();
  const [frame, setFrame] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [pendingLocale, setPendingLocale] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const recorder = useDeviceRecorder(device);
  const menu = usePopover();
  const img = useRef<HTMLImageElement>(null);
  const start = useRef<{ x: number; y: number; at: number } | null>(null);
  const api = window.synapse.devices;

  useEffect(() => {
    let alive = true;
    const loop = async () => {
      while (alive) {
        // Next frame only after the previous one arrived: as fast as the device tools allow, never piling up.
        const next = document.hidden ? null : await api.frame(device).catch(() => null);
        if (!alive) break;
        if (next) setFrame(next);
        await new Promise((r) => setTimeout(r, next ? 60 : 800));
      }
    };
    void loop();
    return () => {
      alive = false;
    };
  }, [device.id]);

  const toDevice = (e: PointerEvent<HTMLImageElement>) => {
    const el = img.current!;
    const r = el.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * el.naturalWidth, y: ((e.clientY - r.top) / r.height) * el.naturalHeight };
  };

  return (
    <div className="device-screen">
      <div className={`device-bar ${recorder.controls ? 'device-bar--rec' : ''}`} role="toolbar" aria-label={device.name}>
        {onMark && !recorder.controls && (
          <button type="button" className="button button--primary button--small" disabled={!frame} onClick={() => frame && onMark(frame)}>
            <Icon name="edit" size={13} />
            {t('mark.title')}
          </button>
        )}
        {recorder.controls}
        {device.interactive && (
          <>
            {NAV.map(({ key, label, d }) => (
              <button key={key} type="button" className="icon-button icon-button--small" aria-label={t(label)} title={t(label)} onClick={() => void api.input(device, { type: 'key', key })}>
                <svg width="13" height="13" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" aria-hidden="true">
                  <path d={d} />
                </svg>
              </button>
            ))}
            <form
              className="device-bar__type"
              onSubmit={(e) => {
                e.preventDefault();
                if (text) void api.input(device, { type: 'text', text }).then(() => setText(''));
              }}
            >
              <input className="input input--small" value={text} onChange={(e) => setText(e.target.value)} aria-label={t('dev.type')} placeholder={t('dev.type')} />
            </form>
          </>
        )}
        <div className="device-bar__more" ref={menu.root}>
          <button type="button" className="icon-button icon-button--small" aria-label={t('dev.more')} title={t('dev.more')} aria-haspopup="dialog" aria-expanded={menu.open} onClick={() => menu.setOpen((o) => !o)}>
            <Icon name="ellipsis" size={16} />
          </button>
          {menu.open && (
            <div className="dp__menu device-menu" role="dialog" aria-label={t('dev.more')}>
              <button type="button" className="device-menu__item" disabled={!recorder.idle} onClick={() => (menu.setOpen(false), void recorder.start())}>
                <Icon name="record" size={15} />
                <span>{t('dev.record')}</span>
              </button>
              {!device.interactive && (
                <button type="button" className="device-menu__item" onClick={() => (menu.setOpen(false), void api.window(device.id))}>
                  <Icon name="linkExternal" size={15} />
                  <span>
                    {t('rec.openSimulator')}
                    <small>{t('dev.iosInput')}</small>
                  </span>
                </button>
              )}
              <div className="device-menu__locale" role="group" aria-label={t('dev.locale')}>
                <Icon name="globe" size={15} />
                <span>{t('dev.locale')}</span>
                {['tr', 'en', 'de'].map((code) => (
                  <button key={code} type="button" className="button button--small" onClick={() => (menu.setOpen(false), setPendingLocale(LOCALES[code]!))} title={LOCALES[code]}>
                    {code.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {pendingLocale && (
        <div className="callout callout--warn" role="alertdialog" aria-label={t('preview.restartTitle')}>
          <p>{t('dev.localeRestart', { locale: pendingLocale })}</p>
          <div className="actions">
            <button
              type="button"
              className="button button--primary"
              onClick={() => {
                const locale = pendingLocale;
                setPendingLocale(null);
                setBusy(t('dev.applyingLocale'));
                void api.locale(device, locale).finally(() => setBusy(null));
              }}
            >
              {t('dev.applyLocale')}
            </button>
            <button type="button" className="button" onClick={() => setPendingLocale(null)}>
              {t('preview.restartCancel')}
            </button>
          </div>
        </div>
      )}
      {recorder.review}
      {busy && <p className="working">{busy}</p>}
      <div className="device-screen__frame">
        {frame ? (
          <img
            ref={img}
            src={frame}
            alt={t('dev.screen', { name: device.name })}
            className={device.interactive ? 'device-screen__img device-screen__img--input' : 'device-screen__img'}
            title={device.interactive ? undefined : t('dev.iosInput')}
            draggable={false}
            onPointerDown={(e) => {
              if (!device.interactive) return;
              const p = toDevice(e);
              start.current = { ...p, at: Date.now() };
            }}
            onPointerUp={(e) => {
              if (!device.interactive || !start.current) return;
              const p = toDevice(e);
              const s = start.current;
              start.current = null;
              const moved = Math.hypot(p.x - s.x, p.y - s.y);
              void api.input(device, moved < 12 ? { type: 'tap', x: p.x, y: p.y } : { type: 'swipe', x1: s.x, y1: s.y, x2: p.x, y2: p.y, ms: Math.max(80, Math.min(1500, Date.now() - s.at)) });
            }}
            data-testid="device-frame"
          />
        ) : (
          <span className="spinner" aria-hidden="true" />
        )}
      </div>
    </div>
  );
}
