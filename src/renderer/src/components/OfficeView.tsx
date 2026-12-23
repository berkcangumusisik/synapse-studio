import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { deriveScene, type DeveloperId, type Person } from '../office';
import { personName } from './TeamList';

// A top-down pixel-art office. Every sprite is original and drawn here as a grid of palette letters;
// the room is 36×21 tiles of 16 px, scaled up with crisp edges. People move only on real task events.

const TILE = 16;
const W = 36 * TILE;
const H = 21 * TILE;

type Palette = Record<string, string>;

const BASE: Palette = { k: '#1d1b26', s: '#f2c79b', S: '#d9a174', e: '#1d1b26', w: '#ffffff', p: '#2f3446', P: '#242838', b: '#141218' };
const LOOKS: Record<Person['id'] | 'you', Palette> = {
  // Shirt colours match the role colours used in the team list.
  frontend: { h: '#6b3f26', H: '#4e2c1a', c: '#e07b53', C: '#b85a37' },
  backend: { h: '#1f1c24', H: '#121016', c: '#4c8df6', C: '#2f69c9', s: '#c98e62', S: '#a9714a' },
  mobile: { h: '#c4573c', H: '#96402b', c: '#a06ee8', C: '#7b4bc2' },
  tests: { h: '#d8c49a', H: '#b09b70', c: '#e3b341', C: '#b8892a', s: '#8d5a3b', S: '#6f452c' },
  codex: { h: '#2b2b30', H: '#18181c', c: '#10a37f', C: '#0b7a5f' },
  synapse: { h: '#9aa1b3', H: '#767d90', c: '#5a6075', C: '#42475a' },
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

// 16×26 potted plant with arching leaves.
const PLANT = [
  '.......d........',
  '...d..dgd...d...',
  '..dgd.dgd..dgd..',
  '..dggddld.dggd..',
  '...dggdlgdggd...',
  '.dd.dlgdlglgd.d.',
  'dggd.dlglgld.dgd',
  '.dggdddglgdddggd',
  '..dllgddlgdgllgd',
  '...ddlgdgglgldd.',
  '.dddd.dglgdd....',
  'dgglgd.dgd.ddd..',
  '.ddglgddgddglgd.',
  '...ddlgdgdglldgd',
  '.....ddggdgdd.d.',
  '.......dgd......',
  '...wwwwwwwwww...',
  '...WpppppppWW...',
  '....wwwwwwWW....',
  '....wwwwwwWW....',
  '....wwwwwwWW....',
  '.....wwwwWW.....',
  '.....wwwwWW.....',
  '.....WWWWWW.....',
];
const PLANT_COLORS: Palette = { d: '#1f5a3e', g: '#34875c', l: '#5fbf8a', w: '#d6dae6', W: '#9aa1b3', p: '#4a3a2e' };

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
// Two rows of desks, each with its own aisle in front.
type DeskId = DeveloperId | 'codex' | 'you';
const DESKS: Record<DeskId, { x: number; y: number }> = {
  you: { x: 2, y: 5 },
  frontend: { x: 9, y: 5 },
  backend: { x: 15, y: 5 },
  codex: { x: 21, y: 5 },
  mobile: { x: 9, y: 12 },
  tests: { x: 15, y: 12 },
};
const AISLES = [10 * TILE + 4, 17 * TILE + 2];
/** Clear columns that connect the two aisles. */
const CORRIDORS = [7.5 * TILE, 21 * TILE + 8];
const SPEED = 60; // room pixels per second

interface Place {
  x: number;
  y: number;
  aisle: 0 | 1;
  sit?: boolean;
  back?: boolean;
}
const deskEntries = Object.entries(DESKS) as [DeskId, { x: number; y: number }][];
const LOUNGE = ['frontend', 'backend', 'mobile', 'tests', 'codex', 'synapse'];
const PLACES: Record<string, Place> = {
  ...Object.fromEntries(
    deskEntries.flatMap(([id, d]) => {
      const aisle = d.y === 5 ? 0 : 1;
      return [
        [`desk:${id}`, { x: (d.x + 2) * TILE, y: (d.y + 3) * TILE + 6, aisle, sit: true, back: true }],
        [`visit:${id}`, { x: (d.x + 4) * TILE + 10, y: (d.y + 3) * TILE + 10, aisle }],
      ];
    }),
  ),
  ...Object.fromEntries(LOUNGE.map((id, i) => [`lounge:${id}`, { x: (24.2 + i * 2) * TILE, y: (i % 2 ? 19.4 : 18.7) * TILE, aisle: 1 }])),
  meetingLeft: { x: 1.6 * TILE, y: 18.6 * TILE, aisle: 1 },
  meetingRight: { x: 7 * TILE, y: 18.6 * TILE, aisle: 1 },
  bench: { x: 29 * TILE, y: 11 * TILE + 4, aisle: 0 },
  shelf: { x: 31 * TILE, y: 5 * TILE + 6, aisle: 0, back: true },
};

export function OfficeView({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  const people = deriveScene(studio.tasks, studio.latestEvents);
  const working = ['writing', 'reading', 'reviewing', 'thinking', 'denied'];
  const screenOn = (desk: DeskId) => desk === 'you' || people.some((p) => p.spot === `desk:${desk}` && working.includes(p.activity));
  const benchOn = people.some((p) => p.id === 'synapse' && p.spot === 'bench');
  const activeTask = people.find((p) => p.task && p.activity !== 'idle')?.task;
  const busy = people.filter((p) => p.activity !== 'idle').length;
  const crowd: Record<string, number> = {};
  return (
    <div className="pixel-office">
      <header className="pixel-office__head">
        <span className={`office__dot ${busy ? 'office__dot--on' : ''}`} aria-hidden="true" />
        <span>{t('office.activeCount', { count: busy })}</span>
        {activeTask && <span className="pixel-office__task">{activeTask.title}</span>}
      </header>
      <div className="pixel-office__stage">
        <svg className="pixel-office__room" viewBox={`0 0 ${W} ${H}`} shapeRendering="crispEdges" role="img" aria-label={t('office.title')}>
          <Room screenOn={screenOn} benchOn={benchOn} task={activeTask?.title} deskLabel={(id) => (id === 'you' ? t('office.you') : personName(t, id))} />
          <Walker id="you" place="desk:you" activity="writing" sign="none" label={t('office.you')} />
          {people.map((p) => {
            const place = p.activity === 'reading' && p.spot === `desk:${p.id}` ? 'shelf' : p.spot;
            // People who share a spot stand side by side.
            const offset = (crowd[place] = (crowd[place] ?? -1) + 1) * 16;
            return <Walker key={p.id} id={p.id} place={place} offset={offset} activity={p.activity} sign={p.sign} label={personName(t, p.id)} />;
          })}
          <DeskFronts />
        </svg>
        {people.map((p) => (
          <span key={p.id} className="sr-only" data-testid={`desk-${p.id}`} data-spot={p.spot}>
            {personName(t, p.id)}: {t(`office.${p.activity}` as MessageKey)}
            {p.task ? ` · ${p.stream ?? p.task.title}` : ''}
          </span>
        ))}
      </div>
      <ul className="pixel-office__legend">
        {people.map((p) => (
          <li key={p.id} className={p.activity === 'idle' ? 'pixel-office__idle' : ''}>
            <span className="pixel-office__swatch" style={{ background: LOOKS[p.id].c }} aria-hidden="true" />
            <strong>{personName(t, p.id)}</strong>
            <span>{p.stream ? `${p.stream} · ` : ''}{t(`office.${p.activity}` as MessageKey)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Walker({ id, place, activity, sign, label, offset = 0 }: { id: Person['id'] | 'you'; place: string; activity: string; sign: Person['sign']; label: string; offset?: number }) {
  const base = PLACES[place]!;
  const target = { ...base, x: base.x + offset };
  const aisle = useRef(base.aisle);
  const [pos, setPos] = useState({ x: target.x, y: target.y });
  const [moving, setMoving] = useState<{ ms: number; up: boolean } | null>(null);
  const timers = useRef<number[]>([]);
  useEffect(() => {
    // Walk along the aisles: out, across (through a corridor when the rows differ), then in to the target.
    timers.current.forEach(clearTimeout);
    timers.current = [];
    const from = pos;
    if (from.x === target.x && from.y === target.y) return;
    const start = AISLES[aisle.current]!;
    const goal = AISLES[target.aisle]!;
    const middle = (from.x + target.x) / 2;
    const corridor = CORRIDORS.reduce((a, b) => (Math.abs(b - middle) < Math.abs(a - middle) ? b : a));
    const path = [
      { x: from.x, y: start },
      ...(start === goal ? [] : [{ x: corridor, y: start }, { x: corridor, y: goal }]),
      { x: target.x, y: goal },
      { x: target.x, y: target.y },
    ];
    aisle.current = target.aisle;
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
  }, [place, offset]);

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
      {/* At a desk the sign above it already carries the name. */}
      {!sitting && (
        <text x="6" y="-4" textAnchor="middle" className="walker2__name">
          {label}
        </text>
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
function Room({ screenOn, benchOn, task, deskLabel }: { screenOn: (desk: DeskId) => boolean; benchOn: boolean; task?: string; deskLabel: (id: DeskId) => string }) {
  const floor = useMemo(() => {
    const tiles: ReactElement[] = [];
    // Large two-tone slabs keep the floor calm behind the people.
    for (let ty = 3; ty < 21; ty += 2)
      for (let tx = 0; tx < 36; tx += 2)
        tiles.push(<rect key={`${tx}-${ty}`} x={tx * TILE} y={ty * TILE} width={2 * TILE - 1} height={2 * TILE - 1} fill={(tx / 2 + (ty - 3) / 2) % 2 ? '#272a35' : '#2b2e3a'} />);
    return tiles;
  }, []);
  return (
    <g>
      <rect x="0" y="0" width={W} height={H} fill="#20222c" />
      {floor}
      {/* wall with a warm light strip */}
      <rect x="0" y="0" width={W} height={3 * TILE} fill="#171922" />
      <rect x="0" y={3 * TILE - 5} width={W} height="1" fill="#e8b98a" opacity="0.55" />
      <rect x="0" y={3 * TILE - 4} width={W} height="4" fill="#0f1117" />
      <rect x="0" y={3 * TILE} width={W} height="8" fill="rgb(232 185 138 / 5%)" />
      {/* floor-to-ceiling windows over the city */}
      {[2, 9, 15, 21].map((tx, n) => (
        <g key={tx}>
          <rect x={tx * TILE - 4} y="5" width={4 * TILE + 8} height="34" fill="#0c0e14" />
          <rect x={tx * TILE - 2} y="7" width={4 * TILE + 4} height="30" fill="#18264a" />
          <rect x={tx * TILE - 2} y="7" width={4 * TILE + 4} height="10" fill="#131d3a" />
          <rect x={tx * TILE - 2} y="27" width={4 * TILE + 4} height="10" fill="#2a3a66" />
          {[0, 1, 2, 3, 4, 5, 6].map((i) => {
            const h = 8 + ((i * 7 + n * 5) % 13);
            return (
              <g key={i}>
                <rect x={tx * TILE - 1 + i * 9} y={37 - h} width="8" height={h} fill="#0e1428" />
                <rect x={tx * TILE + 1 + i * 9} y={40 - h} width="1" height="1" fill="#f3c988" />
                <rect x={tx * TILE + 4 + i * 9} y={42 - h + (i % 2)} width="1" height="1" fill={i % 3 ? '#f3c988' : '#8fb4ff'} />
              </g>
            );
          })}
          <rect x={tx * TILE + 2 * TILE - 1} y="7" width="2" height="30" fill="#0c0e14" />
        </g>
      ))}
      {/* bookshelf (research corner) */}
      <rect x={28.5 * TILE} y="3" width={5 * TILE} height={3 * TILE + 10} fill="#3a3f50" />
      {[0, 1, 2].map((row) => (
        <g key={row}>
          <rect x={28.5 * TILE + 3} y={7 + row * 18} width={5 * TILE - 6} height="14" fill="#14161e" />
          {Array.from({ length: 14 }, (_, i) =>
            (i + row * 5) % 9 === 0 ? null : (
              <rect key={i} x={28.5 * TILE + 4 + i * 5} y={9 + row * 18 + (i % 3)} width="4" height={12 - (i % 3)} fill={['#d97757', '#5b6cf0', '#10a37f', '#e0b04f', '#8a8fa3', '#6aa0d8'][(i + row) % 6]} />
            ),
          )}
        </g>
      ))}
      {/* rugs under the desk rows */}
      <rect x={8.5 * TILE} y={7 * TILE + 8} width={17 * TILE} height={TILE + 12} fill="#323648" />
      <rect x={8.5 * TILE} y={14 * TILE + 8} width={11 * TILE} height={TILE + 12} fill="#323648" />
      {/* desks: pale tops, slim legs, two monitors for the developers */}
      {deskEntries.map(([id, d]) => {
        const x = d.x * TILE;
        const y = d.y * TILE;
        const on = screenOn(id);
        const accent = id === 'you' ? '#8a93a6' : id === 'codex' ? LOOKS.codex.c! : LOOKS[id].c!;
        return (
          <g key={id}>
            <rect x={x - 2} y={y + 2 * TILE} width={4 * TILE + 4} height="4" fill="rgb(0 0 0 / 25%)" />
            <rect x={x} y={y} width={4 * TILE} height={2 * TILE - 4} fill="#aeb4c4" />
            <rect x={x} y={y} width={4 * TILE} height="2" fill="#cfd4e0" />
            <rect x={x} y={y + 2 * TILE - 6} width={4 * TILE} height="6" fill="#6f7688" />
            {[8, 33].map((dx, m) => (
              <g key={dx}>
                <rect x={x + dx} y={y - 11} width="23" height="16" fill="#0a0b10" />
                <rect x={x + dx + 1} y={y - 10} width="21" height="13" fill={on ? '#101a2e' : '#1a1d27'} />
                {on &&
                  [0, 1, 2, 3].map((i) => (
                    <rect key={i} className="pixel-office__code" style={{ animationDelay: `${(i + m * 2) * 0.3}s` }} x={x + dx + 3 + (i % 2) * 2} y={y - 8 + i * 3} width={[11, 15, 8, 13][(i + m) % 4]} height="1" fill={['#7ee787', '#79c0ff', '#ffa657', '#d2a8ff'][(i + m) % 4]} />
                  ))}
                <rect x={x + dx + 10} y={y + 5} width="3" height="3" fill="#0a0b10" />
              </g>
            ))}
            {on && <rect x={x + 4} y={y - 14} width="56" height="24" fill="rgb(121 192 255 / 8%)" />}
            <rect x={x + 20} y={y + 13} width="22" height="5" fill="#eef0f6" />
            <rect x={x + 46} y={y + 13} width="4" height="5" fill="#eef0f6" />
            <rect x={x + 5} y={y + 12} width="6" height="6" fill={accent} />
            <rect x={x + 24} y={y + 3 * TILE - 6} width="16" height="13" fill="#11131a" />
            <rect x={x + 22} y={y + 3 * TILE - 2} width="20" height="3" fill="#1d202b" />
            <text x={x + 32} y={y - 17} textAnchor="middle" className="pixel-office__label">
              {deskLabel(id)}
            </text>
          </g>
        );
      })}
      {/* whiteboard with the active task */}
      <rect x={2 * TILE} y={11 * TILE} width={4 * TILE + 8} height={2 * TILE + 10} fill="#0f1117" />
      <rect x={2 * TILE + 2} y={11 * TILE + 2} width={4 * TILE + 4} height={2 * TILE + 6} fill="#e9ebf2" />
      <rect x={2 * TILE + 6} y={13 * TILE + 10} width="2" height="10" fill="#4a4e5a" />
      <rect x={6 * TILE} y={13 * TILE + 10} width="2" height="10" fill="#4a4e5a" />
      {task && (
        <foreignObject x={2 * TILE + 4} y={11 * TILE + 3} width={4 * TILE} height={2 * TILE + 4}>
          <div className="pixel-office__board">{task}</div>
        </foreignObject>
      )}
      {/* meeting table */}
      <rect x={2.4 * TILE} y={18 * TILE + 2} width={3.9 * TILE} height={TILE + 8} fill="#6f7688" />
      <rect x={2.4 * TILE} y={17.6 * TILE} width={3.9 * TILE} height={TILE + 6} fill="#aeb4c4" />
      <rect x={3.4 * TILE} y={18 * TILE} width="12" height="8" fill="#20222c" />
      <rect x={5 * TILE} y={18 * TILE + 4} width="5" height="5" fill="#d97757" />
      {/* server racks (tests and checks) */}
      {[0, 1].map((i) => (
        <g key={i}>
          <rect x={(30.5 + i * 2.2) * TILE} y={8 * TILE} width="30" height={3 * TILE + 4} fill="#0c0e14" />
          {[0, 1, 2, 3, 4].map((row) => (
            <g key={row}>
              <rect x={(30.5 + i * 2.2) * TILE + 3} y={8 * TILE + 4 + row * 9} width="24" height="7" fill="#1c2029" />
              <rect className={benchOn ? 'pixel-office__led' : ''} style={{ animationDelay: `${(row + i) * 0.17}s` }} x={(30.5 + i * 2.2) * TILE + 6} y={8 * TILE + 6 + row * 9} width="2" height="2" fill={benchOn ? '#46c46d' : '#3a3f4e'} />
              <rect x={(30.5 + i * 2.2) * TILE + 11} y={8 * TILE + 7 + row * 9} width="12" height="1" fill="#2e3442" />
            </g>
          ))}
        </g>
      ))}
      {/* lounge: rug, sofa, coffee bar */}
      <rect x={23 * TILE} y={15.6 * TILE} width={12.5 * TILE} height={4.8 * TILE} fill="#2f3560" />
      <rect x={23 * TILE + 4} y={15.6 * TILE + 4} width={12.5 * TILE - 8} height={4.8 * TILE - 8} fill="#363d6e" />
      <rect x={25 * TILE} y={14.4 * TILE} width={8.5 * TILE} height="24" fill="#b4573a" />
      <rect x={25 * TILE} y={14.4 * TILE} width={8.5 * TILE} height="8" fill="#d97757" />
      {[0, 1, 2].map((i) => (
        <rect key={i} x={25 * TILE + 4 + i * 44} y={14.4 * TILE + 9} width="41" height="10" fill="#c96442" />
      ))}
      <rect x={22 * TILE} y={11.4 * TILE} width={4.5 * TILE} height="20" fill="#6f7688" />
      <rect x={22 * TILE} y={11.2 * TILE} width={4.5 * TILE} height="12" fill="#aeb4c4" />
      <rect x={22.4 * TILE} y={10.4 * TILE} width="16" height="18" fill="#0c0e14" />
      <rect x={22.4 * TILE + 3} y={10.4 * TILE + 3} width="10" height="4" fill="#46c46d" />
      <rect x={24.4 * TILE} y={11.3 * TILE} width="5" height="5" fill="#eef0f6" />
      <rect x={25.2 * TILE} y={11.3 * TILE} width="5" height="5" fill="#d97757" />
      {/* plants */}
      {[
        [0.9, 4.6],
        [27, 4.6],
        [35, 4.6],
        [21.6, 19],
        [0.9, 15],
        [35, 12.6],
      ].map(([tx, ty]) => (
        <g key={`${tx}-${ty}`}>
          <ellipse cx={tx! * TILE} cy={ty! * TILE + 10} rx="8" ry="2" fill="rgb(0 0 0 / 25%)" />
          <g transform={`translate(${tx! * TILE - 8} ${ty! * TILE - 16})`}>
            <Sprite rows={PLANT} palette={PLANT_COLORS} />
          </g>
        </g>
      ))}
    </g>
  );
}

/** Desk edges drawn over seated people, so they sit behind their desks. */
function DeskFronts() {
  return (
    <g>
      {deskEntries.map(([id, d]) => (
        <rect key={id} x={d.x * TILE} y={(d.y + 2) * TILE - 2} width={4 * TILE} height="2" fill="#565c6c" />
      ))}
    </g>
  );
}
