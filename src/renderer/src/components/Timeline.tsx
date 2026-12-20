import { useEffect, useRef } from 'react';
import type { Task, TaskEvent, TaskEventData } from '@shared/tasks';
import { ACTIVE_STATES } from '@shared/tasks';
import type { MessageKey } from '@shared/i18n';
import { formatNumber, LOCALE_NAMES } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { reasonText } from './Inspector';
import { StateBadge } from './StateBadge';

export function Timeline({ task, events, studio }: { task: Task; events: TaskEvent[]; studio: Studio }) {
  const { t } = useI18n();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter: scrollIntoView returns a Promise in current Chromium, which React must not treat as cleanup.
    void end.current?.scrollIntoView({ block: 'end' });
  }, [events.length, task.state]);

  return (
    <div className="timeline" aria-live="polite" aria-relevant="additions">
      <header className="timeline__header">
        <h2 className="timeline__title">{task.title}</h2>
        <StateBadge state={task.state} />
        {task.branch && <code className="hint">{task.branch}</code>}
      </header>
      <ol className="timeline__list">
        {events.map((event) => (
          <li key={event.id} className={`event event--${event.data.kind}`}>
            <EventView data={event.data} task={task} />
          </li>
        ))}
      </ol>
      <TaskActions task={task} studio={studio} />
      {studio.error && (
        <p className="callout callout--error" role="alert">
          {t('error.title')}: {studio.error}
        </p>
      )}
      <div ref={end} />
    </div>
  );
}

