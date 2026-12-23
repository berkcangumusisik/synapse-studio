import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { ExportDraft, ExportFormat, ExportItem } from '@shared/export';
import type { MessageKey } from '@shared/i18n';
import { LOCALE_NAMES, formatNumber } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { Icon } from './Icon';
import { EmptyState } from './Page';
import { PreviewPane } from './PreviewPane';

const SECTIONS = ['task-plan', 'task-review', 'task-tests', 'task-files'] as const;
const itemKey = (i: ExportItem) => (i.kind === 'variant' ? `v:${i.setId}:${i.key}` : `${i.kind}:${i.taskId}`);

export function ExportView({ studio }: { studio: Studio }) {
  const { t, locale } = useI18n();
  const [selected, setSelected] = useState<ExportItem[]>([]);
  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [exportLocale, setExportLocale] = useState<'tr' | 'en'>(locale);
  const [title, setTitle] = useState('');
  const [draft, setDraft] = useState<ExportDraft | null>(null);
  const [redacted, setRedacted] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editedPng = useRef<string | null>(null);

  const variants = studio.prototypes.flatMap((p) => p.variants.filter((v) => v.status === 'ready').map((v) => ({ set: p, v })));
  const tasks = studio.tasks.filter((task) => ['ready', 'planned', 'needs_decision'].includes(task.state));
  const toggle = (item: ExportItem) => setSelected((prev) => (prev.some((p) => itemKey(p) === itemKey(item)) ? prev.filter((p) => itemKey(p) !== itemKey(item)) : [...prev, item]));
  const isOn = (item: ExportItem) => selected.some((p) => itemKey(p) === itemKey(item));
  const pngAllowed = selected.length === 1 && selected[0]!.kind === 'variant';
  useEffect(() => {
    if (format === 'png' && !pngAllowed) setFormat('pdf');
  }, [format, pngAllowed]);
  // Discard an unsaved draft when it is replaced or the view closes (re-rendering the same draft keeps it).
  const draftId = draft?.draftId;
  useEffect(() => () => void (draftId && window.synapse.exports.discard(draftId)), [draftId]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (draft) {
    const fileUrl = encodeURI(`file://${draft.previewPath}`);
    return (
      <div className="export">
        <section className="card" aria-label={t('exp.preview')}>
          <h3>{t('exp.preview')}</h3>
          <dl className="rows-inline">
            <dt>{t('exp.included')}</dt>
            <dd>
              <code>{draft.files.join(', ')}</code>
            </dd>
            <dt>{t('exp.format')}</dt>
            <dd>{t(`exp.format.${draft.format}` as MessageKey)}</dd>
            <dt>{t('exp.language')}</dt>
            <dd>{LOCALE_NAMES[draft.locale]}</dd>
            <dt>{t('exp.size')}</dt>
            <dd>{formatNumber(Math.max(1, Math.round(draft.bytes / 1024)), locale)} KB</dd>
          </dl>
          {draft.format === 'html' && <p className="callout callout--warn">{t('exp.htmlNote')}</p>}
        </section>
        <section className="card" aria-label={t('exp.findings')}>
          <h3>{t('exp.findings')}</h3>
          {draft.findings.length === 0 && <p className="hint">{t('exp.findingsNone')}</p>}
          <ul className="mono-list">
            {draft.findings.map((f) => (
              <li key={f.id} className="finding-row">
                <label>
                  <input type="checkbox" checked={redacted.includes(f.id)} onChange={(e) => setRedacted((prev) => (e.target.checked ? [...prev, f.id] : prev.filter((x) => x !== f.id)))} />
                  {t('exp.redact')}
                </label>
                <span className="badge badge--warn">{t(`exp.kind.${f.kind}` as MessageKey)}</span>
                <code>{f.sample}</code>
                <span className="hint">×{f.count}</span>
              </li>
            ))}
          </ul>
          {selected.some((i) => i.kind === 'variant') && <p className="hint">{t('exp.findingsImages')}</p>}
          {draft.findings.length > 0 && (
            <button type="button" className="button" disabled={busy} onClick={() => run(async () => setDraft(await window.synapse.exports.render(draft.draftId, redacted)))}>
              {t('exp.apply')}
            </button>
          )}
        </section>
        {draft.format === 'png' && draft.image ? (
          <PngEditor image={draft.image} onChange={(png) => (editedPng.current = png)} />
        ) : (
          <div className="export__preview">
            <PreviewPane key={`${draft.draftId}:${draft.bytes}`} id={`export-${draft.draftId}`} spec={{ url: fileUrl, device: draft.format === 'pdf' ? 'tablet' : 'phone', landscape: false, locale: draft.locale, colorScheme: 'light' }} reloadToken={0} label={t('exp.preview')} />
          </div>
        )}
        <div className="actions">
          <button
            type="button"
            className="button button--primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const path = await window.synapse.exports.save(draft.draftId, draft.files[0]!, draft.format === 'png' ? (editedPng.current ?? undefined) : undefined);
                if (path) {
                  setSaved(path);
                  setDraft(null);
                }
              })
            }
          >
            {t('exp.save')}
          </button>
          <button
            type="button"
            className="button"
            onClick={() => {
              void window.synapse.exports.discard(draft.draftId);
              setDraft(null);
            }}
          >
            {t('exp.discard')}
          </button>
        </div>
        {error && <p className="callout callout--error">{error}</p>}
      </div>
    );
  }

  if (variants.length === 0 && tasks.length === 0)
    return (
      <EmptyState icon="export" title={t('exp.emptyTitle')} body={t('exp.emptyBody')}>
        {saved && <p className="callout callout--ok">{t('exp.saved', { path: saved })}</p>}
      </EmptyState>
    );

  return (
    <div className="exp">
      <div className="exp__content">
        <header className="page__head">
          <div>
            <h2 className="page__title">{t('exp.pick')}</h2>
            <p className="page__body">{t('exp.intro')}</p>
          </div>
        </header>
        {saved && <p className="callout callout--ok">{t('exp.saved', { path: saved })}</p>}
        {variants.length > 0 && (
          <section aria-labelledby="exp-screens">
            <h3 id="exp-screens" className="page__section">
              {t('exp.screens')}
            </h3>
            <div className="exp__screens">
              {variants.map(({ set, v }) => {
                const item: ExportItem = { kind: 'variant', setId: set.id, key: v.key };
                return (
                  <label key={itemKey(item)} className="pick">
                    <input type="checkbox" checked={isOn(item)} onChange={() => toggle(item)} aria-label={`${set.brief} · ${v.key}`} />
                    <span className="proto-card__key">{v.key}</span>
                    <span className="pick__name">{set.brief}</span>
                    <Icon name="check" size={14} className="pick__check" />
                  </label>
                );
              })}
            </div>
          </section>
        )}
        {tasks.length > 0 && (
          <section aria-labelledby="exp-reports">
            <h3 id="exp-reports" className="page__section">
              {t('exp.reports')}
            </h3>
            {tasks.map((task) => (
              <fieldset key={task.id} className="exp__task">
                <legend>{task.title}</legend>
                {SECTIONS.map((kind) => {
                  const item = { kind, taskId: task.id } as ExportItem;
                  return (
                    <label key={kind} className="pick pick--small">
                      <input type="checkbox" checked={isOn(item)} onChange={() => toggle(item)} />
                      {t(`exp.section.${kind}` as MessageKey)}
                      <Icon name="check" size={13} className="pick__check" />
                    </label>
                  );
                })}
              </fieldset>
            ))}
          </section>
        )}
      </div>
      <aside className="exp__side" aria-label={t('exp.title')}>
        <label className="field">
          <span>{t('exp.titleLabel')}</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="field" role="radiogroup" aria-label={t('exp.format')}>
          <span>{t('exp.format')}</span>
          {(['pdf', 'html', 'png'] as const).map((f) => (
            <button key={f} type="button" role="radio" aria-checked={format === f} disabled={f === 'png' && !pngAllowed} className="format" onClick={() => setFormat(f)}>
              <strong>{f.toUpperCase()}</strong>
              <span>{t(`exp.formatHint.${f}`)}</span>
            </button>
          ))}
        </div>
        <label className="field">
          <span>{t('exp.language')}</span>
          <select value={exportLocale} onChange={(e) => setExportLocale(e.target.value as 'tr' | 'en')}>
            <option value="tr">{LOCALE_NAMES.tr}</option>
            <option value="en">{LOCALE_NAMES.en}</option>
          </select>
        </label>
        <p className="hint">{t('exp.languageHint')}</p>
        <button
          type="button"
          className="button button--primary exp__go"
          disabled={selected.length === 0 || !title.trim() || busy}
          onClick={() =>
            run(async () => {
              const created = await window.synapse.exports.create({ items: selected, format, locale: exportLocale, title: title.trim() });
              setRedacted(created.redacted);
              setSaved(null);
              setDraft(created);
            })
          }
        >
          {t('exp.prepare')}
        </button>
        <p className="hint">{t('exp.selected', { count: selected.length })}</p>
        {error && <p className="callout callout--error">{error}</p>}
      </aside>
    </div>
  );
}

