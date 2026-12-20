import { useEffect, useRef, useState } from 'react';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { deriveScene, type Desk, type Person, type Spot } from '../office';

const COLORS: Record<Desk['id'], { main: string; soft: string; hair: string }> = {
  claude: { main: '#d97757', soft: '#f6d5c8', hair: '#5a3825' },
  codex: { main: '#10a37f', soft: '#c6efe2', hair: '#2b2b2b' },
  synapse: { main: '#5b6cf0', soft: '#d9ddff', hair: '#7a4b2a' },
};

/** Where each spot is on the 1000×520 floor plan (feet position). */
const SPOTS: Record<Spot, { x: number; y: number }> = {
  user: { x: 120, y: 230 },
  visitUser: { x: 205, y: 232 },
  claudeDesk: { x: 380, y: 230 },
  visitClaude: { x: 462, y: 236 },
  codexDesk: { x: 640, y: 230 },
  visitCodex: { x: 722, y: 236 },
  meetingLeft: { x: 430, y: 430 },
  meetingRight: { x: 570, y: 430 },
  bench: { x: 880, y: 250 },
  lounge1: { x: 755, y: 468 },
  lounge2: { x: 850, y: 482 },
  lounge3: { x: 945, y: 468 },
};

/** An office floor: people walk between desks, the meeting table and the lounge as real task states change. */
export function OfficeView({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const people = deriveScene(studio.tasks, studio.latestEvents);
  const busy = people.filter((p) => p.activity !== 'idle').length;
  const atDesk = (id: Desk['id'], desk: Spot) => people.some((p) => p.id === id && p.spot === desk && ['writing', 'reading', 'reviewing', 'thinking', 'denied'].includes(p.activity));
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
      <div className="floor">
        <svg className="floor__plan" viewBox="0 0 1000 520" aria-hidden="true">
          <rect x="0" y="0" width="1000" height="520" rx="22" className="floor__ground" />
          <rect x="0" y="0" width="1000" height="70" className="floor__wall" />
          {[120, 330, 540, 750].map((x) => (
            <rect key={x} x={x} y="14" width="150" height="40" rx="6" className="floor__window" />
          ))}
          <ellipse cx="500" cy="420" rx="150" ry="52" className="floor__rug" />
          <Desk x={120} label={t('office.you')} active={people.some((p) => p.spot === 'visitUser')} />
          <Desk x={380} label="Claude" active={atDesk('claude', 'claudeDesk') || atDesk('codex', 'claudeDesk')} color={COLORS.claude.main} />
          <Desk x={640} label="Codex" active={atDesk('codex', 'codexDesk') || atDesk('claude', 'codexDesk')} color={COLORS.codex.main} />
          {/* meeting table */}
          <ellipse cx="500" cy="408" rx="88" ry="30" className="floor__table" />
          <text x="500" y="413" textAnchor="middle" className="floor__label">
            {t('office.meeting')}
          </text>
          {/* test bench */}
          <rect x="830" y="120" width="100" height="90" rx="10" className="floor__bench" />
          {[0, 1, 2].map((i) => (
            <rect key={i} x="842" y={134 + i * 22} width="76" height="14" rx="3" className={`floor__rack ${people.some((p) => p.id === 'synapse' && p.spot === 'bench') ? 'floor__rack--on' : ''}`} />
          ))}
          <text x="880" y="228" textAnchor="middle" className="floor__label">
            {t('office.bench')}
          </text>
          {/* lounge */}
          <rect x="720" y="380" width="250" height="120" rx="26" className="floor__sofa" />
          <circle cx="760" cy="392" r="16" className="floor__coffee" />
          <text x="845" y="512" textAnchor="middle" className="floor__label">
            {t('office.lounge')}
          </text>
          {/* plants */}
          {[
            [40, 470],
            [960, 100],
            [290, 470],
          ].map(([x, y]) => (
            <g key={`${x}`} className="floor__plant">
              <rect x={x! - 10} y={y! - 4} width="20" height="20" rx="4" />
              <circle cx={x} cy={y! - 14} r="14" />
            </g>
          ))}
        </svg>
        {people.map((p) => (
          <Walker key={p.id} person={p} />
        ))}
      </div>
      <div className="office__cards">
        {people.map((p) => (
          <div key={p.id} className={`station__card station--${p.activity}`} style={{ ['--agent' as string]: COLORS[p.id].main, ['--agent-soft' as string]: COLORS[p.id].soft }}>
            <div className="station__title">
              <strong>{p.id === 'synapse' ? 'Synapse' : t(`agent.${p.id}`)}</strong>
              <span className="station__status">{t(`office.${p.activity}` as MessageKey)}</span>
            </div>
            <span className="station__task">{p.task?.title ?? t('office.noTask')}</span>
            {p.detail && <code className="station__detail">{p.detail}</code>}
          </div>
        ))}
      </div>
    </div>
  );
}

function Desk({ x, label, active, color }: { x: number; label: string; active: boolean; color?: string }) {
  return (
    <g>
      <rect x={x - 70} y="120" width="140" height="56" rx="10" className="floor__desk" />
      <rect x={x - 26} y="128" width="52" height="30" rx="4" className={`floor__monitor ${active ? 'floor__monitor--on' : ''}`} style={color ? { ['--glow' as string]: color } : undefined} />
      <rect x={x - 18} y="196" width="36" height="22" rx="9" className="floor__chair" />
      <text x={x} y="112" textAnchor="middle" className="floor__label">
        {label}
      </text>
    </g>
  );
}

function Walker({ person }: { person: Person }) {
  const { t } = useI18n();
  const c = COLORS[person.id];
  const pos = SPOTS[person.spot];
  const last = useRef(person.spot);
  const [walking, setWalking] = useState(false);
  const [facingLeft, setFacingLeft] = useState(false);
  useEffect(() => {
    if (last.current === person.spot) return;
    setFacingLeft(SPOTS[person.spot].x < SPOTS[last.current].x);
    last.current = person.spot;
    setWalking(true);
    const timer = setTimeout(() => setWalking(false), 1800);
    return () => clearTimeout(timer);
  }, [person.spot]);
  const name = person.id === 'synapse' ? 'Synapse' : t(`agent.${person.id}`);
  const seated = ['claudeDesk', 'codexDesk', 'meetingLeft', 'meetingRight'].includes(person.spot) && !walking;
  return (
    <div
      className={`walker ${walking ? 'walker--walking' : ''} ${seated ? 'walker--seated' : ''} ${facingLeft ? 'walker--left' : ''} walker--${person.activity}`}
      style={{ left: `${pos.x / 10}%`, top: `${(pos.y / 520) * 100}%`, ['--agent' as string]: c.main, ['--agent-soft' as string]: c.soft, ['--hair' as string]: c.hair }}
      data-testid={`desk-${person.id}`}
      data-spot={person.spot}
      aria-label={`${name}: ${t(`office.${person.activity}` as MessageKey)}`}
    >
      {person.sign !== 'none' && <span className={`walker__sign walker__sign--${person.sign}`}>{{ question: '?', done: '✓', stop: '✋', note: '📝', none: '' }[person.sign]}</span>}
      <span className="walker__head">
        <span className="walker__hair" />
      </span>
      <span className="walker__body" />
      <span className="walker__legs">
        <span />
        <span />
      </span>
      <span className="walker__tag">{name}</span>
      <span className="sr-only">{t(`office.${person.activity}` as MessageKey)}</span>
    </div>
  );
}
