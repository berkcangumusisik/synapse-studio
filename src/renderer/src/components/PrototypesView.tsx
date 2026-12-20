import { useEffect, useState } from 'react';
import type { PrototypeSet, PrototypeVariant, VariantKey } from '@shared/preview';
import { DEVICES } from '@shared/preview';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { PreviewPane } from './PreviewPane';
import { reasonText } from './Inspector';
import { Avatar, Icon } from './Icon';

const KEYS: VariantKey[] = ['A', 'B', 'C'];

export function PrototypesView({ studio, onUseForTask }: { studio: Studio; onUseForTask: (text: string) => void }) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<string | null>(null);
  const set = studio.prototypes.find((p) => p.id === selected) ?? null;
  useEffect(() => {
    if (!selected && studio.prototypes[0]) setSelected(studio.prototypes[0].id);
  }, [studio.prototypes, selected]);

  return (
    <div className="prototypes">
      <aside className="preview-view__sources" aria-label={t('proto.sets')}>
        <button type="button" className="button button--primary button--block" onClick={() => setSelected(null)} aria-pressed={selected === null}>
          <Icon name="plus" size={14} />
          {t('proto.new')}
        </button>
        <ul className="list">
          {studio.prototypes.map((p) => (
            <li key={p.id}>
              <button type="button" className="list__item list__button" aria-current={p.id === selected ? 'true' : undefined} onClick={() => setSelected(p.id)}>
                <span className="list__title">{p.brief.slice(0, 60)}</span>
                <span className="proto-dots" title={p.variants.map((v) => `${v.key}: ${t(`proto.status.${v.status}` as MessageKey)}`).join(' · ')}>
                  {p.variants.map((v) => (
                    <span key={v.key} className={`proto-dot proto-dot--${v.status}`}>
                      {v.key}
                    </span>
                  ))}
                  {p.chosen && <Icon name="check" size={12} />}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="prototypes__main">{set ? <SetView set={set} studio={studio} onUseForTask={onUseForTask} /> : <NewSet studio={studio} onCreated={setSelected} />}</section>
    </div>
  );
}

const DEFAULT_DIRECTIONS: Record<string, string[]> = {
  tr: ['Kart ızgarası, görsel ağırlıklı', 'Sade liste, alt sekmeli gezinme', 'Takvim ve zaman çizelgesi odaklı'],
  en: ['Card grid, image-led', 'Plain list with bottom tabs', 'Calendar and timeline first'],
};

function NewSet({ studio, onCreated }: { studio: Studio; onCreated: (id: string) => void }) {
  const { t, locale } = useI18n();
  const [brief, setBrief] = useState('');
  const [device, setDevice] = useState('phone');
  const [uiLocale, setUiLocale] = useState<string>(locale);
  const [repoId, setRepoId] = useState('');
  const [variants, setVariants] = useState(KEYS.map((key, i) => ({ key, provider: 'claude' as 'claude' | 'codex', model: '', direction: DEFAULT_DIRECTIONS[locale]![i]! })));
  return (
    <form
      className="card proto-form"
      aria-label={t('proto.new')}
      onSubmit={async (e) => {
        e.preventDefault();
        const created = await studio.call('prototypes.create', { brief, device, locale: uiLocale, repoId: repoId || null, variants });
        if (created) onCreated(created.id);
      }}
    >
      <h3>{t('proto.new')}</h3>
      <p className="hint">{t('proto.intro')}</p>
      <label className="proto-form__wide">
        <span>{t('proto.brief')}</span>
        <textarea className="input proto-form__brief" rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} />
      </label>
      <div className="toolbar">
        <label>
          <span>{t('preview.device')}</span>
          <select value={device} onChange={(e) => setDevice(e.target.value)}>
            {DEVICES.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t('preview.locale')}</span>
          <select value={uiLocale} onChange={(e) => setUiLocale(e.target.value)}>
            <option value="tr">tr</option>
            <option value="en">en</option>
          </select>
        </label>
        <label>
          <span>{t('proto.repo')}</span>
          <select value={repoId} onChange={(e) => setRepoId(e.target.value)}>
            <option value="">{t('proto.noRepo')}</option>
            {studio.repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <table className="proto-variants">
        <thead>
          <tr>
            <th scope="col">{t('proto.variant')}</th>
            <th scope="col">{t('proto.provider')}</th>
            <th scope="col">{t('proto.model')}</th>
            <th scope="col">{t('proto.direction')}</th>
          </tr>
        </thead>
        <tbody>
          {variants.map((v, i) => (
            <tr key={v.key}>
              <th scope="row">{v.key}</th>
              <td>
                <select
                  aria-label={`${t('proto.provider')} ${v.key}`}
                  value={v.provider}
                  onChange={(e) => setVariants((prev) => prev.map((x, j) => (j === i ? { ...x, provider: e.target.value as 'claude' | 'codex' } : x)))}
                >
                  <option value="claude">Claude Code</option>
                  <option value="codex">Codex</option>
                </select>
              </td>
              <td>
                <input
                  className="input input--small"
                  aria-label={`${t('proto.model')} ${v.key}`}
                  placeholder={t('proto.modelDefault')}
                  value={v.model}
                  onChange={(e) => setVariants((prev) => prev.map((x, j) => (j === i ? { ...x, model: e.target.value } : x)))}
                />
              </td>
              <td>
                <input
                  className="input input--small"
                  aria-label={`${t('proto.direction')} ${v.key}`}
                  value={v.direction}
                  onChange={(e) => setVariants((prev) => prev.map((x, j) => (j === i ? { ...x, direction: e.target.value } : x)))}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="submit" className="button button--primary" disabled={!brief.trim()}>
        {t('proto.create')}
      </button>
    </form>
  );
}

function SetView({ set, studio, onUseForTask }: { set: PrototypeSet; studio: Studio; onUseForTask: (text: string) => void }) {
  const { t } = useI18n();
  const [combine, setCombine] = useState('');
  const agents = studio.agents?.agents ?? [];
  const repo = studio.repos.find((r) => r.id === set.repoId);
  const generating = set.variants.some((v) => v.status === 'generating');
  return (
    <div className="proto-set">
      <header className="proto-head">
        <div className="proto-head__title">
          <h2>{set.brief}</h2>
          <span className="hint">
            {DEVICES.find((d) => d.id === set.device)?.label ?? set.device} · {set.locale}
            {repo ? ` · ${repo.name}` : ''}
          </span>
        </div>
        {set.chosen && <span className="badge badge--ok">{t('proto.chosen', { key: set.chosen })}</span>}
        <div className="proto-head__actions">
          {generating && (
            <button type="button" className="button button--small" onClick={() => void studio.call('prototypes.stop', { id: set.id })}>
              {t('task.cancel')}
            </button>
          )}
          {set.chosen && (
            <button
              type="button"
              className="button button--primary button--small"
              onClick={() => onUseForTask(t('proto.taskText', { key: set.chosen!, brief: set.brief, path: `${set.id}/${set.chosen}/index.html` }))}
            >
              {t('proto.useForTask')}
            </button>
          )}
          <button type="button" className="icon-button" onClick={() => void studio.call('prototypes.delete', { id: set.id })} aria-label={t('proto.delete')} title={t('proto.delete')}>
            <Icon name="trashIcon" size={15} />
          </button>
        </div>
      </header>
      {set.status === 'draft' && (
        <section className="card" aria-label={t('packet.title')}>
          <h3>{t('packet.title')}</h3>
          <p>{t('proto.packetBody')}</p>
          <ul className="mono-list">
            {set.variants.map((v) => (
              <li key={v.key}>
                <strong>{v.key}</strong> · {v.provider === 'claude' ? 'Claude Code' : 'Codex'} · {v.model || t('proto.modelDefault')} ·{' '}
                {agents.find((a) => a.id === v.provider)?.billing.source ?? '—'} · {v.direction}
              </li>
            ))}
          </ul>
          <p className="hint">
            {t('proto.packetFolders', { read: repo?.path ?? t('proto.noRepo') })}
          </p>
          <div className="actions">
            <button type="button" className="button button--primary" onClick={() => void studio.call('prototypes.generate', { id: set.id })}>
              {t('proto.generate')}
            </button>
            <button type="button" className="button" onClick={() => void studio.call('prototypes.delete', { id: set.id })}>
              {t('task.cancel')}
            </button>
          </div>
        </section>
      )}
      <div className="proto-grid">
        {set.variants.map((v) => (
          <VariantCard key={v.key} set={set} v={v} studio={studio} />
        ))}
      </div>
      {set.status !== 'draft' && (
        <section className="proto-combine" aria-label={t('proto.combine')}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void studio.call('prototypes.combine', { id: set.id, instructions: combine });
            }}
          >
            <span className="proto-combine__label" title={t('proto.combineHint')}>
              <Icon name="sparkle" size={14} />
              {t('proto.combine')}
            </span>
            <input className="input" value={combine} onChange={(e) => setCombine(e.target.value)} aria-label={t('proto.combine')} placeholder={t('proto.combinePlaceholder')} />
            <button type="submit" className="button button--primary button--small" disabled={!combine.trim() || generating}>
              {t('proto.combineButton')}
            </button>
          </form>
        </section>
      )}
      {studio.error && (
        <p className="callout callout--error" role="alert">
          {t('error.title')}: {studio.error}
        </p>
      )}
    </div>
  );
}

function VariantCard({ set, v, studio }: { set: PrototypeSet; v: PrototypeVariant; studio: Studio }) {
  const { t } = useI18n();
  const [note, setNote] = useState(v.note);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (v.status === 'ready') void window.synapse.request('prototypes.entry', { id: set.id, key: v.key }).then((p) => setUrl(p ? encodeURI(`file://${p}`) : null));
    else setUrl(null);
  }, [set.id, v.key, v.status, set.updatedAt]);
  return (
    <article className={`card proto-card ${set.chosen === v.key ? 'proto-card--chosen' : ''}`} aria-label={t('proto.variantLabel', { key: v.key })} data-testid={`variant-${v.key}`}>
      <header className="proto-card__head">
        <span className="proto-card__key">{v.key}</span>
        <span className="proto-card__who">
          <Avatar who={v.provider} size={13} />
          {v.provider === 'claude' ? 'Claude Code' : 'Codex'}
          {v.model ? ` · ${v.model}` : ''}
        </span>
        <span className={`proto-card__status proto-card__status--${v.status}`}>{t(`proto.status.${v.status}` as MessageKey)}</span>
      </header>
      <p className="proto-card__direction">{v.combinedFrom ?? v.direction}</p>
      {v.error && <p className="problem">{reasonText(t, v.error)}</p>}
      {url ? (
        <PreviewPane id={`proto-${set.id}-${v.key}`} spec={{ url, device: set.device, landscape: false, locale: set.locale, colorScheme: 'light' }} reloadToken={0} label={t('proto.variantLabel', { key: v.key })} />
      ) : (
        <div className="preview-pane preview-pane--empty">{v.status === 'generating' ? <span className="spinner" aria-hidden="true" /> : null}</div>
      )}
      <textarea
        className="input proto-card__note"
        rows={2}
        value={note}
        aria-label={t('proto.note', { key: v.key })}
        placeholder={t('proto.notePlaceholder')}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note !== v.note && void studio.call('prototypes.note', { id: set.id, key: v.key, text: note })}
      />
      <div className="proto-card__actions">
        <button type="button" className="button button--small" disabled={v.status === 'generating' || set.status === 'draft'} onClick={() => void studio.call('prototypes.regenerate', { id: set.id, key: v.key, feedback: note })}>
          {t('proto.regenerate')}
        </button>
        <button type="button" className={`button button--small ${set.chosen === v.key ? '' : 'button--primary'}`} disabled={v.status !== 'ready'} aria-pressed={set.chosen === v.key} onClick={() => void studio.call('prototypes.choose', { id: set.id, key: set.chosen === v.key ? null : v.key })}>
          {set.chosen === v.key ? t('proto.unchoose') : t('proto.choose')}
        </button>
      </div>
    </article>
  );
}
