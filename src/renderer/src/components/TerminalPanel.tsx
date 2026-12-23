import { useCallback, useEffect, useRef, useState } from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import type { Repository } from '@shared/tasks';
import type { TerminalInfo } from '@shared/terminal';
import { useI18n } from '../i18n';
import { Icon } from './Icon';

// Output of commands Synapse runs (tests). ANSI colour codes are stripped here; agents' own shell access is
// off, so nothing in it comes from an agent.
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** The user's shells, and the output of the commands Synapse runs, as tabs. */
export function TerminalPanel({ open, onToggle, output, job, repos, repoId }: { open: boolean; onToggle: () => void; output: string; /** A command the user chose to run in a terminal of their own. */ job: { repoId: string; command: string; n: number } | null; repos: Repository[]; /** Where a new terminal starts. */ repoId: string | null }) {
  const { t } = useI18n();
  const [terminals, setTerminals] = useState<TerminalInfo[]>([]);
  const [active, setActive] = useState<string>('output');
  const [error, setError] = useState<string | null>(null);
  const body = useRef<HTMLPreElement>(null);
  const starting = useRef(false);

  const add = useCallback(async () => {
    const repo = repos.find((r) => r.id === repoId) ?? repos[0];
    if (!repo || starting.current) return;
    starting.current = true;
    setError(null);
    try {
      const info = await window.synapse.terminal.create(repo.id, 100, 12);
      setTerminals((prev) => [...prev, info]);
      setActive(info.id);
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^.*Error: /, '') : String(err));
    } finally {
      starting.current = false;
    }
  }, [repos, repoId]);

  const close = useCallback((id: string) => {
    window.synapse.terminal.close(id);
    setTerminals((prev) => {
      const rest = prev.filter((x) => x.id !== id);
      setActive((now) => (now === id ? (rest.at(-1)?.id ?? 'output') : now));
      return rest;
    });
  }, []);

  const done = useRef(0);
  useEffect(() => {
    if (!job || job.n === done.current) return;
    done.current = job.n;
    void window.synapse.terminal.create(job.repoId, 100, 12).then(
      (info) => {
        setTerminals((prev) => [...prev, info]);
        setActive(info.id);
        window.synapse.terminal.write(info.id, `${job.command}\r`);
      },
      (err: Error) => setError(err.message),
    );
  }, [job]);

  // Opening the panel gives a ready shell, as in VS Code.
  const opened = useRef(false);
  useEffect(() => {
    if (open && !opened.current && terminals.length === 0 && !output && job?.n === (done.current || undefined)) void add();
    opened.current = open;
  }, [open, terminals.length, output, add]);
  useEffect(() => {
    if (body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [output, open, active]);

  return (
    <section className="terminal" aria-labelledby="terminal-title">
      <header className="terminal__header">
        <h2 id="terminal-title" className={open ? 'sr-only' : 'panel__heading'}>
          {t('terminal.title')}
        </h2>
        {open && (
          <div className="terminal__tabs" role="tablist" aria-label={t('terminal.title')}>
            {terminals.map((info) => (
              <div key={info.id} className={`terminal__tab ${active === info.id ? 'terminal__tab--active' : ''}`}>
                <button type="button" role="tab" aria-selected={active === info.id} onClick={() => setActive(info.id)}>
                  <Icon name="terminal" size={13} />
                  {info.shell}
                  {repos.length > 1 && <span className="terminal__repo">{info.repo}</span>}
                </button>
                <button type="button" className="terminal__close" onClick={() => close(info.id)} aria-label={t('terminal.close', { name: info.shell })} title={t('terminal.close', { name: info.shell })}>
                  <Icon name="close" size={12} />
                </button>
              </div>
            ))}
            <div className={`terminal__tab ${active === 'output' ? 'terminal__tab--active' : ''}`}>
              <button type="button" role="tab" aria-selected={active === 'output'} onClick={() => setActive('output')}>
                {t('terminal.output')}
              </button>
            </div>
            {repos.length > 0 && (
              <button type="button" className="icon-button icon-button--tiny" onClick={() => void add()} aria-label={t('terminal.new')} title={t('terminal.new')}>
                <Icon name="plus" size={14} />
              </button>
            )}
          </div>
        )}
        <button type="button" className="button button--ghost button--small" aria-expanded={open} aria-controls="terminal-body" onClick={onToggle}>
          {open ? t('terminal.collapse') : t('terminal.expand')}
        </button>
      </header>
      <div id="terminal-body" className="terminal__body" hidden={!open}>
        {error && (
          <p className="callout callout--error" role="alert">
            {t('error.title')}: {error}
          </p>
        )}
        {terminals.map((info) => (
          <Shell key={info.id} info={info} shown={open && active === info.id} onExit={close} />
        ))}
        {active === 'output' &&
          (output ? (
            <pre ref={body} className="terminal__output">
              {output.replace(ANSI, '')}
            </pre>
          ) : (
            <p className="empty">{t('terminal.empty')}</p>
          ))}
      </div>
    </section>
  );
}

function Shell({ info, shown, onExit }: { info: TerminalInfo; shown: boolean; onExit: (id: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<{ term: Terminal; fit: FitAddon } | null>(null);
  const visible = useRef(shown);
  visible.current = shown;

  useEffect(() => {
    let gone = false;
    // The shell may speak before the terminal has loaded.
    let early = '';
    const off = window.synapse.terminal.onEvent((event) => {
      if (event.id !== info.id) return;
      if ('exitCode' in event) onExit(info.id);
      else if (live.current) live.current.term.write(event.data);
      else early += event.data;
    });
    const resize = new ResizeObserver(() => {
      if (visible.current && host.current?.clientHeight) live.current?.fit.fit();
    });
    const theme = new MutationObserver(() => live.current && (live.current.term.options.theme = colors()));
    void Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/xterm/css/xterm.css')]).then(([{ Terminal }, { FitAddon }]) => {
      if (gone || !host.current) return;
      const term = new Terminal({ fontFamily: "'JetBrains Mono Variable', ui-monospace, Menlo, monospace", fontSize: 12.5, lineHeight: 1.25, cursorBlink: true, scrollback: 10_000, macOptionIsMeta: true, theme: colors() });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(host.current);
      term.onData((data) => window.synapse.terminal.write(info.id, data));
      term.onResize(({ cols, rows }) => window.synapse.terminal.resize(info.id, cols, rows));
      live.current = { term, fit };
      if (early) term.write(early);
      if (visible.current) {
        fit.fit();
        term.focus();
      }
      resize.observe(host.current);
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-variant'] });
    });
    return () => {
      gone = true;
      off();
      resize.disconnect();
      theme.disconnect();
      live.current?.term.dispose();
      live.current = null;
    };
  }, [info.id, onExit]);

  useEffect(() => {
    if (!shown || !live.current) return;
    live.current.fit.fit();
    live.current.term.focus();
  }, [shown]);

  return <div ref={host} className="terminal__shell" hidden={!shown} data-testid="shell" />;
}

/** VS Code's terminal colours on the palette's own background. */
function colors() {
  const css = getComputedStyle(document.documentElement);
  const get = (name: string) => css.getPropertyValue(name).trim();
  const light = document.documentElement.dataset.theme === 'light';
  return {
    background: get('--bg'),
    foreground: get('--text'),
    cursor: get('--text-strong'),
    selectionBackground: light ? '#add6ff' : '#264f78',
    ...(light
      ? { black: '#000000', red: '#cd3131', green: '#107c10', yellow: '#949800', blue: '#0451a5', magenta: '#bc05bc', cyan: '#0598bc', white: '#555555', brightBlack: '#666666', brightRed: '#cd3131', brightGreen: '#14ce14', brightYellow: '#b5ba00', brightBlue: '#0451a5', brightMagenta: '#bc05bc', brightCyan: '#0598bc', brightWhite: '#a5a5a5' }
      : { black: '#000000', red: '#cd3131', green: '#0dbc79', yellow: '#e5e510', blue: '#2472c8', magenta: '#bc3fbc', cyan: '#11a8cd', white: '#e5e5e5', brightBlack: '#666666', brightRed: '#f14c4c', brightGreen: '#23d18b', brightYellow: '#f5f543', brightBlue: '#3b8eea', brightMagenta: '#d670d6', brightCyan: '#29b8db', brightWhite: '#e5e5e5' }),
  };
}
