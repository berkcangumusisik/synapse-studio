import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { foldForSearch } from '@shared/i18n';
import { useI18n } from '../i18n';
import { Dialog } from './Dialog';

export interface PaletteCommand {
  id: string;
  label: string;
  /** Extra search terms. Include both languages so a command is found whatever the interface language. */
  keywords: string[];
  shortcut?: string;
  run: () => void;
}

export function CommandPalette({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: PaletteCommand[] }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelected(0);
      requestAnimationFrame(() => input.current?.focus());
    }
  }, [open]);

  const results = useMemo(() => {
    const terms = foldForSearch(query).split(/\s+/).filter(Boolean);
    if (terms.length === 0) return commands;
    return commands.filter((cmd) => {
      const haystack = foldForSearch([cmd.label, ...cmd.keywords].join(' '));
      return terms.every((term) => haystack.includes(term));
    });
  }, [commands, query]);

  const execute = (command: PaletteCommand | undefined) => {
    if (!command) return;
    onClose();
    command.run();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setSelected((index) => (results.length ? (index + delta + results.length) % results.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      execute(results[selected]);
    }
  };

  const activeId = results[selected] ? `palette-option-${results[selected]!.id}` : undefined;

  return (
    <Dialog open={open} onClose={onClose} labelledBy="palette-title" className="palette">
      <h2 id="palette-title" className="sr-only">
        {t('palette.title')}
      </h2>
      <input
        ref={input}
        className="palette__input"
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={activeId}
        aria-autocomplete="list"
        placeholder={t('palette.placeholder')}
        aria-label={t('palette.placeholder')}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelected(0);
        }}
        onKeyDown={onKeyDown}
      />
      <ul id="palette-list" role="listbox" className="palette__list" aria-label={t('palette.title')}>
        {results.length === 0 && <li className="empty palette__empty">{t('palette.empty')}</li>}
        {results.map((command, index) => (
          <li
            key={command.id}
            id={`palette-option-${command.id}`}
            role="option"
            aria-selected={index === selected}
            className="palette__option"
            onMouseEnter={() => setSelected(index)}
            onClick={() => execute(command)}
          >
            <span>{command.label}</span>
            {command.shortcut && <kbd>{command.shortcut}</kbd>}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
