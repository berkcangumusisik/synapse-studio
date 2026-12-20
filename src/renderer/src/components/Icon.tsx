/** A small stroke icon set (24×24 grid, currentColor), so the UI needs no icon font or network. */
const PATHS = {
  plus: 'M12 5v14M5 12h14',
  settings:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.6 7.6 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.6 7.6 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm9 2-4-4',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z',
  branch: 'M6 3v12M6 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm12-12a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0 0a9 9 0 0 1-9 9',
  chevron: 'm9 6 6 6-6 6',
  tool: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4 2.6-2.6Z',
  check: 'm5 12 5 5L20 7',
  close: 'M6 6l12 12M18 6 6 18',
  send: 'M5 12h14m-6-6 6 6-6 6',
  trash: 'M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13',
  chat: 'M4 5h16v11H8l-4 4V5Z',
  sparkle: 'M12 3v4m0 10v4M3 12h4m10 0h4M6 6l2.5 2.5m7 7L18 18M18 6l-2.5 2.5m-7 7L6 18',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={`icon ${className ?? ''}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The Synapse mark: two nodes joined through a hub. */
export function Logo({ size = 20 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#d97757" />
          <stop offset="0.5" stopColor="#5b6cf0" />
          <stop offset="1" stopColor="#10a37f" />
        </linearGradient>
      </defs>
      <rect width="24" height="24" rx="7" fill="url(#logo-g)" />
      <path d="M7 8.5 12 12l5-3.5M12 12v5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" fill="none" />
      <circle cx="7" cy="8.5" r="2" fill="#fff" />
      <circle cx="17" cy="8.5" r="2" fill="#fff" />
      <circle cx="12" cy="17" r="2" fill="#fff" />
    </svg>
  );
}

/** A round avatar with the agent's initial in its brand colour. */
export function Avatar({ who }: { who: 'claude' | 'codex' | 'synapse' | 'user' }) {
  const letter = { claude: 'C', codex: 'X', synapse: 'S', user: '' }[who];
  return (
    <span className={`avatar avatar--${who}`} aria-hidden="true">
      {who === 'user' ? <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0Z" /></svg> : letter}
    </span>
  );
}
