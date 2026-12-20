import { useEffect, useState } from 'react';
import type { MessageKey } from '@shared/i18n';
import { formatNumber } from '@shared/i18n';
import { useI18n } from '../i18n';

type Report = Awaited<ReturnType<typeof window.synapse.storage.report>>;

const size = (bytes: number, locale: 'tr' | 'en') => (bytes > 1024 * 1024 ? `${formatNumber(Math.round((bytes / 1024 / 1024) * 10) / 10, locale)} MB` : `${formatNumber(Math.ceil(bytes / 1024), locale)} KB`);

/** App-owned storage with a preview of exactly what a cleanup would remove. */
export function StorageSettings() {
  const { t, locale } = useI18n();
  const [report, setReport] = useState<Report | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const load = () => void window.synapse.storage.report().then(setReport);
  useEffect(load, []);
  if (!report) return null;
  const cleanable = report.folders.filter((f) => f.key !== 'prototypes');
  const selected = cleanable.filter((f) => chosen.includes(f.key));
  return (
    <section className="settings__group" aria-labelledby="settings-storage">
      <h3 id="settings-storage">{t('storage.title')}</h3>
      <p className="hint">{t('storage.database', { size: size(report.database, locale) })}</p>
      {report.folders.map((f) => (
        <label key={f.key} className="settings__row">
          <span>
            {f.key !== 'prototypes' && (
              <input type="checkbox" checked={chosen.includes(f.key)} onChange={(e) => setChosen((c) => (e.target.checked ? [...c, f.key] : c.filter((k) => k !== f.key)))} />
            )}{' '}
            {t(`storage.${f.key}` as MessageKey)}
          </span>
          <span className="hint" data-testid={`storage-${f.key}`}>
            {t('storage.size', { size: size(f.bytes, locale), files: f.files })}
          </span>
        </label>
      ))}
      {confirming ? (
        <div className="callout callout--warn" role="alertdialog" aria-label={t('storage.confirmTitle')}>
          <p>{t('storage.confirm', { count: selected.reduce((n, f) => n + f.files, 0), size: size(selected.reduce((n, f) => n + f.bytes, 0), locale) })}</p>
          <ul className="mono-list">
            {selected.map((f) => (
              <li key={f.key}>{t(`storage.${f.key}` as MessageKey)}</li>
            ))}
          </ul>
          <div className="actions">
            <button
              type="button"
              className="button button--primary"
              onClick={async () => {
                await window.synapse.storage.clean(chosen);
                setConfirming(false);
                setChosen([]);
                load();
              }}
            >
              {t('storage.clean')}
            </button>
            <button type="button" className="button" onClick={() => setConfirming(false)}>
              {t('preview.restartCancel')}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="button" disabled={selected.length === 0} onClick={() => setConfirming(true)}>
          {t('storage.preview')}
        </button>
      )}
    </section>
  );
}
