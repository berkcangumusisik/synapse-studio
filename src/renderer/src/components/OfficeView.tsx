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
  user: { x: 130, y: 232 },
  visitUser: { x: 222, y: 236 },
  claudeDesk: { x: 380, y: 232 },
  visitClaude: { x: 470, y: 238 },
  codexDesk: { x: 640, y: 232 },
  visitCodex: { x: 730, y: 238 },
  meetingLeft: { x: 460, y: 384 },
  meetingRight: { x: 580, y: 384 },
  bench: { x: 880, y: 262 },
  lounge1: { x: 770, y: 438 },
  lounge2: { x: 850, y: 444 },
  lounge3: { x: 930, y: 438 },
};

/** An office floor: people walk between desks, the meeting table and the lounge as real task states change. */
export function OfficeView({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const people = deriveScene(studio.tasks, studio.latestEvents);
  const busy = people.filter((p) => p.activity !== 'idle').length;
  const working = ['writing', 'reading', 'reviewing', 'thinking', 'denied'];
  const deskOn = (desk: Spot) => people.some((p) => p.spot === desk && working.includes(p.activity));
  const benchOn = people.some((p) => p.id === 'synapse' && p.spot === 'bench');
  const activeTask = [...studio.tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).find((task) => !['planned', 'ready', 'cancelled', 'failed'].includes(task.state));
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
          <defs>
            <pattern id="planks" width="120" height="26" patternUnits="userSpaceOnUse">
              <rect width="120" height="26" className="floor__wood" />
              <line x1="0" y1="25.5" x2="120" y2="25.5" className="floor__seam" />
              <line x1="60" y1="0" x2="60" y2="26" className="floor__seam" />
            </pattern>
            <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#9fd3ff" />
              <stop offset="1" stopColor="#dff1ff" />
            </linearGradient>
            <radialGradient id="light" cx="0.5" cy="0" r="0.9">
              <stop offset="0" stopColor="#fff8e6" stopOpacity="0.55" />
              <stop offset="1" stopColor="#fff8e6" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="1000" height="520" fill="url(#planks)" />
          <rect width="1000" height="520" fill="url(#light)" />
          {/* wall with windows, clock and shelf */}
          <rect width="1000" height="78" className="floor__wall" />
          <rect y="74" width="1000" height="6" className="floor__skirting" />
          {[150, 345, 540].map((x) => (
            <g key={x}>
              <rect x={x} y="12" width="150" height="50" rx="4" fill="url(#sky)" className="floor__window" />
              <line x1={x + 75} y1="12" x2={x + 75} y2="62" className="floor__frame" />
            </g>
          ))}
          <circle cx="760" cy="38" r="22" className="floor__clock" />
          <line x1="760" y1="38" x2="760" y2="24" className="floor__hand" />
          <line x1="760" y1="38" x2="771" y2="42" className="floor__hand" />
          <rect x="830" y="14" width="140" height="50" rx="4" className="floor__shelf" />
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <rect key={i} x={838 + i * 16} y={i % 2 ? 24 : 20} width="12" height={i % 2 ? 36 : 40} rx="2" className={`floor__book floor__book--${i % 4}`} />
          ))}
          {/* desks */}
          <Workstation x={130} label={t('office.you')} on={people.some((p) => p.spot === 'visitUser')} color="#5b6cf0" />
          <Workstation x={380} label="Claude" on={deskOn('claudeDesk')} color={COLORS.claude.main} />
          <Workstation x={640} label="Codex" on={deskOn('codexDesk')} color={COLORS.codex.main} />
          {/* meeting area with a whiteboard showing the real active task */}
          <rect x="300" y="300" width="130" height="70" rx="6" className="floor__board" />
          <text x="312" y="322" className="floor__boardTitle">
            {t('office.board')}
          </text>
          <text x="312" y="344" className="floor__boardText">
            {(activeTask?.title ?? '—').slice(0, 18)}
          </text>
          <ellipse cx="520" cy="420" rx="160" ry="62" className="floor__rug" />
          <ellipse cx="520" cy="414" rx="92" ry="34" className="floor__table" />
          {[-60, 0, 60].map((dx) => (
            <circle key={dx} cx={520 + dx} cy="372" r="11" className="floor__stool" />
          ))}
          <text x="520" y="419" textAnchor="middle" className="floor__label floor__label--onTable">
            {t('office.meeting')}
          </text>
          {/* test bench */}
          <rect x="828" y="112" width="104" height="100" rx="10" className="floor__bench" />
          {[0, 1, 2].map((i) => (
            <g key={i}>
              <rect x="840" y={124 + i * 26} width="80" height="18" rx="3" className="floor__rack" />
              <circle cx="852" cy={133 + i * 26} r="3.5" className={`floor__led ${benchOn ? 'floor__led--on' : ''}`} />
              <circle cx="864" cy={133 + i * 26} r="3.5" className={`floor__led ${benchOn ? 'floor__led--on floor__led--late' : ''}`} />
            </g>
          ))}
          <text x="880" y="104" textAnchor="middle" className="floor__label">
            {t('office.bench')}
          </text>
          {/* lounge */}
          <text x="850" y="478" textAnchor="middle" className="floor__label">
            {t('office.lounge')}
          </text>
          <rect x="730" y="362" width="240" height="40" rx="14" className="floor__sofaBack" />
          <rect x="730" y="392" width="240" height="56" rx="18" className="floor__sofa" />
          {[770, 850, 930].map((x) => (
            <rect key={x} x={x - 32} y="398" width="64" height="40" rx="12" className="floor__cushion" />
          ))}
          <rect x="680" y="430" width="34" height="56" rx="6" className="floor__machine" />
          <rect x="688" y="440" width="18" height="10" rx="2" className="floor__machineScreen" />
          <circle cx="697" cy="470" r="5" className="floor__cup" />
          {/* plants */}
          {[
            [36, 470],
            [980, 470],
            [262, 470],
            [970, 128],
          ].map(([x, y]) => (
            <g key={`${x}-${y}`} className="floor__plant">
              <ellipse cx={x} cy={y! + 18} rx="16" ry="4" className="floor__shadow" />
              <rect x={x! - 11} y={y! - 2} width="22" height="20" rx="5" className="floor__pot" />
              <circle cx={x! - 8} cy={y! - 12} r="11" />
              <circle cx={x! + 8} cy={y! - 12} r="11" />
              <circle cx={x} cy={y! - 22} r="12" />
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

function Workstation({ x, label, on, color }: { x: number; label: string; on: boolean; color: string }) {
  return (
    <g style={{ ['--glow' as string]: color }}>
      <ellipse cx={x} cy="186" rx="82" ry="8" className="floor__shadow" />
      <rect x={x - 76} y="118" width="152" height="62" rx="10" className="floor__desk" />
      <rect x={x - 76} y="172" width="152" height="8" rx="4" className="floor__deskEdge" />
      <rect x={x - 30} y="124" width="60" height="34" rx="4" className={`floor__monitor ${on ? 'floor__monitor--on' : ''}`} />
      {on && [0, 1, 2].map((i) => <rect key={i} x={x - 22} y={131 + i * 8} width={[34, 44, 26][i]} height="3" rx="1.5" className="floor__codeLine" style={{ animationDelay: `${i * 0.25}s` }} />)}
      <rect x={x - 6} y="158" width="12" height="6" className="floor__stand" />
      <rect x={x - 24} y="164" width="48" height="8" rx="2" className="floor__keyboard" />
      <circle cx={x + 50} cy="140" r="7" className="floor__mug" />
      <circle cx={x} cy="208" r="17" className="floor__chairSeat" />
      <text x={x} y="108" textAnchor="middle" className="floor__label">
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
      <span className="walker__tag">{name}</span>
      <span className="walker__head">
        <span className="walker__hair" />
      </span>
      <span className="walker__torso">
        <span className="walker__arm walker__arm--l" />
        <span className="walker__body" />
        <span className="walker__arm walker__arm--r" />
      </span>
      <span className="walker__legs">
        <span />
        <span />
      </span>
      <span className="walker__shadow" />
      <span className="sr-only">{t(`office.${person.activity}` as MessageKey)}</span>
    </div>
  );
}
