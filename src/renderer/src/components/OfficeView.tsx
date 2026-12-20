import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { deriveDesks, type Desk } from '../office';

const COLORS: Record<Desk['id'], { main: string; soft: string; initials: string }> = {
  claude: { main: '#d97757', soft: '#f6d5c8', initials: 'C' },
  codex: { main: '#10a37f', soft: '#c6efe2', initials: 'X' },
  synapse: { main: '#5b6cf0', soft: '#d9ddff', initials: 'S' },
};

/** A small studio floor: one workstation per agent, animated only by real task events. */
export function OfficeView({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const desks = deriveDesks(studio.tasks, studio.latestEvents);
  const busy = desks.filter((d) => d.activity !== 'idle').length;
  return (
    <div className="office">
      <header className="office__head">
        <h2 className="timeline__title">{t('office.title')}</h2>
        <span className="office__live">
          <span className={`office__dot ${busy ? 'office__dot--on' : ''}`} aria-hidden="true" />
          {t('office.activeCount', { count: busy })}
        </span>
        <span className="hint">{t('office.note')}</span>
      </header>
      <div className="office__floor">
        {desks.map((d) => (
          <Station key={d.id} desk={d} />
        ))}
      </div>
    </div>
  );
}

function Station({ desk }: { desk: Desk }) {
  const { t } = useI18n();
  const c = COLORS[desk.id];
  const name = desk.id === 'synapse' ? 'Synapse' : t(`agent.${desk.id}`);
  return (
    <figure className={`station station--${desk.activity}`} data-testid={`desk-${desk.id}`} style={{ ['--agent' as string]: c.main, ['--agent-soft' as string]: c.soft }}>
      <svg className="station__art" viewBox="0 0 220 170" role="img" aria-label={`${name}: ${t(`office.${desk.activity}` as MessageKey)}`}>
        <defs>
          <linearGradient id={`screen-${desk.id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#1f2430" />
            <stop offset="1" stopColor="#141821" />
          </linearGradient>
        </defs>
        <ellipse cx="110" cy="156" rx="88" ry="10" className="station__shadow" />
        {/* chair */}
        <rect x="44" y="90" width="52" height="40" rx="14" className="station__chair" />
        {/* person */}
        <g className="station__person">
          <rect x="44" y="66" width="52" height="48" rx="20" fill="var(--agent)" />
          <circle cx="70" cy="50" r="18" fill="var(--agent-soft)" />
          <text x="70" y="56" textAnchor="middle" className="station__initial" fill="var(--agent)">
            {c.initials}
          </text>
        </g>
        {/* desk */}
        <rect x="30" y="112" width="160" height="12" rx="6" className="station__desk" />
        <rect x="44" y="124" width="6" height="26" rx="3" className="station__leg" />
        <rect x="170" y="124" width="6" height="26" rx="3" className="station__leg" />
        {/* monitor */}
        <g className="station__monitor">
          <rect x="112" y="60" width="80" height="52" rx="7" fill={`url(#screen-${desk.id})`} />
          <rect x="146" y="112" width="12" height="4" className="station__stand" />
          <g className="station__code">
            <rect x="120" y="70" width="34" height="4" rx="2" />
            <rect x="120" y="78" width="56" height="4" rx="2" />
            <rect x="126" y="86" width="42" height="4" rx="2" />
            <rect x="126" y="94" width="26" height="4" rx="2" />
          </g>
        </g>
        {/* plant */}
        <g className="station__plant">
          <rect x="26" y="98" width="12" height="14" rx="3" />
          <circle cx="28" cy="92" r="6" />
          <circle cx="36" cy="94" r="5" />
          <circle cx="32" cy="86" r="5" />
        </g>
        {desk.activity === 'reviewing' && (
          <g className="station__lens">
            <circle cx="176" cy="58" r="11" />
            <line x1="184" y1="66" x2="194" y2="76" />
          </g>
        )}
        {desk.activity === 'testing' && (
          <g className="station__progress">
            <rect x="120" y="102" width="64" height="4" rx="2" className="station__track" />
            <rect x="120" y="102" width="64" height="4" rx="2" className="station__bar" />
          </g>
        )}
        {desk.activity === 'waiting' && (
          <g className="station__bubble">
            <rect x="88" y="8" width="38" height="26" rx="10" />
            <path d="M94 34 l-6 8 l10 -8 z" />
            <text x="107" y="27" textAnchor="middle">?</text>
          </g>
        )}
        {desk.activity === 'denied' && (
          <g className="station__denied">
            <circle cx="104" cy="24" r="13" />
            <line x1="96" y1="24" x2="112" y2="24" />
          </g>
        )}
      </svg>
      <figcaption className="station__card">
        <div className="station__title">
          <strong>{name}</strong>
          <span className="station__status">{t(`office.${desk.activity}` as MessageKey)}</span>
        </div>
        <span className="station__task">{desk.task?.title ?? t('office.noTask')}</span>
        {desk.detail && <code className="station__detail">{desk.detail}</code>}
      </figcaption>
    </figure>
  );
}
