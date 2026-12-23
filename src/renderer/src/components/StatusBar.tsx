import type { MessageKey } from '@shared/i18n';
import { formatNumber } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { Icon } from './Icon';
import { PENDING_STATES } from '@shared/tasks';

/** One line of live facts: branch, task state, approvals, agent sign-in and limit usage. */
export function StatusBar({ studio, onOpenInspector, onToggleTerminal }: { studio: Studio; onOpenInspector: () => void; onToggleTerminal: () => void }) {
  const { t, locale } = useI18n();
  const task = studio.selectedTask;
  const pending = studio.tasks.filter((x) => PENDING_STATES.includes(x.state)).length;
  const agents = studio.agents?.agents ?? [];
  return (
    <footer className="statusbar" aria-label={t('status.label')}>
      {task?.branch && (
        <span className="statusbar__item statusbar__branch" title={task.branch}>
          <Icon name="branch" size={13} />
          <span>{task.branch}</span>
        </span>
      )}
      {task && task.state !== 'chat' && (
        <span className={`statusbar__item statusbar__state statusbar__state--${task.state}`}>
          <span className={`task-dot task-dot--${task.state}`} aria-hidden="true" />
          {t(`state.${task.state}` as MessageKey)}
        </span>
      )}
      {pending > 0 && (
        <button type="button" className="statusbar__item statusbar__button" onClick={onOpenInspector}>
          <Icon name="warning" size={13} />
          {t('status.pending', { count: pending })}
        </button>
      )}
      <span className="statusbar__spacer" />
      {agents.map((agent) => {
        const limits = studio.agents?.limits[agent.id];
        const pct = (n: number) => (locale === 'tr' ? `%${formatNumber(n, locale)}` : `${formatNumber(n, locale)}%`);
        const used = (limits?.windows ?? []).map((w) => (w.usedPercent === null ? '—' : pct(w.usedPercent))).join(' / ');
        const title = `${t(`agent.${agent.id}`)} · ${agent.billing.ok ? (agent.billing.source ?? '') : t('status.signedOut')}${
          limits?.windows.length ? ` · ${limits.windows.map((w) => `${t(`limits.window.${w.id}` as MessageKey)} ${w.usedPercent ?? '—'}%`).join(', ')}` : ''
        }`;
        return (
          <button key={agent.id} type="button" className="statusbar__item statusbar__button" onClick={onOpenInspector} title={title}>
            <span className={`status-dot status-dot--${agent.billing.ok ? 'ok' : 'error'}`} aria-hidden="true" />
            {agent.id === 'claude' ? 'Claude' : 'Codex'}
            {used && <span className="statusbar__muted">{used}</span>}
          </button>
        );
      })}
      <button type="button" className="statusbar__item statusbar__button" onClick={onToggleTerminal} title={t('terminal.title')} aria-label={t('terminal.title')}>
        <Icon name="terminal" size={13} />
      </button>
    </footer>
  );
}
