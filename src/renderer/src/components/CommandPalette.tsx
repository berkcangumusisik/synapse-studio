import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { foldForSearch } from '@shared/i18n';
import type { Repository } from '@shared/tasks';
import { useI18n } from '../i18n';
import { fuzzyFind } from '../fuzzy';
import { Dialog } from './Dialog';
import { FileIcon } from './FileIcon';

export interface PaletteCommand {
  id: string;
  label: string;
  /** Extra search terms. Include both languages so a command is found whatever the interface language. */
  keywords: string[];
  shortcut?: string;
  run: () => void;
}
export type PaletteMode = 'commands' | 'files';
interface FileHit {
  repo: Repository;
  path: string;
}

const LIMIT = 60;

/** Command palette and quick open in one box, as in VS Code: ">" at the start switches from files to commands. */
export function CommandPalette({
  mode,
  onClose,
  commands,
  repos,
  recent,
  onOpenFile,
}: {
  mode: PaletteMode | null;
  onClose: () => void;
  commands: PaletteCommand[];
  repos: Repository[];
  /** Keys of files opened lately, newest first. */
  recent: string[];
  onOpenFile: (file: { repoId: string; path: string; line?: number }) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [files, setFiles] = useState<FileHit[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const showFiles = mode === 'files' && !query.startsWith('>');

  useEffect(() => {
    if (!mode) return;
    setQuery('');
    setSelected(0);
    requestAnimationFrame(() => input.current?.focus());
    if (mode !== 'files') return;
    let live = true;
    void Promise.all(repos.map((repo) => window.synapse.request('files.paths', { repoId: repo.id }).then((paths) => paths.map((path) => ({ repo, path })), () => []))).then((all) => live && setFiles(all.flat()));
    return () => {
      live = false;
    };
    // The list is read each time the box opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // "name:12" opens the file at line 12.
  const line = showFiles ? /:(\d+)$/.exec(query)?.[1] : undefined;
  const fileHits = useMemo(() => {
    if (!showFiles) return [];
    const text = query.replace(/:\d*$/, '').trim();
    if (text) return fuzzyFind(text, files, (f) => f.path, LIMIT);
    const rank = new Map(recent.map((key, i) => [key, i]));
    return files.filter((f) => rank.has(`${f.repo.id}/${f.path}`)).sort((a, b) => rank.get(`${a.repo.id}/${a.path}`)! - rank.get(`${b.repo.id}/${b.path}`)!).slice(0, LIMIT);
  }, [showFiles, query, files, recent]);
  const commandHits = useMemo(() => {
    if (showFiles) return [];
    const terms = foldForSearch(query.replace(/^>/, '')).split(/\s+/).filter(Boolean);
    if (terms.length === 0) return commands;
    return commands.filter((cmd) => {
      const haystack = foldForSearch([cmd.label, ...cmd.keywords].join(' '));
      return terms.every((term) => haystack.includes(term));
    });
  }, [commands, query, showFiles]);
  const count = showFiles ? fileHits.length : commandHits.length;

  const execute = (index: number) => {
    const file = fileHits[index];
    const command = commandHits[index];
    if (!file && !command) return;
    onClose();
    if (file) onOpenFile({ repoId: file.repo.id, path: file.path, ...(line ? { line: Number(line) } : {}) });
    else command!.run();
  };
  const move = (delta: number) => {
    if (!count) return;
    const next = (selected + delta + count) % count;
    setSelected(next);
    list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      execute(selected);
    }
  };
  const title = mode === 'files' ? t('palette.files') : t('palette.title');
  const placeholder = mode === 'files' ? t('palette.filesPlaceholder') : t('palette.placeholder');

  return (
    <Dialog open={mode !== null} onClose={onClose} labelledBy="palette-title" className="palette">
      <h2 id="palette-title" className="sr-only">
        {title}
      </h2>
      <input
        ref={input}
        className="palette__input"
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={count ? `palette-option-${selected}` : undefined}
        aria-autocomplete="list"
        placeholder={placeholder}
        aria-label={placeholder}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelected(0);
        }}
        onKeyDown={onKeyDown}
      />
      <ul id="palette-list" ref={list} role="listbox" className="palette__list" aria-label={title}>
        {count === 0 && <li className="empty palette__empty">{showFiles && !query ? t('palette.filesHint') : t('palette.empty')}</li>}
        {(showFiles ? fileHits : commandHits).map((hit, index) => {
          const option = {
            id: `palette-option-${index}`,
            role: 'option' as const,
            'aria-selected': index === selected,
            className: 'palette__option',
            onMouseMove: () => setSelected(index),
            onClick: () => execute(index),
          };
          if ('path' in hit) {
            const name = hit.path.split('/').pop()!;
            return (
              <li key={`${hit.repo.id}/${hit.path}`} {...option}>
                <FileIcon name={name} />
                <span>{name}</span>
                <span className="palette__path">
                  {repos.length > 1 ? `${hit.repo.name}/` : ''}
                  {hit.path.slice(0, -name.length).replace(/\/$/, '')}
                </span>
              </li>
            );
          }
          return (
            <li key={hit.id} {...option}>
              <span>{hit.label}</span>
              {hit.shortcut && <kbd>{hit.shortcut}</kbd>}
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
