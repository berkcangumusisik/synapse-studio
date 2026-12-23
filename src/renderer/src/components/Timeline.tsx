import { useCallback, useEffect, useRef, useState } from 'react';
import type { EditDecision, Task, TaskEvent, TaskEventData } from '@shared/tasks';
import { ACTIVE_STATES } from '@shared/tasks';
import type { MessageKey } from '@shared/i18n';
import { formatNumber, LOCALE_NAMES } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { reasonText } from './Inspector';
import { StateBadge } from './StateBadge';
import { Dialog } from './Dialog';
import { Avatar, Icon } from './Icon';
import type { Repository } from '@shared/tasks';
import { Markdown } from './Markdown';
import { EditCard, locate } from './EditCard';
import type { OpenFile } from '../editor';
import { RoleMark } from './TeamList';
import { isDeveloperRole, type DeveloperRole } from '@shared/modes';

type ToolData = Extract<TaskEventData, { kind: 'tool' }>;
type UsageData = Extract<TaskEventData, { kind: 'usage' }>;
type Item = { key: string; data: TaskEventData } | { key: string; tools: ToolData[] } | { key: string; usage: UsageData[] };

/** Collapse runs of tool calls and usage lines so the conversation reads as messages, not logs. */
export function groupEvents(events: TaskEvent[]): Item[] {
  const items: Item[] = [];
  for (const event of events) {
    const last = items[items.length - 1];
    // Answers are shown on their edit card.
    if (event.data.kind === 'state' || event.data.kind === 'edit_answer') continue;
    if (event.data.kind === 'tool') {
      if (last && 'tools' in last) last.tools.push(event.data);
      else items.push({ key: String(event.id), tools: [event.data] });
    } else if (event.data.kind === 'usage') {
      if (last && 'usage' in last) last.usage.push(event.data);
      else items.push({ key: String(event.id), usage: [event.data] });
    } else items.push({ key: String(event.id), data: event.data });
  }
  return items;
}

/** The plan without its machine-readable part, which has its own card. */
const planText = (text: string) => text.replace(/```synapse-workstreams[\s\S]*?```/g, '').trim();

/** Show paths inside a connected repository as repo/relative, including the /private realpath form on macOS. */
export function shortPaths(text: string, repos: Pick<Repository, 'path' | 'name'>[]): string {
  let out = text;
  for (const repo of repos) {
    const base = repo.path.replace(/^\/private(?=\/)/, '');
    for (const prefix of [`/private${base}`, base]) out = out.split(`${prefix}/`).join(`${repo.name}/`).split(prefix).join(repo.name);
  }
  return out;
}

