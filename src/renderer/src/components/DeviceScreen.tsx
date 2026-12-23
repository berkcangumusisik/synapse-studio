import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { DeviceInfo } from '@shared/recording';
import { useI18n } from '../i18n';
import { Icon } from './Icon';
import { DeviceRecorder } from './RecorderPanel';

/** Live screen of a real simulator/emulator. Android taps and swipes go to the device through adb. */
export function DeviceScreen({ device, onMark }: { device: DeviceInfo; /** Marks a place on the current picture; absent when no repository is known. */ onMark?: (picture: string) => void }) {
  const { t } = useI18n();
  const [frame, setFrame] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [pendingLocale, setPendingLocale] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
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
      <div className="toolbar" role="toolbar" aria-label={device.name}>
        <strong>{device.name}</strong>
        {onMark && (
          <button type="button" className="button button--primary button--small" disabled={!frame} onClick={() => frame && onMark(frame)}>
            <Icon name="edit" size={13} />
            {t('mark.title')}
          </button>
        )}
        <span className="hint">{device.os}</span>
        {device.interactive ? (
          <>
            <button type="button" className="button button--small" onClick={() => void api.input(device, { type: 'key', key: 'back' })}>
              {t('dev.back')}
            </button>
            <button type="button" className="button button--small" onClick={() => void api.input(device, { type: 'key', key: 'home' })}>
              {t('dev.home')}
            </button>
            <button type="button" className="button button--small" onClick={() => void api.input(device, { type: 'key', key: 'recents' })}>
              {t('dev.recents')}
            </button>
            <form
              className="memory-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (text) void api.input(device, { type: 'text', text }).then(() => setText(''));
              }}
            >
              <input className="input input--small" value={text} onChange={(e) => setText(e.target.value)} aria-label={t('dev.type')} placeholder={t('dev.type')} />
            </form>
          </>
        ) : (
          <>
            <span className="hint">{t('dev.iosInput')}</span>
            <button type="button" className="button button--small" onClick={() => void api.window(device.id)}>
              {t('rec.openSimulator')}
            </button>
          </>
        )}
        <label>
          <span>{t('preview.locale')}</span>
          <select value="" onChange={(e) => e.target.value && setPendingLocale(e.target.value)} aria-label={t('preview.locale')}>
            <option value="">—</option>
            <option value="tr-TR">tr-TR</option>
            <option value="en-US">en-US</option>
            <option value="de-DE">de-DE</option>
          </select>
        </label>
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
      <DeviceRecorder target={device} />
      {busy && <p className="working">{busy}</p>}
      <div className="device-screen__frame">
        {frame ? (
          <img
            ref={img}
            src={frame}
            alt={t('dev.screen', { name: device.name })}
            className={device.interactive ? 'device-screen__img device-screen__img--input' : 'device-screen__img'}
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
