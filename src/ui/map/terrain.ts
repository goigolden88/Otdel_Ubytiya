// Земля под участками: бор, дороги кольцом, тропы к зонам, рельсы, озёра, горизонтали. От
// партии зависят только раскладка и чей участок где, поэтому рисуется один раз на размер экрана.

import { ME } from '../../party.ts';
import { OWN, RIVAL, ZONE, type Layout, type Spot } from './layout.ts';
import { faceOf, type Seating } from '../words.ts';
import { seatClass } from './pictures.ts';
import { at, box, curve, group, hand, n, oval, patch, strokes, svg, type Hand, type Point, type Stroke } from './svg.ts';

// ── Что растёт ──

const PLANTS: readonly (readonly Stroke[])[] = [
  [['q shade', 'M-6 .8Q3 -2 13 -.6Q8 2.4 -1 2.2Z'], ['trunk', 'M-1.2 0V-4H1.2V0Z'],
    ['pine', 'M-7.4 -3Q0 -5 7.4 -3L3.8 -8.4H5.4L2.4 -13H3.8L0 -19.6L-3.8 -13H-2.4L-5.4 -8.4H-3.8Z'], ['q pine3', 'M0 -4.2Q4 -4.2 7.4 -3L3.8 -8.4H5.4L2.4 -13H3.8L0 -19.6Z'], ['l', 'M-7.4 -3Q0 -5 7.4 -3L3.8 -8.4H5.4L2.4 -13H3.8L0 -19.6L-3.8 -13H-2.4L-5.4 -8.4H-3.8Z']],
  [['q shade', 'M-5 .8Q3 -2 12 -.6Q8 2.4 -1 2.2Z'], ['trunk', 'M-1.2 0V-5H1.2V0Z'],
    ['pine2', 'M-6 -4Q0 -6 6 -4L0 -25Z'], ['q pine', 'M0 -5.2Q3.6 -5 6 -4L0 -25Z'], ['l', 'M-6 -4Q0 -6 6 -4L0 -25Z'], ['l thin', 'M-3.8 -9l3 .8M-2.6 -14l2 .8M3.6 -10.4l-2 1']],
  [['q shade', 'M-6 .8Q3 -2 13 -.6Q8 2.4 -1 2.2Z'], ['birch', 'M-1.3 0L-.8 -9H.9L1.3 0Z'], ['l thin', 'M-1 -3h1.2M0 -5.6h1'],
    ['leaf', 'M-1 -7Q-8.6 -6.6 -7.6 -12.6Q-6 -20 0 -20Q7 -19.4 7.6 -12Q7.6 -6.6 -1 -7Z'], ['l thin', 'M-4 -11.4q2-2.4 4 0M1 -14.6q2-2.2 3.6 0']],
  [['q shade', 'M-5 .8Q3 -1 9 0Q5 2 -1 1.8Z'], ['leaf', 'M-5.4 0Q-7 -5 -2.4 -5.6Q0 -8.6 3 -5.6Q7 -4.6 5.4 0Z']],
];

const LITTLE: Readonly<Record<string, readonly Stroke[]>> = {
  stump: [['q shade', 'M-5 1Q2 -1 10 0Q6 2.6 -1 2.4Z'], ['wood2', 'M-4.6 1V-4H4.6V1Q0 2.6 -4.6 1Z'], ['wood', oval(0, -4, 4.6, 1.9)], ['l thin', oval(0, -4, 2.2, 0.8)]],
  log: [['q shade', 'M-11 1.4Q2 -1 15 .4Q8 3.6 -8 3.4Z'], ['wood2', 'M-10 -3.4L9 -5.6Q12.4 -3.4 10 .2L-9 2.4Z'], ['wood', oval(-9.6, -0.4, 2, 2.9)], ['l thin', 'M-5 -1.4L4 -2.4M-1 .4L7 -.6'], ['l', 'M2 -4.8L4.4 -9']],
  reeds: [['l reed', 'M-4 0Q-5 -8 -6 -10M0 0V-13M4 0Q4.6 -7 6.4 -9'], ['cattail', 'M-7 -10h2v-5h-2ZM-1 -13h2v-5.4h-2ZM5.4 -9h2v-5h-2Z']],
  puddle: [['water', 'M-12 0Q-10 -5 0 -4.6Q11 -5 12 -.4Q10 4 -1 3.6Q-11 4 -12 0Z'], ['l wave', 'M-6 -1h5M1 1.4h5']],
  rock: [['q shade', 'M-5 1Q3 -1 10 0Q6 2.6 -1 2.4Z'], ['stone', 'M-6 1L-4 -4.4L.6 -6L5 -3L6.4 1Z'], ['l thin', 'M-.4 -5.6L-1.4 -1.6']],
  flowers: [['l reed', 'M-4 0V-4M0 1V-5M4 0V-3.4'], ['paper', oval(-4, -5, 1.6)], ['gold', oval(0, -6, 1.7)], ['red', oval(4, -4.4, 1.5)]],
  ravine: [['ravine', 'M-15 -3Q-8 -7 0 -3.4Q8 -.6 15 -4Q10 3 1 2.4Q-8 -.4 -15 -3Z'], ['l thin', 'M-11 -5.4v-3M-6 -5.6v-3.4M-1 -4v-3M4 -2.6v-3M9 -2.6v-3']],
  mushroom: [['paper', 'M-1 0V-3.4H1V0Z'], ['red', 'M-3.6 -3Q-3 -7 0 -7Q3 -7 3.6 -3Z']],
};

