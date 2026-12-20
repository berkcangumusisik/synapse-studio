import { useI18n } from '../i18n';

export function TerminalPanel({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { t } = useI18n();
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
        <p className="empty">{t('terminal.empty')}</p>
      </div>
    </section>
  );
}