export function Timeline({ task, events, studio, onOpenFile }: { task: Task; events: TaskEvent[]; studio: Studio; onOpenFile: (file: OpenFile) => void }) {
  const { t } = useI18n();
  const lead = task.mode.intent === 'chat' ? task.mode.roles.find(isDeveloperRole) : undefined;
  const answers = new Map(events.flatMap((e) => (e.data.kind === 'edit_answer' ? [[e.data.id, e.data] as const] : [])));
  // Messages after which Claude changed files, in a chat that is not answering right now.
  const rewindable = new Set<number>();
  if (task.mode.intent === 'chat' && task.state === 'chat') {
    let message = 0;
    for (const e of events) {
      if (e.data.kind === 'user_message') message = e.id;
      else if (message && e.data.kind === 'edit' && (e.data.auto || ['allow', 'allow_all'].includes(answers.get(e.data.id)?.decision ?? ''))) rewindable.add(message);
    }
  }
  const [rewindTo, setRewindTo] = useState<number | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const shownTask = useRef<string | null>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    const scroller = end.current?.closest('.chat__scroll');
    if (!scroller) return;
    // Hiding the panel resets its scroll position. Only scrolling at an unchanged size is the reader's.
    let touched = -Infinity;
    const onInput = (e: Event) => {
      if (!(e instanceof PointerEvent) || e.buttons) touched = performance.now();
    };
    const inputs = ['wheel', 'touchmove', 'pointerdown', 'pointermove', 'keydown'] as const;
    for (const type of inputs) scroller.addEventListener(type, onInput, { passive: true });
    let height = scroller.clientHeight;
    let top = scroller.scrollTop;
    const onScroll = () => {
      if (scroller.clientHeight !== height || height === 0) return;
      const up = scroller.scrollTop < top;
      top = scroller.scrollTop;
      // Content that shrinks or grows also moves the view, so only the reader's own hand means "stop following".
      if (scroller.scrollHeight - top - height < 48) atBottom.current = true;
      else if (up && performance.now() - touched < 1000) atBottom.current = false;
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    // Stay at the end when the panel is shown again or its content grows after rendering.
    const observer = new ResizeObserver(() => {
      const shown = height === 0;
      height = scroller.clientHeight;
      if (height === 0) return;
      if (atBottom.current) scroller.scrollTop = scroller.scrollHeight;
      else if (shown) scroller.scrollTop = top;
    });
    observer.observe(scroller);
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      for (const type of inputs) scroller.removeEventListener(type, onInput);
      observer.disconnect();
    };
  }, []);
  useEffect(() => {
    // Follow new events only when the reader was already at the bottom or just opened this task.
    if (atBottom.current || shownTask.current !== task.id) {
      // Braces matter: scrollIntoView returns a Promise in current Chromium, which React must not treat as cleanup.
      void end.current?.scrollIntoView({ block: 'end' });
    }
    shownTask.current = task.id;
  }, [events.length, task.state, task.id, studio.streaming]);

  return (
    <div className="timeline" aria-live="polite" aria-relevant="additions">
      <header className="timeline__header">
        {lead && <RoleMark id={lead} size={18} />}
        <h2 className="timeline__title">{task.title}</h2>
        {task.state !== 'chat' && <StateBadge state={task.state} />}
        {task.branch && (
          <span className="sr-only">{task.branch}</span>
        )}
      </header>
      <ol className="timeline__list">
        {groupEvents(events).map((item) => (
          <li key={item.key} className={`event event--${'tools' in item ? 'tools' : 'usage' in item ? 'usage' : item.data.kind}`}>
            {'tools' in item ? (
              <ToolGroup tools={item.tools} repos={studio.repos} onOpenFile={onOpenFile} />
            ) : 'usage' in item ? null : item.data.kind === 'user_message' && rewindable.has(Number(item.key)) ? (
              <div className="msg-wrap">
                <EventView data={item.data} task={task} repos={studio.repos} />
                <button type="button" className="msg-wrap__rewind" onClick={() => setRewindTo(Number(item.key))} aria-label={t('rewind.button')} title={t('rewind.button')}>
                  <Icon name="history" size={14} />
                </button>
              </div>
            ) : item.data.kind === 'edit' ? (
              <EditItem data={item.data} answer={answers.get(item.data.id)} task={task} studio={studio} onOpenFile={onOpenFile} />
            ) : (
              <EventView data={item.data} task={task} repos={studio.repos} />
            )}
          </li>
        ))}
        {studio.streaming && (
          <li className="event event--agent_text" aria-live="off">
            <AgentText agent="claude" text={shortPaths(studio.streaming, studio.repos)} />
          </li>
        )}
      </ol>
      {task.mode.intent === 'chat' && (task.state === 'chatting' || task.state === 'reviewing') && (
        <Thinking key={`${task.state}-${events.filter((e) => e.data.kind === 'user_message').length}`} reviewing={task.state === 'reviewing'} />
      )}
      {studio.error && (
        <p className="callout callout--error" role="alert">
          {studio.error.startsWith('repo_busy:') ? t('error.repo_busy', { title: studio.error.slice(10) }) : `${t('error.title')}: ${studio.error}`}
        </p>
      )}
      <div ref={end} />
      <Dialog open={rewindTo !== null} onClose={() => setRewindTo(null)} labelledBy="rewind-title" className="confirm">
        <h2 id="rewind-title">{t('rewind.title')}</h2>
        <p className="hint">{t('rewind.body')}</p>
        <div className="confirm__actions">
          <button type="button" className="button" onClick={() => setRewindTo(null)}>
            {t('editor.cancel')}
          </button>
          <button
            type="button"
            className="button button--primary"
            onClick={() => {
              void studio.rewind(task.id, rewindTo!);
              setRewindTo(null);
            }}
          >
            {t('rewind.confirm')}
          </button>
        </div>
      </Dialog>
    </div>
  );
}