const ROSE: readonly Stroke[] = [
  ['paper', oval(0, 0, 22)], ['l thin', oval(0, 0, 13)], ['l thin', 'M-22 0H22M0 -11V22'], ['stone', 'M-8 -8L0 -3L8 -8L3 0L8 8L0 3L-8 8L-3 0Z'],
  ['paper2', 'M0 -13L2.6 -2.6L13 0L2.6 2.6L0 13L-2.6 2.6L-13 0L-2.6 -2.6Z'], ['red', 'M0 -13L2.6 -2.6L0 0L-2.6 -2.6Z'],
];

// Трава на поляне.
const tufts = (a: Area, next: Hand, size: number): SVGPathElement[] => Array.from({ length: Math.round((a.rx * a.ry) / (420 * size * size)) }, () => {
  const x = a.x + (next() * 2 - 1) * a.rx * 0.86, y = a.y + (next() * 2 - 1) * a.ry * 0.86;
  return svg('path', { class: 'l tuft', d: `M${n(x)} ${n(y)}l-${2 * size} -${3 * size}m${2 * size} ${3 * size}v-${4 * size}m0 ${4 * size}l${2 * size} -${3 * size}` });
});

// Чем участок отличается с виду; порядок — как у DISTRICTS в src/data/tables.ts.
const FEATURES: readonly (readonly string[])[] = [
  ['flowers', 'mushroom', 'flowers', 'stump'], ['ravine', 'rock', 'ravine', 'rock'], ['puddle', 'reeds', 'puddle', 'reeds'],
  ['log', 'stump', 'log', 'mushroom'], ['stump', 'stump', 'rock', 'stump'], ['reeds', 'puddle', 'reeds', 'reeds'],
];

interface Area extends Point { rx: number; ry: number }

const area = (spot: Spot, size: { width: number; height: number }, grow = 0): Area =>
  ({ x: spot.x, y: spot.y, rx: (size.width / 2 + 2.5) * spot.scale + grow, ry: (size.height / 2 + 2.5) * spot.scale + grow });
const districtArea = (spot: Spot, seat: number): Area => area(spot, seat ? RIVAL : OWN);
const zoneArea = (spot: Spot): Area => area(spot, ZONE, -2);

// Ближе единицы — внутри.
const inside = (p: Point, a: Area, grow: number): boolean =>
  Math.abs((p.x - a.x) / (a.rx + grow)) ** 3.4 + Math.abs((p.y - a.y) / (a.ry + grow)) ** 3.4 < 1;

// Дорога от a к b с выгибом наружу от середины карты.
function road(a: Point, b: Point, bend: number, middle: Point, next: Hand): Point[] {
  const far = Math.hypot(b.x - a.x, b.y - a.y), points: Point[] = [];
  const mx = (a.x + b.x) / 2 - middle.x, my = (a.y + b.y) / 2 - middle.y, length = Math.hypot(mx, my) || 1;
  const steps = Math.max(3, Math.round(far / 38));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, out = Math.sin(t * Math.PI) * far * bend, shake = i && i < steps ? (next() - 0.5) * 7 : 0;
    points.push({ x: a.x + (b.x - a.x) * t + (mx / length) * out + shake, y: a.y + (b.y - a.y) * t + (my / length) * out + shake });
  }
  return points;
}

// glow — слой между дорогами и полянами; roads и lanes — одни и те же дороги, контуром и
// точками; rails — от «Вокзала» к краю карты; yards и glades — границы участков и зон.
export interface Terrain {
  node: SVGGElement; glow: SVGGElement; roads: ReadonlyMap<string, string>; lanes: ReadonlyMap<string, readonly Point[]>;
  rails: readonly Point[]; yards: readonly string[]; glades: readonly string[];
}

export const roadKey = (a: number, b: number): string => `${Math.min(a, b)}-${Math.max(a, b)}`;

