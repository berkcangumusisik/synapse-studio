import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { deriveScene, type Person, type Spot } from '../office';

// A top-down pixel-art office. Every sprite is original and drawn here as a grid of palette letters;
// the room is 30×17 tiles of 16 px, scaled up with crisp edges. People move only on real task events.

const TILE = 16;
const W = 30 * TILE;
const H = 17 * TILE;

type Palette = Record<string, string>;

const BASE: Palette = { k: '#1d1b26', s: '#f2c79b', S: '#d9a174', e: '#1d1b26', w: '#ffffff', p: '#2f3446', P: '#242838', b: '#141218' };
const LOOKS: Record<Person['id'] | 'you', Palette> = {
  claude: { h: '#6b3f26', H: '#4e2c1a', c: '#d97757', C: '#b4573a' },
  codex: { h: '#2b2b30', H: '#18181c', c: '#10a37f', C: '#0b7a5f' },
  synapse: { h: '#e0b04f', H: '#b88a2e', c: '#5b6cf0', C: '#4152c9' },
  you: { h: '#3a2a20', H: '#261a13', c: '#7b8494', C: '#5c6472' },
};

// 12×18 character, facing the viewer.
const FRONT = [
  '...kkkkkk...',
  '..khhhhhhk..',
  '.khhhhhhhhk.',
  '.khsssssshk.',
  '.kssesssesk.',
  '.kssssssssk.',
  '..ksSSSSsk..',
  '....kssk....',
  '..kcccccck..',
  '.kcccwwccck.',
  'kCccccccccCk',
  'kCccccccccCk',
  'ksCCCCCCCCsk',
  '.kppppppppk.',
  '.kpppkkpppk.',
  '.kppk..kppk.',
  '.kppk..kppk.',
  '.kbbk..kbbk.',
];
// Seen from behind (walking away, sitting at a desk).
const BACK = FRONT.map((row, i) => (i >= 3 && i <= 5 ? '.khhhhhhhhk.' : i === 6 ? '..khHHHHhk..' : i === 9 ? '.kcccccccck.' : row));
const legs = (frame: string[], a: string[]) => [...frame.slice(0, 15), ...a];
const WALK_A = ['.kppk..kppk.', '.kbbk..kppk.', '.......kbbk.'];
const WALK_B = ['.kppk..kppk.', '.kppk..kbbk.', '.kbbk.......'];

/** Turns a sprite grid into one <path> per colour. */
function Sprite({ rows, palette }: { rows: string[]; palette: Palette }) {
  const paths = useMemo(() => {
    const byColor = new Map<string, string>();
    rows.forEach((row, ry) =>
      [...row].forEach((ch, rx) => {
        const color = palette[ch];
        if (!color) return;
        byColor.set(color, `${byColor.get(color) ?? ''}M${rx} ${ry}h1v1h-1z`);
      }),
    );
    return [...byColor];
  }, [rows, palette]);
  return (
    <>
      {paths.map(([color, d]) => (
        <path key={color} d={d} fill={color} />
      ))}
    </>
  );
}

// Where people stand (feet, in room pixels). Desk seats face the monitors (backs to the viewer).
const DESKS = { you: 2, claude: 10, codex: 18 } as const;
const seat = (left: number) => ({ x: (left + 2) * TILE, y: 8 * TILE + 6 });
type Place = Spot | 'shelf';
const PLACES: Record<Place, { x: number; y: number; sit?: boolean; back?: boolean }> = {
  user: { ...seat(DESKS.you), sit: true, back: true },
  claudeDesk: { ...seat(DESKS.claude), sit: true, back: true },
  codexDesk: { ...seat(DESKS.codex), sit: true, back: true },
  visitUser: { x: (DESKS.you + 4) * TILE + 10, y: 8 * TILE + 10 },
  visitClaude: { x: (DESKS.claude + 4) * TILE + 10, y: 8 * TILE + 10 },
  visitCodex: { x: (DESKS.codex + 4) * TILE + 10, y: 8 * TILE + 10 },
  meetingLeft: { x: 11 * TILE, y: 13 * TILE + 4 },
  meetingRight: { x: 15 * TILE + 8, y: 13 * TILE + 4 },
  bench: { x: 25 * TILE, y: 11 * TILE + 4 },
  shelf: { x: 26 * TILE, y: 5 * TILE + 6, back: true },
  lounge1: { x: 22 * TILE + 8, y: 15 * TILE + 6 },
  lounge2: { x: 25 * TILE, y: 15 * TILE + 8 },
  lounge3: { x: 27 * TILE + 8, y: 15 * TILE + 6 },
};
const AISLE_Y = 10 * TILE + 4;
const SPEED = 48; // room pixels per second

