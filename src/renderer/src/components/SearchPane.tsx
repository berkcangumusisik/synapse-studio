import { useEffect, useMemo, useRef, useState } from 'react';
import type { TextSearchResult } from '@shared/project';
import { useI18n } from '../i18n';
import type { OpenFile } from '../editor';
import type { Studio } from '../studio';
import { FileIcon } from './FileIcon';
import { Icon } from './Icon';
import { EmptyState } from './Page';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Find in files as you type, grouped by file; a click opens the line. */
export function SearchPane({ studio, onOpenFile }: { studio: Studio; onOpenFile: (file: OpenFile) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [include, setInclude] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [result, setResult] = useState<TextSearchResult | null>(null);
  const [searched, setSearched] = useState('');
  const latest = useRef(0);

  useEffect(() => {
    const run = ++latest.current;
    if (!text.trim()) return setResult(null);
    const timer = setTimeout(() => {
      void window.synapse.request('search.text', { text, include, matchCase, wholeWord, regex }).then(
        (r) => {
          if (run !== latest.current) return;
          setResult(r);
          setSearched(text);
        },
        () => undefined,
      );
    }, 180);
    return () => clearTimeout(timer);
  }, [text, include, matchCase, wholeWord, regex]);

  const pattern = useMemo(() => {
    try {
      const body = regex ? searched : escape(searched);
      return body ? new RegExp(wholeWord ? `\\b(?:${body})\\b` : body, matchCase ? 'g' : 'gi') : null;
    } catch {
      return null; // git accepts a few patterns that JavaScript does not; results show without highlights
    }
  }, [searched, regex, wholeWord, matchCase]);
  const count = result?.files.reduce((n, f) => n + f.matches.length, 0) ?? 0;
  const toggles = [
    { on: matchCase, set: setMatchCase, text: 'Aa', label: t('search.case') },
    { on: wholeWord, set: setWholeWord, text: 'ab', label: t('search.word') },
    { on: regex, set: setRegex, text: '.*', label: t('search.regex') },
  ];

  return (
    <div className="search">
      <div className="search__box" role="search">
        <Icon name="search" size={16} />
        <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t('project.search')} aria-label={t('project.search')} spellCheck={false} />
        {toggles.map((x) => (
          <button key={x.text} type="button" className={`search__toggle ${x.text === 'ab' ? 'search__toggle--word' : ''}`} aria-pressed={x.on} aria-label={x.label} title={x.label} onClick={() => x.set(!x.on)}>
            {x.text}
          </button>
        ))}
        <span className="search__divider" aria-hidden="true" />
        <input className="search__include" value={include} onChange={(e) => setInclude(e.target.value)} placeholder={t('search.include')} aria-label={t('search.include')} spellCheck={false} />
      </div>
      {!result && (
        <EmptyState icon="search" title={t('search.emptyTitle')} body={t('search.emptyBody')} />
      )}
      {result && (
        <>
          <p className="search__count" role="status">
            {result.badPattern ? t('search.badPattern') : count === 0 ? t('project.search.empty') : t('search.count', { count, files: result.files.length })}
            {result.truncated && ` ${t('search.truncated')}`}
          </p>
          <div className="search__results">
            {result.files.map((file) => {
              const name = file.path.split('/').pop()!;
              return (
                <details key={`${file.repoId}/${file.path}`} className="search-file" open>
                  <summary>
                    <Icon name="chevron" size={13} className="tools__chevron" />
                    <FileIcon name={name} />
                    <span className="search-file__name">{name}</span>
                    <span className="search-file__path">
                      {studio.repos.length > 1 ? `${file.repo}/` : ''}
                      {file.path.split('/').slice(0, -1).join('/')}
                    </span>
                    <span className="search-file__count">{file.matches.length}</span>
                  </summary>
                  <ul>
                    {file.matches.map((m) => (
                      <li key={m.line}>
                        <button type="button" onClick={() => onOpenFile({ repoId: file.repoId, path: file.path, line: m.line })}>
                          <span className="search-file__line">{m.line}</span>
                          <code>
                            <Marked text={m.text.trimStart()} pattern={pattern} />
                          </code>
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              );
            })}
          </div>
        </>
      )}
      <footer className="search__index">
        {studio.repos.map((repo) => {
          const status = studio.indexStatus[repo.id];
          return (
            <span key={repo.id}>
              {repo.name}{' '}
              <span data-testid={`index-${repo.id}`}>{t(`project.index.status.${status?.status ?? 'none'}`, { files: status?.files ?? 0, skipped: status?.skipped ?? 0 })}</span>
              <button type="button" className="icon-button icon-button--tiny" onClick={() => void studio.reindex(repo.id)} disabled={status?.status === 'indexing'} aria-label={t('project.index.update')} title={t('project.index.update')}>
                <Icon name="refresh" size={12} />
              </button>
            </span>
          );
        })}
      </footer>
    </div>
  );
}

function Marked({ text, pattern }: { text: string; pattern: RegExp | null }) {
  if (!pattern) return text;
  const out = [];
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    if (!m[0]) break;
    out.push(text.slice(last, m.index), <mark key={m.index}>{m[0]}</mark>);
    last = m.index + m[0].length;
  }
  return [...out, text.slice(last)];
}