function EventView({ data, task }: { data: TaskEventData; task: Task }) {
  const { t, locale } = useI18n();
  switch (data.kind) {
    case 'user_message':
      return (
        <div className="bubble bubble--user">
          <span className="bubble__who">{t('event.you')}</span>
          <p className="prose">{data.text}</p>
        </div>
      );
    case 'context_packet':
      return (
        <section className="card" aria-label={t('packet.title')}>
          <h3>{t('packet.title')}</h3>
          <p>{t('packet.body', { billing: data.packet.billing ?? '—' })}</p>
          <h4>{t('packet.folders')}</h4>
          <ul className="mono-list">
            {data.packet.folders.map((f) => (
              <li key={f}>
                <code>{f}</code>
              </li>
            ))}
          </ul>
          {(data.packet.suggestedFiles?.length ?? 0) > 0 && (
            <>
              <h4>{t('packet.suggested')}</h4>
              <ul className="mono-list">
                {data.packet.suggestedFiles!.map((f) => (
                  <li key={`${f.repo}/${f.path}`}>
                    <code>
                      {f.repo}/{f.path}
                    </code>
                  </li>
                ))}
              </ul>
            </>
          )}
          {(data.packet.memories?.length ?? 0) > 0 && (
            <>
              <h4>{t('packet.memories')}</h4>
              <ul className="mono-list">
                {data.packet.memories!.map((m) => (
                  <li key={m.id}>
                    <span className="badge badge--info">{t(`memory.kind.${m.kind}` as MessageKey)}</span> {m.text}
                  </li>
                ))}
              </ul>
            </>
          )}
          {data.packet.mode && (
            <p className="hint">
              {t('packet.mode', {
                intent: t(`intent.${data.packet.mode.intent}` as MessageKey),
                strategy: t(`strategy.${data.packet.mode.strategy}` as MessageKey),
                preset: t(`preset.${data.packet.mode.preset}` as MessageKey),
              })}
              {data.packet.mode.roles.length > 0 && ` · ${data.packet.mode.roles.map((r) => t(`role.${r}` as MessageKey)).join(', ')}`}
            </p>
          )}
          {data.packet.models && <p className="hint">{t('packet.models', data.packet.models)}</p>}
          <p className="hint">{t('packet.language', { language: data.packet.replyLanguage === 'Turkish' ? LOCALE_NAMES.tr : data.packet.replyLanguage === 'English' ? LOCALE_NAMES.en : data.packet.replyLanguage })}</p>
          <details>
            <summary>{t('packet.prompt')}</summary>
            <pre className="pre">{data.packet.prompt}</pre>
          </details>
        </section>
      );
    case 'agent_text':
      return (
        <div className="bubble">
          <span className="bubble__who">{t(`agent.${data.agent}`)}</span>
          <p className="prose">{data.text}</p>
        </div>
      );
    case 'tool':
      return (
        <p className={`tool tool--${data.decision}`}>
          {data.stream && <span className="badge badge--neutral">{data.stream}</span>}
          <code>{data.summary}</code>
          {data.decision === 'deny' && <span className="badge badge--error">{t('tool.denied')}</span>}
        </p>
      );
    case 'plan':
      return (
        <section className="card card--plan" aria-label={t('plan.title')}>
          <h3>{t('plan.title')}</h3>
          <pre className="prose prose--plan">{data.text}</pre>
        </section>
      );
    case 'preflight':
      return (
        <section className="card" aria-label={t('preflight.title')}>
          <h3>{t('preflight.title')}</h3>
          <ul className="mono-list">
            {data.results.map((r) => (
              <li key={r.repo}>
                {r.ok ? (
                  <span className="ok">
                    {t('preflight.ok', { repo: r.repo.split('/').pop() ?? r.repo })}
                    {r.dirty.length > 0 && ` · ${t('preflight.dirty', { count: r.dirty.length })}`}
                  </span>
                ) : (
                  r.problems.map((p) => (
                    <span key={p.code} className="problem">
                      {r.repo.split('/').pop()}: {t(`problem.${p.code}` as MessageKey, { detail: p.detail ?? '' })}
                    </span>
                  ))
                )}
              </li>
            ))}
          </ul>
        </section>
      );
    case 'answer':
      return (
        <section className="card card--plan" aria-label={t('answer.title')}>
          <h3>{t('answer.title')}</h3>
          <pre className="prose prose--plan">{data.text}</pre>
        </section>
      );
    case 'alt_plan':
      return (
        <section className="card" aria-label={t('altplan.title', { agent: data.agent === 'merged' ? t('altplan.merged') : t(`agent.${data.agent}`) })}>
          <h3>
            {t('altplan.title', { agent: data.agent === 'merged' ? t('altplan.merged') : t(`agent.${data.agent}`) })}
            {task.state === 'awaiting_approval' && <ChoosePlan task={task} agent={data.agent} />}
          </h3>
          <details>
            <summary className="hint">{data.text.slice(0, 120)}…</summary>
            <pre className="prose prose--plan">{data.text}</pre>
          </details>
        </section>
      );
    case 'critique':
      return (
        <section className="card" aria-label={t('critique.title', { agent: t(`agent.${data.agent}`) })}>
          <h3>{t('critique.title', { agent: t(`agent.${data.agent}`) })}</h3>
          <p className="prose">{data.text}</p>
        </section>
      );
    case 'workstreams':
      return (
        <section className="card" aria-label={t('workstreams.title')}>
          <h3>{t('workstreams.title')}</h3>
          <p className="hint">{t('workstreams.body')}</p>
          <ul className="mono-list">
            {data.streams.map((s) => (
              <li key={s.name}>
                <strong>{s.name}</strong>: <code>{s.paths.map((p) => p.split('/').slice(-2).join('/')).join(', ')}</code>
              </li>
            ))}
          </ul>
        </section>
      );
    case 'external_edit':
      return (
        <p className="callout callout--warn" role="status">
          <strong>{t('external.title', { path: data.path.split('/').slice(-2).join('/') })}</strong> {data.owned ? t('external.owned') : t('external.unowned')}
        </p>
      );
    case 'resumed':
      return <p className="note">{t('resumed.title', { phase: t(`state.${data.phase}` as MessageKey) })}</p>;
    case 'branch':
      return <p className="note">{t('branch.event', { repo: data.repo, branch: data.branch, action: t(`branch.${data.action}` as MessageKey) })}</p>;
    case 'review':
      return (
        <section className="card" aria-label={t('review.title', { round: data.round + 1 })}>
          <h3>{t('review.title', { round: data.round + 1 })}</h3>
          {data.summary && <p className="prose">{data.summary}</p>}
          {data.findings.length === 0 ? (
            <p className="hint">{t('review.none')}</p>
          ) : (
            <ul className="findings">
              {data.findings.map((f, i) => (
                <li key={i} className={`finding finding--${f.severity}`}>
                  <div className="finding__head">
                    <span className={`badge badge--sev-${f.severity}`}>{t(`severity.${f.severity}`)}</span>
                    <code>
                      {f.file}
                      {f.line !== null ? `:${f.line}` : ''}
                    </code>
                  </div>
                  <dl>
                    <dt>{t('finding.evidence')}</dt>
                    <dd>{f.evidence}</dd>
                    <dt>{t('finding.impact')}</dt>
                    <dd>{f.impact}</dd>
                    <dt>{t('finding.fix')}</dt>
                    <dd>{f.fix}</dd>
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </section>
      );
    case 'tests':
      return data.command ? (
        <section className="card" aria-label={t('tests.title', { repo: data.repo })}>
          <h3>
            {t('tests.title', { repo: data.repo })}{' '}
            <span className={`badge badge--${data.exitCode === 0 ? 'ok' : 'error'}`}>{data.exitCode === 0 ? t('tests.pass') : t('tests.fail', { code: String(data.exitCode) })}</span>
          </h3>
          <code className="hint">$ {data.command}</code>
          <details>
            <summary>{t('terminal.title')}</summary>
            <pre className="pre">{data.output}</pre>
          </details>
        </section>
      ) : (
        <p className="note">{t('tests.none', { repo: data.repo })}</p>
      );
    case 'usage':
      return (
        <p className="note">
          {t('usage.line', {
            agent: t(`agent.${data.agent}`),
            input: formatNumber(data.input, locale),
            output: formatNumber(data.output, locale),
            cache: formatNumber(data.cacheRead + data.cacheWrite, locale),
          })}
        </p>
      );
    case 'state':
      return null;
    case 'stopped':
      return (
        <p className="callout callout--warn" role="status">
          <strong>{t('stopped.title', { agent: t(`agent.${data.agent}`) })}</strong> {reasonText(t, data.reason)}
        </p>
      );
    case 'error': {
      const queue = data.message.startsWith('queue:');
      return (
        <p className="callout callout--error" role="status">
          {queue ? t('error.queue', { title: data.message.slice(6) }) : data.message === 'interrupted' ? t('reason.interrupted') : `${t('error.title')}: ${data.message}`}
        </p>
      );
    }
    default:
      return task ? null : null;
  }
}

function ChoosePlan({ task, agent }: { task: Task; agent: string }) {
  const { t } = useI18n();
  return (
    <button type="button" className="button button--small" onClick={() => void window.synapse.request('tasks.choosePlan', { taskId: task.id, agent })}>
      {t('altplan.choose')}
    </button>
  );
}

function TaskActions({ task, studio }: { task: Task; studio: Studio }) {
  const { t } = useI18n();
  const act = (action: Parameters<Studio['act']>[0]) => () => void studio.act(action, task.id);
  const working = ACTIVE_STATES.includes(task.state);
  const agentFor = task.state === 'reviewing' ? 'codex' : 'claude';
  return (
    <div className="actions" role="group" aria-label={t('inspector.approvals')}>
      {task.state === 'draft' && (
        <>
          <button type="button" className="button button--primary" onClick={act('startPlanning')}>
            {t('packet.confirm')}
          </button>
          <button type="button" className="button" onClick={act('cancel')}>
            {t('task.cancel')}
          </button>
        </>
      )}
      {task.state === 'awaiting_approval' && (
        <>
          <p className="hint actions__hint">{t('plan.approveHint')}</p>
          <button type="button" className="button button--primary" onClick={act('approve')}>
            {t('plan.approve')}
          </button>
          <button type="button" className="button" onClick={act('planOnly')}>
            {t('plan.planOnly')}
          </button>
          <button type="button" className="button" onClick={act('cancel')}>
            {t('task.cancel')}
          </button>
        </>
      )}
      {task.state === 'blocked' && (
        <>
          <button type="button" className="button button--primary" onClick={act(task.interruptedPhase ? 'resume' : 'approve')}>
            {task.interruptedPhase ? t('task.resume') : t('task.retry')}
          </button>
          <button type="button" className="button" onClick={act('cancel')}>
            {t('task.cancel')}
          </button>
        </>
      )}
      {task.state === 'needs_decision' && (
        <>
          <button type="button" className="button button--primary" onClick={act('acceptFindings')}>
            {t('task.acceptFindings')}
          </button>
          <button type="button" className="button" onClick={act('cancel')}>
            {t('task.cancel')}
          </button>
        </>
      )}
      {working && (
        <>
          <span className="working" role="status">
            <span className="spinner" aria-hidden="true" />
            {t('agent.working', { agent: task.state === 'testing' ? 'Synapse' : t(`agent.${agentFor}`) })}
          </span>
          <button type="button" className="button" onClick={act('cancel')}>
            {t('task.cancel')}
          </button>
        </>
      )}
      {task.state === 'ready' && <p className="callout callout--ok">{t('ready.body', { branch: task.branch ?? '' })}</p>}
      {task.state === 'planned' && <p className="callout callout--ok">{t('planned.body')}</p>}
    </div>
  );
}
