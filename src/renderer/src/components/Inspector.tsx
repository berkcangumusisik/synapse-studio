import type { AgentId, AgentStatus, LimitWindow, ProviderLimits } from '@shared/agents';
import { LIMIT_STOP_PERCENT } from '@shared/agents';
import type { MessageKey } from '@shared/i18n';
import { formatNumber } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { StateBadge } from './StateBadge';
import { Avatar, Icon } from './Icon';

export function reasonText(t: ReturnType<typeof useI18n>['t'], reason: string): string {
  const key = `reason.${reason}` as MessageKey;
  const text = t(key);
  return text === key ? t('reason.generic', { reason }) : text;
}

export function Inspector({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const pending = studio.tasks.filter((task) => task.state === 'awaiting_approval' || task.state === 'needs_decision');
  const agents = studio.agents?.agents ?? [];
  return (
    <div className="panel">
      <section className="panel__section" aria-labelledby="insp-agents">
        <h2 id="insp-agents" className="panel__heading">
          {t('inspector.agents')}
          <button
            type="button"
            className={`icon-button icon-button--tiny ${studio.checkingAgents ? 'icon-button--spin' : ''}`}
            onClick={() => void studio.refreshAgents()}
            disabled={studio.checkingAgents}
            aria-label={studio.checkingAgents ? t('agent.checking') : t('agent.refresh')}
            title={t('agent.refresh')}
          >
            <Icon name="refresh" size={14} />
          </button>
        </h2>
        {agents.length === 0 && <p className="empty">{studio.agents ? t('inspector.agents.empty') : t('agent.checking')}</p>}
        {agents.map((agent) => (
          <AgentCard key={agent.id} agent={agent} />
        ))}
      </section>

      <section className="panel__section" aria-labelledby="insp-limits">
        <h2 id="insp-limits" className="panel__heading">
          {t('limits.title')}
        </h2>
        {(['claude', 'codex'] as AgentId[]).map((id) => (
          <LimitsCard key={id} agent={id} limits={studio.agents?.limits[id]} />
        ))}
        <p className="hint">{t('limits.guard')}</p>
      </section>

      <section className="panel__section" aria-labelledby="insp-approvals">
        <h2 id="insp-approvals" className="panel__heading">
          {t('inspector.approvals')}
        </h2>
        {pending.length === 0 ? (
          <p className="empty">{t('inspector.approvals.empty')}</p>
        ) : (
          <ul className="list">
            {pending.map((task) => (
              <li key={task.id}>
                <button type="button" className="approval list__button" data-testid={`approval-${task.id}`} onClick={() => studio.selectTask(task.id)}>
                  <span className="list__title">{task.title}</span>
                  <StateBadge state={task.state} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function AgentCard({ agent }: { agent: AgentStatus }) {
  const { t } = useI18n();
  return (
    <div className="agent" data-testid={`agent-${agent.id}`} title={agent.selected ? `${agent.selected.version ?? ''}\n${agent.selected.realPath}` : undefined}>
      <div className="agent__row">
        <Avatar who={agent.id} size={18} />
        <span className="list__title agent__name">{t(`agent.${agent.id}`)}</span>
        {agent.selected?.version && <span className="agent__path">{agent.selected.version.match(/\d+\.\d+[\w.-]*/)?.[0] ?? agent.selected.version}</span>}
        <span className={`status-dot status-dot--${agent.billing.ok ? 'ok' : 'error'}`} aria-hidden="true" />
      </div>
      <span className={`badge badge--${agent.billing.ok ? 'ok' : 'error'} agent__billing`}>{agent.billing.ok ? t('agent.billingOk', { source: agent.billing.source ?? '' }) : reasonText(t, agent.billing.reason ?? 'unknown')}</span>
    </div>
  );
}

function LimitsCard({ agent, limits }: { agent: AgentId; limits: ProviderLimits | undefined }) {
  const { t, formatDate } = useI18n();
  return (
    <div className="limits" data-testid={`limits-${agent}`}>
      <span className="limits__title">
        <Avatar who={agent} size={18} />
        <span className="list__title">{t(`agent.${agent}`)}</span>
      </span>
      {!limits || limits.windows.length === 0 ? (
        <p className="hint">{agent === 'claude' ? t('limits.unavailable') : t('reason.unknown')}</p>
      ) : (
        <>
          {limits.windows.map((w) => (
            <LimitBar key={w.id} window={w} />
          ))}
          {limits.observedAt && <span className="hint">{t('limits.observed', { time: formatDate(limits.observedAt) })}</span>}
          {limits.blockedReason && <p className="limits__blocked">{reasonText(t, limits.blockedReason)}</p>}
        </>
      )}
    </div>
  );
}

function LimitBar({ window: w }: { window: LimitWindow }) {
    const { t, locale, formatDate } = useI18n();
    const percent = w.usedPercent;
    const label = t(`limits.window.${w.id}` as MessageKey);
    const name = label.startsWith('limits.window.') ? w.id : label;
    return (
      <div className="limit">
        <div className="limit__row">
          <span>{name}</span>
          <span>{percent === null ? '—' : t('limits.used', { percent: formatNumber(percent, locale) })}</span>
        </div>
        <div
          className={`limit__bar ${percent !== null && percent >= LIMIT_STOP_PERCENT ? 'limit__bar--stop' : percent !== null && percent >= 75 ? 'limit__bar--warn' : ''}`}
          role="progressbar"
          aria-label={name}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
        >
          <span style={{ width: `${Math.min(100, Math.max(0, percent ?? 0))}%` }} />
        </div>
        {w.resetsAt && <span className="hint">{t('limits.resets', { time: formatDate(w.resetsAt) })}</span>}
      </div>
    );
}