function EventView({ data, task, repos }: { data: TaskEventData; task: Task; repos: Repository[] }) {
  const { t, locale } = useI18n();
  switch (data.kind) {
    case 'user_message':
      return (
        <div className="msg msg--user">
          <span className="msg__prompt" aria-hidden="true">›</span>
          <span className="sr-only">{t('event.you')}: </span>
          <div>
            {data.image && <SentImage name={data.image} />}
            <p className="prose">{data.text}</p>
          </div>
        </div>
      );
    case 'context_packet':
      return (
        <section className="card card--packet" aria-label={t('packet.title')}>
          <details open={task.state === 'draft'} className="packet">
          <summary className="packet__summary">
            <h3>{t('packet.title')}</h3>
            <span className="packet__chips">
              <span className="chip chip--static">
                <Icon name="folder" size={12} />
                {data.packet.folders.length}
              </span>
              {data.packet.mode && <span className="chip chip--static">{t(`intent.${data.packet.mode.intent}` as MessageKey)}</span>}
              {data.packet.billing && <span className="chip chip--static">{data.packet.billing}</span>}
            </span>
          </summary>
          <p>{t('packet.body', { billing: data.packet.billing ?? '—' })}</p>
          <h4>{t('packet.folders')}</h4>
          <ul className="mono-list">
            {data.packet.folders.map((f) => (
              <li key={f}>
                <code title={f}>{shortPaths(f, repos)}</code>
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
          </details>
        </section>
      );
    case 'agent_text':
      return (
        <AgentText agent={data.agent} stream={data.stream} role={task.workstreams.find((s) => s.name === data.stream)?.role} text={shortPaths(data.text, repos)} />
      );
    case 'tool':
      return (
        <ToolRow tool={data} repos={repos} onOpenFile={() => undefined} />
      );
    case 'plan':
      return (
        <section className="card card--plan" aria-label={t('plan.title')}>
          <h3>{t('plan.title')}</h3>
          <Markdown text={planText(data.text)} />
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
          <Markdown text={data.text} />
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
            <Markdown text={planText(data.text)} />
          </details>
        </section>
      );
    case 'critique':
      return (
        <section className="card" aria-label={t('critique.title', { agent: t(`agent.${data.agent}`) })}>
          <h3>{t('critique.title', { agent: t(`agent.${data.agent}`) })}</h3>
          <Markdown text={data.text} />
        </section>
      );
    case 'workstreams':
      return (
        <section className="card" aria-label={t('workstreams.title')}>
          <h3>{t('workstreams.title')}</h3>
          <p className="hint">{t('workstreams.body', { count: data.streams.length })}</p>
          <ul className="mono-list">
            {data.streams.map((s) => (
              <li key={s.name} className="workstream">
                {s.role && <RoleMark id={s.role} size={18} />}
                <strong>{s.role ? `${t(`team.${s.role}`)} · ${s.name}` : s.name}</strong> <code>{s.paths.map((p) => p.split('/').slice(-2).join('/')).join(', ')}</code>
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
    case 'rewind':
      return (
        <p className="note">
          <Icon name="history" size={13} /> {t('rewind.done', { count: data.restored.length })}
          {data.skipped.length > 0 && ` ${t('rewind.skipped', { files: data.skipped.map((f) => shortPaths(f, repos)).join(', ') })}`}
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
      return <UsageLine usage={[data]} />;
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
          {queue ? t('error.queue', { title: data.message.slice(6) }) : data.message === 'interrupted' ? t('reason.interrupted') : data.message === 'no_changes' ? t('diff.empty') : data.message === 'session_lost' ? t('reason.session_lost') : `${t('error.title')}: ${data.message}`}
        </p>
      );
    }
    default:
      return task ? null : null;
  }
}

function EditItem({ data, answer, task, studio, onOpenFile }: { data: Extract<TaskEventData, { kind: 'edit' }>; answer?: Extract<TaskEventData, { kind: 'edit_answer' }>; task: Task; studio: Studio; onOpenFile: (file: OpenFile) => void }) {
  const { answerEdit } = studio;
  const taskId = task.id;
  const latest = useRef(answerEdit);
  latest.current = answerEdit;
  const onAnswer = useCallback((decision: EditDecision, feedback?: string) => void latest.current(taskId, data.id, decision, feedback), [taskId, data.id]);
  return <EditCard data={data} answer={answer} active={task.state === 'chat_waiting'} repos={studio.repos} onAnswer={onAnswer} onOpenFile={onOpenFile} />;
}

/** Agent prose, marked with ⏺ like Claude Code. The name is shown only when it is not simply Claude. */
function AgentText({ agent, text, stream, role }: { agent: 'claude' | 'codex'; text: string; stream?: string; role?: DeveloperRole }) {
  const { t } = useI18n();
  const named = agent !== 'claude' || stream;
  return (
    <div className={`msg msg--${agent}`}>
      <span className="msg__dot" aria-hidden="true">⏺</span>
      <div className="msg__body">
        <span className={named ? 'msg__who' : 'sr-only'}>
          {role ? <RoleMark id={role} size={16} /> : named && <Avatar who={agent} size={14} />}
          {role ? t(`team.${role}`) : t(`agent.${agent}`)}
          {stream ? ` · ${stream}` : ''}
        </span>
        <Markdown text={text} />
      </div>
    </div>
  );
}

/** The picture that went out with a message. Cleaned-up pictures simply no longer show. */
function SentImage({ name }: { name: string }) {
  const { t } = useI18n();
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void window.synapse.request('chat.image', { name }).then((url) => live && setSrc(url), () => undefined);
    return () => {
      live = false;
    };
  }, [name]);
  return src && <img className="msg__image" src={src} alt={t('mark.picture')} />;
}

/** The working line under a chat: what is happening, for how long, and how to stop it. */
function Thinking({ reviewing }: { reviewing: boolean }) {
  const { t } = useI18n();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="thinking" role="status">
      <span className="thinking__mark" aria-hidden="true">✻</span>
      <span>{reviewing ? t('chat.reviewing') : t('chat.thinking')}</span>
      <span className="thinking__meta" aria-hidden="true">
        {t('chat.elapsed', { seconds: String(seconds) })}
      </span>
    </p>
  );
}

function ToolRow({ tool, repos, onOpenFile }: { tool: ToolData; repos: Repository[]; onOpenFile: (file: OpenFile) => void }) {
  const { t } = useI18n();
  const target = tool.summary.startsWith(`${tool.name} `) ? tool.summary.slice(tool.name.length + 1) : '';
  const file = tool.decision === 'allow' ? locate(target, repos) : null;
  const text = file?.path ?? shortPaths(target, repos);
  return (
    <div className={`tool tool--${tool.decision}`}>
      <span className="tool__dot" aria-hidden="true">⏺</span>
      <span className="tool__call" title={text}>
        <strong>{tool.name}</strong>
        {text &&
          (file ? (
            <>
              (
              <button type="button" className="tool__file" onClick={() => onOpenFile(file)}>
                {text}
              </button>
              )
            </>
          ) : (
            <span className="tool__arg">({text})</span>
          ))}
      </span>
      {tool.stream && <span className="tool__stream">{tool.stream}</span>}
      {tool.decision === 'deny' && <span className="tool__denied">⎿ {t('tool.denied')}</span>}
    </div>
  );
}

function ToolGroup({ tools, repos, onOpenFile }: { tools: ToolData[]; repos: Repository[]; onOpenFile: (file: OpenFile) => void }) {
  const { t } = useI18n();
  const denied = tools.filter((tool) => tool.decision === 'deny').length;
  // A few calls read fine as they are; long runs fold into one line.
  if (tools.length <= 3) return <div className="tools__list tools__list--flat">{tools.map((tool, i) => <ToolRow key={i} tool={tool} repos={repos} onOpenFile={onOpenFile} />)}</div>;
  return (
    <details className="tools">
      <summary className="tools__summary">
        <span className="tool__dot" aria-hidden="true">⏺</span>
        <span>{t('tools.count', { count: tools.length })}</span>
        {denied > 0 && <span className="tool__denied">{t('tools.denied', { count: denied })}</span>}
        <Icon name="chevron" size={12} className="tools__chevron" />
      </summary>
      <div className="tools__list">
        {tools.map((tool, i) => (
          <ToolRow key={i} tool={tool} repos={repos} onOpenFile={onOpenFile} />
        ))}
      </div>
    </details>
  );
}

function UsageLine({ usage }: { usage: UsageData[] }) {
  const { t, locale } = useI18n();
  return (
    <p className="note note--usage">
      {usage.map((u, i) => (
        <span key={i}>
          {t('usage.line', {
            agent: t(`agent.${u.agent}`),
            input: formatNumber(u.input, locale),
            output: formatNumber(u.output, locale),
            cache: formatNumber(u.cacheRead + u.cacheWrite, locale),
          })}
        </span>
      ))}
    </p>
  );
}

function ChoosePlan({ task, agent }: { task: Task; agent: string }) {
  const { t } = useI18n();
  return (
    <button type="button" className="button button--small" onClick={() => void window.synapse.request('tasks.choosePlan', { taskId: task.id, agent })}>
      {t('altplan.choose')}
    </button>
  );
}

export function TaskActions({ task, studio }: { task: Task; studio: Studio }) {
  const { t } = useI18n();
  const act = (action: Parameters<Studio['act']>[0]) => () => void studio.act(action, task.id);
  const working = ACTIVE_STATES.includes(task.state);
  const agentFor = task.state === 'reviewing' ? 'codex' : 'claude';
  if (task.mode.intent === 'chat') return <ChatActions task={task} studio={studio} />;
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

/** After an answer: run the plan, or have Codex look at what changed. Only offered when there is something to act on. */
function ChatActions({ task, studio }: { task: Task; studio: Studio }) {
  const { t } = useI18n();
  if (task.state !== 'chat') return null;
  const events = studio.events.map((e) => e.data);
  const last = [...events].reverse().find((e) => e.kind === 'user_message' || e.kind === 'plan');
  const refused = new Set(events.flatMap((e) => (e.kind === 'edit_answer' && (e.decision === 'deny' || e.decision === 'expired') ? [e.id] : [])));
  const reviewed = events.map((e) => e.kind).lastIndexOf('review');
  const edited = events.some((e, i) => e.kind === 'edit' && i > reviewed && !refused.has(e.id));
  const review = [...events].reverse().find((e) => e.kind === 'review' || e.kind === 'user_message');
  if (last?.kind !== 'plan' && !edited && !(review?.kind === 'review' && review.findings.length)) return null;
  return (
    <div className="actions" role="group" aria-label={t('inspector.approvals')}>
      {last?.kind === 'plan' && (
        <button
          type="button"
          className="button button--primary"
          onClick={() => void studio.chatOptions(task.id, { permission: 'ask' }).then(() => studio.sendChat(task.id, t('chat.runPlanMessage')))}
        >
          {t('chat.runPlan')}
        </button>
      )}
      {review?.kind === 'review' && review.findings.length > 0 && (
        <button type="button" className="button button--primary" onClick={() => void studio.sendChat(task.id, `${t('chat.fixMessage')}\n\n${review.findings.map((f) => `- [${f.severity}] ${f.file}${f.line === null ? '' : `:${f.line}`} — ${f.evidence} ${f.fix}`).join('\n')}`)}>
          {t('chat.fix')}
        </button>
      )}
      {edited && (
        <button type="button" className="button" onClick={() => void studio.reviewChat(task.id)}>
          <Avatar who="codex" size={14} />
          {t('chat.review')}
        </button>
      )}
    </div>
  );
}
