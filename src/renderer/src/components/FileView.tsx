import { useEffect, useState } from 'react';
import type { FileContent } from '@shared/files';
import { useI18n } from '../i18n';
import { highlight, type Token } from '../highlight';

/** Read-only file viewer with line numbers and VS Code syntax colours. */
export function FileView({ repoId, path, stamp }: { repoId: string; path: string; stamp?: number }) {
  const { t } = useI18n();
  const [file, setFile] = useState<FileContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokens, setTokens] = useState<Token[][] | null>(null);
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme !== 'light');
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(document.documentElement.dataset.theme !== 'light'));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setFile(null);
    setError(null);
    setTokens(null);
  }, [repoId, path]);
  useEffect(() => {
    // Read again when agents report work, so an open file never shows old content.
    let live = true;
    window.synapse.request('files.read', { repoId, path }).then(
      (next) => live && setFile((prev) => (prev && prev.text === next.text ? prev : next)),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [repoId, path, stamp]);
  useEffect(() => {
    if (!file?.text) return;
    let live = true;
    void highlight(file.text, path, dark).then((lines) => live && setTokens(lines), () => undefined);
    return () => {
      live = false;
    };
  }, [file, path, dark]);
  if (error) return <p className="callout callout--error">{error}</p>;
  if (!file) return <p className="hint file__loading">{t('agent.checking')}</p>;
  if (file.text === null) return <p className="empty empty--center">{file.reason === 'secret' ? t('files.secret') : t('files.binary')}</p>;
  const lines: Token[][] = (tokens && tokens.length === file.text.split('\n').length ? tokens : null) ?? file.text.split('\n').map((line) => [{ content: line }]);
  return (
    <div className="file" data-testid="file-view">
      <pre className="file__code">
        {lines.map((line, i) => (
          <span key={i} className="file__line">
            <span className="file__num" aria-hidden="true">
              {i + 1}
            </span>
            {line.length === 0 || (line.length === 1 && line[0]!.content === '')
              ? ' '
              : line.map((tok, j) => (
                  <span key={j} style={{ color: tok.color, fontStyle: tok.fontStyle && tok.fontStyle & 1 ? 'italic' : undefined }}>
                    {tok.content}
                  </span>
                ))}
          </span>
        ))}
      </pre>
      {file.truncated && <p className="hint">{t('files.truncated')}</p>}
    </div>
  );
}