/** Crop and black-box redaction drawn on a canvas; the saved PNG is exactly what is shown. */
function PngEditor({ image, onChange }: { image: string; onChange: (png: string) => void }) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<'crop' | 'box'>('box');
  const [crop, setCrop] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [boxes, setBoxes] = useState<{ x: number; y: number; w: number; h: number }[]>([]);
  const [drag, setDrag] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const img = useMemo(() => {
    const el = new Image();
    el.src = image;
    return el;
  }, [image]);

  useEffect(() => {
    const draw = () => {
      const c = canvas.current;
      if (!c || !img.complete) return;
      const area = crop ?? { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
      c.width = area.w;
      c.height = area.h;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, area.x, area.y, area.w, area.h, 0, 0, area.w, area.h);
      ctx.fillStyle = '#000';
      for (const b of boxes) ctx.fillRect(b.x - area.x, b.y - area.y, b.w, b.h);
      if (drag) {
        ctx.strokeStyle = '#3b5bdb';
        ctx.lineWidth = 3;
        ctx.strokeRect(drag.x - area.x, drag.y - area.y, drag.w, drag.h);
      }
      onChange(c.toDataURL('image/png'));
    };
    if (img.complete) draw();
    else img.onload = draw;
  }, [img, crop, boxes, drag, onChange]);

  const toImage = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const area = crop ?? { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
    return { x: area.x + ((e.clientX - r.left) / r.width) * area.w, y: area.y + ((e.clientY - r.top) / r.height) * area.h };
  };
  const start = useRef<{ x: number; y: number } | null>(null);

  return (
    <section className="card" aria-label={t('exp.preview')}>
      <div className="toolbar">
        <button type="button" className="button button--small" aria-pressed={mode === 'crop'} onClick={() => setMode('crop')}>
          {t('exp.crop')}
        </button>
        <button type="button" className="button button--small" aria-pressed={mode === 'box'} onClick={() => setMode('box')}>
          {t('exp.boxes')}
        </button>
        <button
          type="button"
          className="button button--small"
          onClick={() => {
            setCrop(null);
            setBoxes([]);
          }}
        >
          {t('exp.resetEdits')}
        </button>
        <span className="hint">{t('exp.editorHint')}</span>
      </div>
      <canvas
        ref={canvas}
        className="png-editor"
        aria-label={t('exp.preview')}
        onPointerDown={(e) => {
          start.current = toImage(e);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!start.current) return;
          const p = toImage(e);
          setDrag({ x: Math.min(p.x, start.current.x), y: Math.min(p.y, start.current.y), w: Math.abs(p.x - start.current.x), h: Math.abs(p.y - start.current.y) });
        }}
        onPointerUp={() => {
          if (drag && drag.w > 4 && drag.h > 4) {
            const r = { x: Math.round(drag.x), y: Math.round(drag.y), w: Math.round(drag.w), h: Math.round(drag.h) };
            if (mode === 'crop') setCrop(r);
            else setBoxes((prev) => [...prev, r]);
          }
          start.current = null;
          setDrag(null);
        }}
      />
    </section>
  );
}