export function terrain(l: Layout, table: Seating): Terrain {
  const { players } = table;
  const { width: w, height: h, margin: m } = l;
  const next = hand(players * 31 + (l.wide ? 7 : 3)), size = l.wide ? 1.55 : 1;
  const middle: Point = { x: w / 2, y: h / 2 };
  const districts = l.districts.map(districtArea), zones = l.zones.map(zoneArea), areas = [...districts, ...zones];
  const decks: Area[] = [l.decks, l.event].flatMap((s) => (s ? [{ x: s.x, y: s.y, rx: 50 * s.scale, ry: 40 * s.scale }] : []));

  // ── Дороги ──
  const roads = new Map<string, string>(), ways = new Map<string, readonly Point[]>(), lanes: Point[][] = [];
  l.districts.forEach((spot, seat) => {
    const to = (seat + 1) % l.districts.length;
    const lane = road(spot, l.districts[to]!, l.wide ? 0.12 : 0.05, middle, next);
    roads.set(roadKey(seat, to), curve(lane));
    ways.set(roadKey(seat, to), lane);
    lanes.push(lane);
  });
  const trails: Point[][] = l.zones.flatMap((spot) => [...l.districts]
    .sort((a, b) => Math.hypot(a.x - spot.x, a.y - spot.y) - Math.hypot(b.x - spot.x, b.y - spot.y))
    .slice(0, 2).map((to) => road(spot, to, 0.04, middle, next)));
  const station = l.zones[0]!, platform: Point = { x: station.x, y: station.y + 14 * station.scale };
  const sideways = l.rail.x <= 0 || l.rail.x >= w;
  const rails = [
    l.rail, sideways ? { x: l.rail.x + (platform.x - l.rail.x) * 0.45, y: l.rail.y } : { x: l.rail.x, y: l.rail.y + (platform.y - l.rail.y) * 0.45 },
    { x: platform.x + (sideways ? Math.sign(l.rail.x - platform.x) * 26 * size : 0), y: platform.y },
    { x: platform.x + (sideways ? -Math.sign(l.rail.x - platform.x) : -1) * 34 * station.scale, y: platform.y },
  ];
  const railway = curve(rails);

  // ── Озёра и холмы: где просторнее всего ──
  const busy = [...lanes.flat(), ...trails.flat(), ...dense(rails)];
  const clear = (p: Point): number => Math.min(
    p.x - m, w - m - p.x, p.y - m, h - m - p.y,
    ...[...areas, ...decks].map((a) => Math.max(Math.abs(p.x - a.x) - a.rx, Math.abs(p.y - a.y) - a.ry)),
    ...busy.map((b) => Math.hypot(b.x - p.x, b.y - p.y) - 5 * size));
  const lakes: Area[] = [];
  let compass = null as Area | null;
  for (let round = 0; round < 3; round++) {
    let best: Point | null = null, room = 13 * size;
    for (let i = 0; i < 240; i++) {
      const p = { x: m + next() * (w - 2 * m), y: m + next() * (h - 2 * m) };
      const free = Math.min(clear(p), ...lakes.map((a) => Math.hypot(a.x - p.x, a.y - p.y) - a.rx - 40 * size));
      if (free > room) [best, room] = [p, free];
    }
    // Роза ветров — где для озера уже тесно.
    if (best && !compass && round && room > 24 * size) {
      compass = { ...best, rx: 27 * size, ry: 34 * size };
      lakes.push(compass);
    } else if (best) lakes.push({ ...best, rx: Math.min(room * 0.98, 46 * size), ry: Math.min(room * 0.62, 27 * size) });
  }

  // ── Бор ──
  const trees: (Point & { kind: number; k: number })[] = [];
  const gap = 10.5 * size;
  for (let i = 0; i < (l.wide ? 5200 : 2600); i++) {
    const p = { x: m + 4 + next() * (w - 2 * m - 8), y: m + 16 * size + next() * (h - 2 * m - 16 * size) };
    if (areas.some((a) => inside(p, a, 6 * size)) || areas.some((a) => inside({ x: p.x, y: p.y - 12 * size }, a, 0))) continue;
    if (decks.some((a) => inside(p, a, 0)) || lakes.some((a) => inside(p, a, 5 * size))) continue;
    if (busy.some((b) => Math.hypot(b.x - p.x, b.y - 2 - p.y) < 9.5 * size)) continue;
    if (trees.some((t) => Math.abs(t.x - p.x) < gap && Math.hypot(t.x - p.x, (t.y - p.y) * 1.5) < gap)) continue;
    const r = next();
    trees.push({ ...p, kind: r < 0.5 ? 0 : r < 0.8 ? 1 : r < 0.91 ? 2 : 3, k: size * (0.82 + next() * 0.36) });
  }
  trees.sort((a, b) => a.y - b.y);

  // ── Сборка ──
  const lay = (points: readonly Point[], ...names: string[]) => names.map((name) => svg('path', { class: name, d: curve(points) }));
  const glades = zones.map((a) => patch(a.x, a.y, a.rx, a.ry, next, 0.035));
  const yards = districts.map((a) => patch(a.x, a.y, a.rx, a.ry, next, 0.022));
  const glow = group('');
  const node = group('land',
    svg('defs', {}, ...PLANTS.map((art, i) => {
      const symbol = group('map', ...strokes(art));   // копии видят стили только от своей группы
      symbol.id = `plant-${i}`;
      return symbol;
    })),
    svg('path', { class: 'q ground', d: box(0, 0, w, h) }),
    ...Array.from({ length: l.wide ? 9 : 6 }, () => svg('path', { class: 'q mottle', d: patch(next() * w, next() * h, (40 + next() * 60) * size, (28 + next() * 40) * size, next, 0.2) })),
    ...Array.from({ length: l.wide ? 5 : 4 }, () => {
      const x = next() * w, y = next() * h, rx = (50 + next() * 40) * size, ry = rx * 0.62;
      return group('contours', ...[1, 0.76, 0.52, 0.3].map((k) => svg('path', { d: patch(x, y, rx * k, ry * k, next, 0.07) })));
    }),
    ...lakes.filter((a) => a !== compass).map((a) => group('lake', svg('path', { class: 'shore', d: patch(a.x, a.y, a.rx + 3 * size, a.ry + 3 * size, next, 0.05) }),
      svg('path', { class: 'water', d: patch(a.x, a.y, a.rx, a.ry, next, 0.07) }),
      svg('path', { class: 'l wave', d: `M${n(a.x - a.rx * 0.5)} ${n(a.y - 2)}q${3 * size} -${2 * size} ${6 * size} 0t${6 * size} 0M${n(a.x)} ${n(a.y + a.ry * 0.4)}q${3 * size} -${2 * size} ${6 * size} 0t${6 * size} 0` }),
      ...(a.rx > 18 * size ? [at(a.x - a.rx * 0.82, a.y + a.ry * 0.5, size * 0.85, ...strokes(LITTLE.reeds!))] : []))),
    ...trails.flatMap((t) => lay(t, 'l trail')),
    ...['sleepers', 'rail', 'rail-in'].map((name) => svg('path', { class: `l ${name}`, d: railway })),
    ...lanes.flatMap((lane) => lay(lane, 'l road-edge')), ...lanes.flatMap((lane) => lay(lane, 'l road')), ...lanes.flatMap((lane) => lay(lane, 'l road-dash')),
    ...(compass ? [at(compass.x, compass.y, size, ...strokes(ROSE))] : []),
    glow,
    // Поляны участков и зон.
    ...glades.map((d) => group('yard neutral', svg('path', { class: 'yard-fill', d }))),
    ...yards.map((d, seat) => {
      const automat = seat >= players;
      return group(`yard ${seatClass(faceOf(table, seat), automat)}`, svg('path', { class: 'yard-fill', d }), svg('path', { class: 'yard-wash', d }), svg('path', { class: 'l yard-edge', d }));
    }),
    // Дорожка, на которой ждут звери.
    ...districts.map((a, seat) => svg('path', { class: 'q queue', d: patch(a.x + (seat !== ME ? 0 : a.rx * 0.14), a.y + a.ry * 0.8, a.rx * (seat !== ME ? 0.86 : 0.76), a.ry * 0.13, next, 0.08) })),
    ...areas.flatMap((a) => tufts(a, next, size)),
    ...districts.flatMap((a, seat) => (seat < players ? decor(a, seat, faceOf(table, seat), l.districts[seat]!.scale) : [])),
    ...trees.map((t) => svg('use', { href: `#plant-${t.kind}`, transform: `translate(${n(t.x)} ${n(t.y)})scale(${n(t.k)})` })));
  return { node, glow, roads, lanes: ways, rails: dense(rails).reverse(), yards, glades };
}

// Промежуточные точки: лес обходит рельсы целиком.
function dense(points: readonly Point[]): Point[] {
  return points.slice(1).flatMap((b, i) => {
    const a = points[i]!, steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 12);
    return Array.from({ length: steps + 1 }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps }));
  });
}

// Приметы участка — по краям поляны, где предметов партии нет.
function decor(a: Area, seat: number, face: number, scale: number): SVGGElement[] {
  const spots: Point[] = seat !== ME ? [{ x: -0.93, y: -0.52 }, { x: 0.95, y: 0.2 }, { x: -0.9, y: 0.98 }, { x: 0.55, y: 1 }]
    : [{ x: -0.98, y: -0.1 }, { x: 0.98, y: -0.55 }, { x: -0.55, y: 0.97 }, { x: 0.985, y: 0.9 }];
  return spots.map((p, i) => at(a.x + p.x * a.rx, a.y + p.y * a.ry, scale * 0.72, ...strokes(LITTLE[FEATURES[face]![i]!]!)));
}
