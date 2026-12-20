import { CODICONS } from './codicons';
import { BRANDS } from './brands';

/** VS Code's Codicons, inlined as SVG paths (no icon font, no network). */
export type IconName = keyof typeof CODICONS;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  const icon = CODICONS[name];
  return (
    <svg className={`icon ${className ?? ''}`} width={size} height={size} viewBox={icon.vb} fill="currentColor" aria-hidden="true" focusable="false">
      {icon.p.map(([d, rule], i) => (
        <path key={i} d={d} fillRule={(rule ?? undefined) as 'evenodd' | 'nonzero' | undefined} clipRule={(rule ?? undefined) as 'evenodd' | 'nonzero' | undefined} />
      ))}
    </svg>
  );
}

type Brand = keyof typeof BRANDS;

/** A product's own mark: Claude, OpenAI (Codex / ChatGPT) or GitHub. */
export function BrandMark({ brand, size = 16, className }: { brand: Brand; size?: number; className?: string }) {
  const mark = BRANDS[brand];
  return (
    <svg className={`brand brand--${brand} ${className ?? ''}`} width={size} height={size} viewBox={mark.vb} fill="currentColor" fillRule={brand === 'openai' ? 'evenodd' : undefined} aria-hidden="true" focusable="false">
      {mark.p.map(([d, fill], i) => (
        <path key={i} d={d} fill={fill ?? undefined} />
      ))}
    </svg>
  );
}

/** The Synapse mark: a plain monochrome glyph, two nodes joined through a hub. */
export function Logo({ size = 16 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true" focusable="false">
      <circle cx="3.5" cy="4" r="2" />
      <circle cx="12.5" cy="4" r="2" />
      <circle cx="8" cy="12.5" r="2" />
      <path d="M5.2 5.1 8 8l2.8-2.9M8 8v2.5" strokeLinecap="round" />
    </svg>
  );
}

/** The agent's product mark; the user gets a plain account glyph. */
export function Avatar({ who, size = 16 }: { who: 'claude' | 'codex' | 'synapse' | 'user'; size?: number }) {
  if (who === 'claude') return <BrandMark brand="claude" size={size} className="avatar-mark" />;
  if (who === 'codex') return <BrandMark brand="openai" size={size} className="avatar-mark" />;
  return (
    <span className={`avatar-mark avatar-mark--${who}`} aria-hidden="true">
      {who === 'user' ? <Icon name="account" size={size} /> : <Logo size={size} />}
    </span>
  );
}