export function OfficeView({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const people = deriveScene(studio.tasks, studio.latestEvents);
  const working = ['writing', 'reading', 'reviewing', 'thinking', 'denied'];
  const screenOn = (desk: Spot) => people.some((p) => p.spot === desk && working.includes(p.activity));
  const benchOn = people.some((p) => p.id === 'synapse' && p.spot === 'bench');
  const activeTask = [...studio.tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).find((task) => !['planned', 'ready', 'cancelled', 'failed'].includes(task.state));
  const busy = people.filter((p) => p.activity !== 'idle').length;
  const usage = (id: Person['id']) => {
    if (id === 'synapse') return null;
    const used = (studio.agents?.limits[id]?.windows ?? []).map((w) => w.usedPercent ?? 0);
    return used.length ? Math.max(...used) : null;
  };
  return (
    <div className="pixel-office">
      <header className="pixel-office__head">
        <span className={`office__dot ${busy ? 'office__dot--on' : ''}`} aria-hidden="true" />
        <span>{t('office.activeCount', { count: busy })}</span>
        {activeTask && <span className="pixel-office__task">{activeTask.title}</span>}
      </header>
      <div className="pixel-office__stage">
        <svg className="pixel-office__room" viewBox={`0 0 ${W} ${H}`} shapeRendering="crispEdges" role="img" aria-label={t('office.title')}>
          <Room screenOn={screenOn} benchOn={benchOn} task={activeTask?.title} t={t} />
          <Walker id="you" place="user" activity="writing" sign="none" label={t('office.you')} />
          {people.map((p) => {
            const place: Place = p.activity === 'reading' && (p.spot === 'claudeDesk' || p.spot === 'codexDesk') ? 'shelf' : p.spot;
            return <Walker key={p.id} id={p.id} place={place} activity={p.activity} sign={p.sign} label={p.id === 'synapse' ? 'Synapse' : t(`agent.${p.id}`)} usage={usage(p.id)} />;
          })}
          <DeskFronts />
        </svg>
        {people.map((p) => (
          <span key={p.id} className="sr-only" data-testid={`desk-${p.id}`} data-spot={p.spot}>
            {p.id === 'synapse' ? 'Synapse' : t(`agent.${p.id}`)}: {t(`office.${p.activity}` as MessageKey)}
            {p.task ? ` · ${p.task.title}` : ''}
          </span>
        ))}
      </div>
      <ul className="pixel-office__legend">
        {people.map((p) => (
          <li key={p.id}>
            <span className="pixel-office__swatch" style={{ background: LOOKS[p.id].c }} aria-hidden="true" />
            <strong>{p.id === 'synapse' ? 'Synapse' : t(`agent.${p.id}`)}</strong>
            <span>{t(`office.${p.activity}` as MessageKey)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Walker({ id, place, activity, sign, label, usage }: { id: Person['id'] | 'you'; place: Place; activity: string; sign: Person['sign']; label: string; usage?: number | null }) {
  const target = PLACES[place];
  const [pos, setPos] = useState({ x: target.x, y: target.y });
  const [moving, setMoving] = useState<{ ms: number; up: boolean } | null>(null);
  const timers = useRef<number[]>([]);
  useEffect(() => {
    // Walk along the aisle: out to the corridor, across, then in to the target.
    timers.current.forEach(clearTimeout);
    timers.current = [];
    const from = pos;
    if (from.x === target.x && from.y === target.y) return;
    const path = [
      { x: from.x, y: AISLE_Y },
      { x: target.x, y: AISLE_Y },
      { x: target.x, y: target.y },
    ];
    let at = from;
    let delay = 0;
    for (const step of path) {
      const ms = (Math.hypot(step.x - at.x, step.y - at.y) / SPEED) * 1000;
      if (ms < 1) continue;
      const up = step.y < at.y;
      timers.current.push(
        window.setTimeout(() => {
          setMoving({ ms, up });
          setPos(step);
        }, delay),
      );
      delay += ms;
      at = step;
    }
    timers.current.push(window.setTimeout(() => setMoving(null), delay));
    return () => timers.current.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place]);

  const palette = useMemo(() => ({ ...BASE, ...LOOKS[id] }), [id]);
  const arrived = !moving;
  const sitting = arrived && target.sit;
  const back = moving ? moving.up : (target.back ?? false);
  const frame = back ? BACK : FRONT;
  const typing = sitting && (activity === 'writing' || activity === 'reviewing');
  return (
    <g
      className={`walker2 ${moving ? 'walker2--moving' : ''} ${typing ? 'walker2--typing' : ''}`}
      style={{ transform: `translate(${pos.x - 6}px, ${pos.y - 18 + (sitting ? 3 : 0)}px)`, transitionDuration: `${moving?.ms ?? 0}ms` }}
    >
      <ellipse cx="6" cy="18" rx="6" ry="2" fill="rgb(0 0 0 / 22%)" />
      {moving ? (
        <>
          <g className="walker2__frameA">
            <Sprite rows={legs(frame, WALK_A)} palette={palette} />
          </g>
          <g className="walker2__frameB">
            <Sprite rows={legs(frame, WALK_B)} palette={palette} />
          </g>
        </>
      ) : (
        <g className="walker2__body">
          <Sprite rows={frame} palette={palette} />
        </g>
      )}
      <text x="6" y="-4" textAnchor="middle" className="walker2__name">
        {label}
      </text>
      {usage !== null && usage !== undefined && (
        <g transform="translate(-3 -2)">
          <rect width="18" height="2" fill="#1d1b26" />
          <rect width={Math.max(1, Math.round((18 * Math.min(100, usage)) / 100))} height="2" fill={usage >= 95 ? '#e5484d' : usage >= 75 ? '#f5a524' : '#46c46d'} />
        </g>
      )}
      {sign !== 'none' && arrived && <Bubble sign={sign} />}
      {sign === 'none' && arrived && activity === 'thinking' && <Bubble sign="thinking" />}
    </g>
  );
}

function Bubble({ sign }: { sign: Person['sign'] | 'thinking' }) {
  const glyph = { question: '?', done: '✓', stop: '!', note: '✎', thinking: '…', none: '' }[sign];
  const color = { question: '#f5a524', done: '#46c46d', stop: '#e5484d', note: '#5b6cf0', thinking: '#8b8fa3', none: '#fff' }[sign];
  return (
    <g className="walker2__bubble" transform="translate(10 -20)">
      <rect x="0" y="0" width="12" height="10" fill="#ffffff" stroke="#1d1b26" strokeWidth="1" />
      <rect x="2" y="10" width="2" height="2" fill="#ffffff" />
      <text x="6" y="8" textAnchor="middle" className="walker2__glyph" fill={color}>
        {glyph}
      </text>
    </g>
  );
}

/** Static room: floor, walls, windows, furniture. Desk fronts are drawn later, over seated legs. */
function Room({ screenOn, benchOn, task, t }: { screenOn: (desk: Spot) => boolean; benchOn: boolean; task?: string; t: ReturnType<typeof useI18n>['t'] }) {
  const floor = useMemo(() => {
    const tiles: ReactElement[] = [];
    for (let ty = 3; ty < 17; ty++)
      for (let tx = 0; tx < 30; tx++) {
        const plank = (tx + (ty % 2) * 2) % 4;
        tiles.push(<rect key={`${tx}-${ty}`} x={tx * TILE} y={ty * TILE} width={TILE} height={TILE} fill={plank === 0 ? '#7a5638' : plank === 2 ? '#73502f' : '#7e5a3b'} />);
        tiles.push(<rect key={`s${tx}-${ty}`} x={tx * TILE} y={ty * TILE + 15} width={TILE} height={1} fill="#5e4129" />);
        if (plank === 0) tiles.push(<rect key={`v${tx}-${ty}`} x={tx * TILE} y={ty * TILE} width={1} height={TILE} fill="#5e4129" />);
      }
    return tiles;
  }, []);
  const desks: { left: number; spot: Spot; label: string }[] = [
    { left: DESKS.you, spot: 'user', label: t('office.you') },
    { left: DESKS.claude, spot: 'claudeDesk', label: 'Claude' },
    { left: DESKS.codex, spot: 'codexDesk', label: 'Codex' },
  ];
  return (
    <g>
      {floor}
      {/* wall */}
      <rect x="0" y="0" width={W} height={3 * TILE} fill="#3b3a4f" />
      <rect x="0" y={3 * TILE - 4} width={W} height="4" fill="#2a2939" />
      <rect x="0" y={3 * TILE} width={W} height="2" fill="rgb(0 0 0 / 30%)" />
      {[3, 9, 15].map((tx) => (
        <g key={tx}>
          <rect x={tx * TILE} y="8" width={4 * TILE} height="26" fill="#22212d" />
          <rect x={tx * TILE + 2} y="10" width={4 * TILE - 4} height="22" fill="#28406b" />
          <rect x={tx * TILE + 2} y="10" width={4 * TILE - 4} height="6" fill="#33528a" />
          <rect x={tx * TILE + 10} y="14" width="1" height="1" fill="#f4efe6" />
          <rect x={tx * TILE + 40} y="20" width="1" height="1" fill="#f4efe6" />
          <rect x={tx * TILE + 2 * TILE - 1} y="10" width="2" height="22" fill="#22212d" />
          <rect x={tx * TILE - 2} y="34" width={4 * TILE + 4} height="3" fill="#4a4860" />
        </g>
      ))}
      {/* clock */}
      <rect x={21 * TILE + 4} y="12" width="16" height="16" fill="#1d1b26" />
      <rect x={21 * TILE + 5} y="13" width="14" height="14" fill="#e9e4da" />
      <rect x={21 * TILE + 12} y="15" width="1" height="6" fill="#1d1b26" />
      <rect x={21 * TILE + 12} y="20" width="4" height="1" fill="#1d1b26" />
      {/* bookshelf (research corner) */}
      <rect x={24 * TILE} y="4" width={5 * TILE} height={3 * TILE + 10} fill="#4b3322" />
      {[0, 1, 2].map((row) => (
        <g key={row}>
          <rect x={24 * TILE + 3} y={8 + row * 18} width={5 * TILE - 6} height="14" fill="#2a1d13" />
          {Array.from({ length: 14 }, (_, i) => (
            <rect key={i} x={24 * TILE + 4 + i * 5.3} y={10 + row * 18 + (i % 3)} width="4" height={12 - (i % 3)} fill={['#d97757', '#5b6cf0', '#10a37f', '#e0b04f', '#c45b8a', '#6aa0d8'][(i + row) % 6]} />
          ))}
        </g>
      ))}
      {/* desks with monitors */}
      {desks.map((d) => {
        const x = d.left * TILE;
        const on = screenOn(d.spot) || d.spot === 'user';
        return (
          <g key={d.spot}>
            <rect x={x} y={5 * TILE} width={4 * TILE} height={2 * TILE} fill="#5b3f2a" />
            <rect x={x} y={5 * TILE} width={4 * TILE} height="3" fill="#71503a" />
            <rect x={x + 20} y={5 * TILE - 10} width="24" height="17" fill="#121119" />
            <rect x={x + 22} y={5 * TILE - 8} width="20" height="13" fill={on ? '#0f1b2e' : '#252a38'} />
            {on &&
              [0, 1, 2, 3].map((i) => (
                <rect key={i} className="pixel-office__code" style={{ animationDelay: `${i * 0.3}s` }} x={x + 24} y={5 * TILE - 6 + i * 3} width={[12, 16, 8, 14][i]} height="1" fill={['#7ee787', '#79c0ff', '#ffa657', '#d2a8ff'][i]} />
              ))}
            {on && <rect x={x + 18} y={5 * TILE - 12} width="28" height="21" fill="rgb(121 192 255 / 10%)" />}
            <rect x={x + 30} y={5 * TILE + 7} width="4" height="4" fill="#121119" />
            <rect x={x + 22} y={5 * TILE + 14} width="20" height="4" fill="#9c968c" />
            <rect x={x + 50} y={5 * TILE + 8} width="6" height="6" fill="#e9e4da" />
            <rect x={x + 6} y={5 * TILE + 10} width="10" height="12" fill="#d8d2c6" />
            <rect x={x + 24} y={8 * TILE - 4} width="16" height="12" fill="#2b2f3d" />
            <text x={x + 32} y={4 * TILE - 4} textAnchor="middle" className="pixel-office__label">
              {d.label}
            </text>
          </g>
        );
      })}
      {/* whiteboard with the active task */}
      <rect x={5 * TILE} y={11 * TILE} width={4 * TILE} height={2 * TILE + 4} fill="#6d7180" />
      <rect x={5 * TILE + 2} y={11 * TILE + 2} width={4 * TILE - 4} height={2 * TILE} fill="#eef0f4" />
      <rect x={5 * TILE + 6} y={13 * TILE + 4} width="2" height="12" fill="#4a4e5a" />
      <rect x={9 * TILE - 8} y={13 * TILE + 4} width="2" height="12" fill="#4a4e5a" />
      {task && (
        <foreignObject x={5 * TILE + 4} y={11 * TILE + 3} width={4 * TILE - 8} height={2 * TILE - 2}>
          <div className="pixel-office__board">{task}</div>
        </foreignObject>
      )}
      {/* meeting table */}
      <rect x={11 * TILE + 4} y={12 * TILE + 4} width={4 * TILE} height={TILE + 8} fill="#4e3221" />
      <rect x={11 * TILE + 4} y={12 * TILE + 4} width={4 * TILE} height="3" fill="#664330" />
      <rect x={12 * TILE + 8} y={12 * TILE + 10} width="10" height="8" fill="#d8d2c6" />
      {/* server racks (tests and checks) */}
      {[0, 1].map((i) => (
        <g key={i}>
          <rect x={(26 + i * 2) * TILE - 4} y={8 * TILE} width="28" height={3 * TILE} fill="#16181f" />
          {[0, 1, 2, 3, 4].map((r) => (
            <g key={r}>
              <rect x={(26 + i * 2) * TILE} y={8 * TILE + 4 + r * 9} width="20" height="6" fill="#262a35" />
              <rect className={benchOn ? 'pixel-office__led' : ''} style={{ animationDelay: `${(r + i) * 0.17}s` }} x={(26 + i * 2) * TILE + 2} y={8 * TILE + 6 + r * 9} width="2" height="2" fill={benchOn ? '#46c46d' : '#3a3f4e'} />
            </g>
          ))}
        </g>
      ))}
      {/* lounge: rug, sofa, coffee */}
      <rect x={20 * TILE} y={13 * TILE + 8} width={10 * TILE - 8} height={3 * TILE} fill="#33396a" />
      <rect x={20 * TILE + 4} y={13 * TILE + 12} width={10 * TILE - 16} height={3 * TILE - 8} fill="#3d447a" />
      <rect x={21 * TILE} y={13 * TILE + 2} width={7 * TILE} height="12" fill="#6e3530" />
      <rect x={21 * TILE} y={13 * TILE + 2} width={7 * TILE} height="3" fill="#86433c" />
      <rect x={19 * TILE + 4} y={11 * TILE} width="16" height="26" fill="#23262f" />
      <rect x={19 * TILE + 7} y={11 * TILE + 4} width="10" height="6" fill="#46c46d" />
      <rect x={19 * TILE + 9} y={11 * TILE + 16} width="6" height="6" fill="#e9e4da" />
      {/* plants */}
      {[
        [1, 15],
        [17, 15],
        [1, 4],
        [29, 7],
      ].map(([tx, ty]) => (
        <g key={`${tx}-${ty}`}>
          <rect x={tx! * TILE - 6} y={ty! * TILE} width="12" height="10" fill="#7d4a2a" />
          <rect x={tx! * TILE - 8} y={ty! * TILE - 10} width="16" height="10" fill="#2f6e3b" />
          <rect x={tx! * TILE - 4} y={ty! * TILE - 16} width="8" height="8" fill="#3f8a4d" />
        </g>
      ))}
      {/* door */}
      <rect x={TILE * 3} y={H - 4} width={TILE * 2} height="4" fill="#22212d" />
    </g>
  );
}

/** Desk edges drawn over seated people, so they sit behind their desks. */
function DeskFronts() {
  return (
    <g>
      {Object.values(DESKS).map((left) => (
        <rect key={left} x={left * TILE} y={7 * TILE - 2} width={4 * TILE} height="2" fill="#3e2a1b" />
      ))}
    </g>
  );
}
