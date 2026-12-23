import { useState } from 'react';
import type { L10nReport } from '@shared/project';
import { formatNumber, type MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { OpenFile } from '../editor';
import type { Studio } from '../studio';
import { Page } from './Page';

export function L10nAudit({ studio, onOpenFile }: { studio: Studio; onOpenFile: (file: OpenFile) => void }) {
  const { t, locale } = useI18n();
  const [reports, setReports] = useState<Record<string, L10nReport>>({});
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    for (const repo of studio.repos) {
      const report = await studio.call('l10n.audit', { repoId: repo.id });
      if (report) setReports((prev) => ({ ...prev, [repo.id]: report }));
    }
    setBusy(false);
  };
  return (
    <Page
      wide
      title={t('l10n.title')}
      body={t('l10n.body')}
      actions={
        <button type="button" className="button button--primary" disabled={busy} onClick={() => void run()}>
          {busy ? t('agent.checking') : t('l10n.run')}
        </button>
      }
    >
      {studio.repos.map((repo) => {
        const report = reports[repo.id];
        if (!report) return null;
        return (
          <section key={repo.id} aria-label={repo.name}>
            {studio.repos.length > 1 && <h3 className="page__section">{repo.name}</h3>}
            {report.issues.length === 0 ? (
              <p className="callout callout--ok">{t('l10n.none')}</p>
            ) : (
              <dl className="tiles">
                {Object.entries(report.counts).map(([kind, n]) => (
                  <div key={kind} className="tile">
                    <dd>{formatNumber(n, locale)}</dd>
                    <dt>{t(`l10n.kind.${kind}` as MessageKey)}</dt>
                  </div>
                ))}
              </dl>
            )}
            {report.bundles.map((b) => (
              <p key={b.bundle} className="hint">
                {b.bundle} · {b.locales.join(', ')} · {b.keys}
              </p>
            ))}
            <ul className="rows" aria-label={t('l10n.title')}>
              {report.issues.slice(0, 200).map((issue, n) => (
                <li key={n}>
                  <button type="button" onClick={() => onOpenFile({ repoId: repo.id, path: issue.file, line: issue.line ?? undefined })}>
                    <span className={`kind kind--${issue.severity}`}>{t(`l10n.kind.${issue.kind}` as MessageKey)}</span>
                    {issue.key && <code>{issue.key}</code>}
                    <span className="rows__text">{issue.message}</span>
                    <span className="rows__path">
                      {issue.locale ? `${issue.locale} · ` : ''}
                      {issue.file}
                      {issue.line ? `:${issue.line}` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </Page>
  );
}
