import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { highlight, type Token } from '../highlight';
import { parseMarkdown } from '../markdown';

// A small Markdown renderer for agent replies. It builds React elements, never HTML strings, so nothing an
// agent writes can become markup. Links show their address and are not clickable.

const INLINE = /(`+)([\s\S]+?)\1|\*\*([\s\S]+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w*])\*([^*\n]+)\*(?![\w*])/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = m.index;
    if (m[2] !== undefined) out.push(<code key={key}>{m[2]}</code>);
    else if (m[3] !== undefined) out.push(<strong key={key}>{inline(m[3])}</strong>);
    else if (m[4] !== undefined) out.push(<span key={key} className="md__link" title={m[5]}>{m[4]}</span>);
    else out.push(<em key={key}>{m[6]}</em>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [tokens, setTokens] = useState<Token[][] | null>(null);
  useEffect(() => {
    let live = true;
    const names: Record<string, string> = { typescript: 'ts', javascript: 'js', python: 'py', rust: 'rs', shell: 'sh', kotlin: 'kt' };
    void highlight(text, `x.${names[lang] ?? lang}`, document.documentElement.dataset.theme !== 'light').then((t) => live && setTokens(t), () => undefined);
    return () => {
      live = false;
    };
  }, [lang, text]);
  return (
    <pre className="md__code">
      <code>
        {tokens
          ? tokens.map((line, i) => (
              <span key={i}>
                {line.map((tok, j) => (
                  <span key={j} style={{ color: tok.color }}>
                    {tok.content}
                  </span>
                ))}
                {'\n'}
              </span>
            ))
          : text}
      </code>
    </pre>
  );
}

export function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <div className="md">
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'code':
            return <CodeBlock key={i} lang={b.lang} text={b.text} />;
          case 'heading':
            return (
              <p key={i} className={`md__h md__h--${Math.min(3, b.level)}`} role="heading" aria-level={Math.min(6, b.level + 2)}>
                {inline(b.text)}
              </p>
            );
          case 'list': {
            const List = b.ordered ? 'ol' : 'ul';
            return (
              <List key={i} start={b.ordered ? b.start : undefined}>
                {b.items.map((item, j) => (
                  <li key={j} style={item.depth ? { marginLeft: item.depth * 16 } : undefined}>
                    {inline(item.text)}
                  </li>
                ))}
              </List>
            );
          }
          case 'table':
            return (
              <div key={i} className="md__table">
                <table>
                  <thead>
                    <tr>{b.rows[0]!.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr>
                  </thead>
                  <tbody>
                    {b.rows.slice(1).map((row, r) => (
                      <tr key={r}>{row.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'quote':
            return <blockquote key={i}>{inline(b.text)}</blockquote>;
          case 'rule':
            return <hr key={i} />;
          default:
            return <p key={i}>{inline(b.text)}</p>;
        }
      })}
    </div>
  );
}
