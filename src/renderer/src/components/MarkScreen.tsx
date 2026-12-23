import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useI18n } from '../i18n';
import { Icon } from './Icon';

/** A marked area, 0–1 across the picture. */
export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface MarkedScreen {
  /** The picture with the mark drawn on it, as a JPEG data URL. */
  image: string;
  region: Region | null;
}

const MAX_SIDE = 1400;
const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** Draws the mark into the picture, so what is sent is exactly what the user saw. */
export async function drawMark(source: string, region: Region | null): Promise<string> {
  const img = new Image();
  img.src = source;
  await img.decode();
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  if (region) {
    const line = Math.max(3, Math.round(canvas.width / 160));
    ctx.lineWidth = line;
    ctx.strokeStyle = '#ff2d55';
    ctx.strokeRect(region.x * canvas.width, region.y * canvas.height, region.w * canvas.width, region.h * canvas.height);
  }
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** The frozen screen: mark a place, say what should change there, send. */
export function MarkScreen({ picture, onSend, onClose }: { picture: string; onSend: (text: string, marked: MarkedScreen) => Promise<boolean>; onClose: () => void }) {
  const { t } = useI18n();
  const [region, setRegion] = useState<Region | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    // Esc leaves marking; it must not stop a chat that is answering meanwhile.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return; // a dialog on top closes first
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const at = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    const sent = await onSend(text.trim(), { image: await drawMark(picture, region), region }).catch(() => false);
    if (!sent) setSending(false);
  };

  return (
    <section className="mark" aria-label={t('mark.title')}>
      <div className="mark__screen">
        <div
          className="mark__picture"
          data-testid="mark-picture"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = at(e);
            setRegion(null);
          }}
          onPointerMove={(e) => {
            const s = start.current;
            if (!s) return;
            const p = at(e);
            setRegion({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
          }}
          onPointerUp={(e) => {
            const s = start.current;
            start.current = null;
            if (!s) return;
            const p = at(e);
            // A click marks a small area around the point.
            if (Math.abs(p.x - s.x) < 0.02 && Math.abs(p.y - s.y) < 0.015) {
              const w = 0.24;
              const h = 0.07;
              setRegion({ x: clamp(Math.min(p.x - w / 2, 1 - w)), y: clamp(Math.min(p.y - h / 2, 1 - h)), w, h });
            }
            input.current?.focus();
          }}
        >
          <img src={picture} alt={t('mark.picture')} draggable={false} />
          {region && <span className="mark__region" style={{ left: `${region.x * 100}%`, top: `${region.y * 100}%`, width: `${region.w * 100}%`, height: `${region.h * 100}%` }} />}
        </div>
      </div>
      <form
        className="mark__side"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <h3>{t('mark.title')}</h3>
        <p className="hint">{t(region ? 'mark.marked' : 'mark.hint')}</p>
        <textarea
          ref={input}
          autoFocus
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void send();
          }}
          placeholder={t('mark.placeholder')}
          aria-label={t('mark.request')}
        />
        <div className="mark__buttons">
          <button type="submit" className="button button--primary" disabled={!text.trim() || sending}>
            <Icon name="arrowUp" size={14} />
            {t('ask.send')}
          </button>
          <button type="button" className="button" onClick={onClose}>
            {t('editor.cancel')}
          </button>
        </div>
        <p className="hint">{t('mark.privacy')}</p>
      </form>
    </section>
  );
}
