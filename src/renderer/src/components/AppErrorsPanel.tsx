import type { AppError, AppErrorWatch } from '@shared/app-errors';
import { useI18n } from '../i18n';
import type { OpenFile } from '../editor';
import { FileIcon } from './FileIcon';
import { Icon } from './Icon';

/** What is sent to Claude: exactly what the card shows, and nothing else the app logged. */
export function fixMessage(t: ReturnType<typeof useI18n>['t'], error: AppError, device: string): string {
  const place = error.file ? `@${error.file}${error.line ? `:${error.line}` : ''}` : null;
  const calls = error.frames.filter((f) => f.file !== error.file || f.line !== error.line).map((f) => `- ${f.file}:${f.line}${f.name ? ` ${f.name}` : ''}`);
  // The error comes first: its first line names the chat.
  return [error.message.slice(0, 1500), t('errors.fixMessage', { device }), place && `${t('errors.place')}: ${place}`, calls.length > 0 && `${t('errors.calls')}:\n${calls.join('\n')}`].filter(Boolean).join('\n\n');
}

interface Props {
  watch: AppErrorWatch | null;
  onWatch: (() => void) | null;
  onFix: (error: AppError) => void;
  onOpenFile: (file: OpenFile) => void;
  onDismiss: (id: string | null) => void;
}

/** Errors of the app that runs on the device, each with its place in the code and a way to have it fixed. */
export function AppErrorsPanel({ watch, onWatch, onFix, onOpenFile, onDismiss }: Props) {
  const { t } = useI18n();
  const errors = watch?.errors ?? [];
  const state = watch?.state ?? 'off';
  return (
    <aside className="errors" aria-label={t('errors.title')}>
      <header className="errors__head">
        <h3>{t('errors.title')}</h3>
        {errors.length > 0 && <span className="errors__count">{errors.length}</span>}
        <span className="chat__spacer" />
        {errors.length > 1 && (
          <button type="button" className="button button--ghost button--small" onClick={() => onDismiss(null)}>
            {t('comment.clear')}
          </button>
        )}
      </header>
      <p className="errors__state" role="status">
        <span className={`status-dot status-dot--${state === 'watching' ? 'ok' : 'off'}`} aria-hidden="true" />
        {t(`errors.state.${state}`)}
      </p>
      {(state === 'off' || state === 'replaced' || state === 'lost') && onWatch && (
        <div className="errors__start">
          <button type="button" className="button" onClick={onWatch}>
            {t('errors.watch')}
          </button>
          <p className="hint">{t('errors.watchHint')}</p>
        </div>
      )}
      {state === 'watching' && errors.length === 0 && (
        <p className="errors__none">
          <Icon name="pass" size={16} />
          {t('errors.none')}
        </p>
      )}
      <ul className="errors__list">
        {errors.map((error) => (
          <ErrorCard key={error.id} error={error} repoId={watch!.repoId} onFix={onFix} onOpenFile={onOpenFile} onDismiss={onDismiss} />
        ))}
      </ul>
    </aside>
  );
}

function ErrorCard({ error, repoId, onFix, onOpenFile, onDismiss }: { error: AppError; repoId: string } & Pick<Props, 'onFix' | 'onOpenFile' | 'onDismiss'>) {
  const { t } = useI18n();
  const [first, ...more] = error.message.split('\n');
  const rest = more.join('\n').trim();
  const calls = error.frames.slice(1);
  return (
    <li className="error-card">
      <p className="error-card__title">
        {first}
        {error.count > 1 && <span className="errors__count">×{error.count}</span>}
      </p>
      {error.file && (
        <button type="button" className="error-card__place" onClick={() => onOpenFile({ repoId, path: error.file!, line: error.line ?? undefined })}>
          <FileIcon name={error.file.split('/').pop()!} />
          <span>
            {error.file}
            {error.line ? `:${error.line}` : ''}
          </span>
        </button>
      )}
      {(rest || calls.length > 0) && (
        <details>
          <summary>{t('errors.details')}</summary>
          {rest && <pre>{rest}</pre>}
          <ul>
            {calls.map((f, i) => (
              <li key={i}>
                <button type="button" onClick={() => onOpenFile({ repoId, path: f.file, line: f.line })}>
                  {f.name || '—'}{' '}
                  <span>
                    {f.file}:{f.line}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="error-card__actions">
        <button type="button" className="button button--primary button--small" onClick={() => onFix(error)}>
          <Icon name="sparkle" size={13} />
          {t('errors.fix')}
        </button>
        <button type="button" className="button button--ghost button--small" onClick={() => onDismiss(error.id)}>
          {t('errors.dismiss')}
        </button>
      </div>
    </li>
  );
}
