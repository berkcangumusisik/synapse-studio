import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { deriveDesks } from '../office';

export function OfficeView({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const desks = deriveDesks(studio.tasks, studio.latestEvents);
  return (
    <div className="office" aria-label={t('office.title')}>
      <p className="hint">{t('office.note')}</p>
      <div className="office__floor">
        {desks.map((d) => (
          <figure key={d.id} className={`desk desk--${d.activity}`} data-testid={`desk-${d.id}`}>
            <div className="desk__person" aria-hidden="true">
              <span className="desk__head" />
              <span className="desk__body" />
              {d.activity === 'reviewing' && <span className="desk__lens" />}
              {d.activity === 'denied' && <span className="desk__stop">✋</span>}
              {d.activity === 'waiting' && <span className="desk__bubble">?</span>}
            </div>
            <div className="desk__table" aria-hidden="true">
              <span className="desk__screen" />
            </div>
            <figcaption>
              <strong>{d.id === 'synapse' ? 'Synapse' : t(`agent.${d.id}`)}</strong>
              <span className={`badge badge--${d.activity === 'idle' ? 'neutral' : d.activity === 'denied' ? 'error' : d.activity === 'waiting' ? 'warn' : 'info'}`}>{t(`office.${d.activity}` as MessageKey)}</span>
              {d.task && <span className="hint">{d.task.title}</span>}
              {d.detail && <code className="hint">{d.detail}</code>}
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
