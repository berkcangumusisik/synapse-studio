import { useState } from 'react';
import type { L10nReport } from '@shared/project';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';

export function L10nAudit({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const [reports, setReports] = useState<Record<string, L10nReport>>({});
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <section className="card" aria-labelledby="l10n-title">
      <h3 id="l10n-title">{t('l10n.title')}</h3>
      {studio.repos.map((repo) => {
        const report = reports[repo.id];
        return (
          <div key={repo.id} className="l10n">
            <div className="project__row">
              <span className="list__title">{repo.name}</span>
              <button
                type="button"
                className="button button--small"
                disabled={busy === repo.id}
                onClick={async () => {
                  setBusy(repo.id);
                  const r = await studio.call('l10n.audit', { repoId: repo.id });
                  if (r) setReports((prev) => ({ ...prev, [repo.id]: r }));
                  setBusy(null);
                }}
              >
                {t('l10n.run')}
              </button>
              {report && <span className="hint">{Object.entries(report.counts).map(([k, n]) => `${t(`l10n.kind.${k}` as MessageKey)} ${n}`).join(' · ') || t('l10n.none')}</span>}
            </div>
            {report && (
              <>
                <ul className="mono-list">
                  {report.bundles.map((b) => (
                    <li key={b.bundle} className="hint">
                      <code>{b.bundle}</code> · {b.locales.join(', ')} · {b.keys}
                    </li>
                  ))}
                </ul>
                <ul className="l10n__issues" aria-label={t('l10n.title')}>
                  {report.issues.slice(0, 150).map((i, n) => (
                    <li key={n}>
                      <span className={`badge badge--sev-${i.severity}`}>{t(`l10n.kind.${i.kind}` as MessageKey)}</span>
                      {i.locale && <span className="badge badge--neutral">{i.locale}</span>}
                      {i.key && <code>{i.key}</code>}
                      <code className="hint">
                        {i.file}
                        {i.line ? `:${i.line}` : ''}
                      </code>
                      <span>{i.message}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}
