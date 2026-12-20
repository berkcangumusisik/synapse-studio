import { useEffect, useRef } from 'react';
import { useI18n } from '../i18n';

// Plain text output of commands Synapse runs (tests). ANSI colour codes are stripped; agents' own
// shell access is off, so nothing here comes from an agent.
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

export function TerminalPanel({ open, onToggle, output }: { open: boolean; onToggle: () => void; output: string }) {
  const { t } = useI18n();
  const body = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [output, open]);
  return (
    <section className="terminal" aria-labelledby="terminal-title">
      <header className="terminal__header">
        <h2 id="terminal-title" className="panel__heading">
          {t('terminal.title')}
        </h2>
        <button type="button" className="button button--ghost button--small" aria-expanded={open} aria-controls="terminal-body" onClick={onToggle}>
          {open ? t('terminal.collapse') : t('terminal.expand')}
        </button>
      </header>
      <div id="terminal-body" className="terminal__body" hidden={!open}>
        {output ? (
          <pre ref={body} className="terminal__output">
            {output.replace(ANSI, '')}
          </pre>
        ) : (
          <p className="empty">{t('terminal.empty')}</p>
        )}
      </div>
    </section>
  );
}
