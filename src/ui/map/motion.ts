// Движение на карте: из того, что случилось (story.ts), — что едет, откуда, куда и когда.
// Новое состояние уже нарисовано; здесь поверх него едут копии, а настоящие фишки ждут их
// приезда невидимыми. Ничего не решает: доиграть или бросить на полпути — итог тот же.

import { ME } from '../../party.ts';
import { withoutExtra } from '../../rules/state.ts';
import type { Case } from '../../rules/types.ts';
import type { Beast } from '../beasts.ts';
import { chief, faceOf, shortName, signed, type Seating } from '../words.ts';
import { flying, flyingOrder, handcar, handMark, hut, luggage, safe, slip, slipHalf, stamp, token } from './pictures.ts';
import type { PlaceId, Step } from './story.ts';
import { at, box, group, n, oval, strokes, svg, text, type Point } from './svg.ts';

export interface Mark extends Point { scale: number }
export type Marks = ReadonlyMap<string, Mark> & Map<string, Mark>;
// Фишка на карте; base — её место и размер внутри участка, unit — масштаб участка.
// area — где его нажимают, mine — можно ли его выбрать: свой или в зоне.
export interface Piece extends Mark { unit: number; case: Case; node: SVGGElement; base: readonly [number, number, number]; area: { x: number; y: number; w: number; h: number } | null; mine: boolean }
// Пешка на счётной дорожке: from и total — путь от нуля.
export interface Pawn { seat: number; points: number; from: number; total: number; put(along: number): void }

export interface Stage {
  fx: SVGGElement;
  live: SVGGElement;
  steps: readonly Step[];
  points: ReadonlyMap<number, number>;      // сколько баллов прибавилось участку
  marks: Marks; before: Marks;
  pieces: ReadonlyMap<number, Piece>; stood: ReadonlyMap<number, Piece>;
  pawns: readonly Pawn[];
  wide: boolean;
  table: Seating;
  yards: readonly string[];
  road(a: number, b: number): readonly Point[] | null;
  rails: readonly Point[];
  kind(c: Case): Beast;                     // чей рисунок на фишке
  says(actor: number | null): void;         // чей ход пошёл сейчас
  haste: number;                            // во сколько раз быстрее обычного
  gate: Point;                              // откуда приезжают, когда колоды на карте нет
}

export interface Motion { finish(): void }

const LONGEST_MS = 2400;                    // ход целиком — не дольше: остальное ускоряется
// Сколько идёт и через сколько начинается следующее.
const TIMES: Readonly<Record<Step['kind'], readonly [number, number]>> = {
  quarter: [600, 250], arrive: [560, 300], sign: [420, 260], leave: [1300, 420], settle: [1000, 760], send: [1000, 760], refuse: [1200, 900],
  stamp: [700, 480], folder: [600, 380], door: [500, 320], flag: [600, 320], ban: [700, 200], opened: [600, 380], complaint: [800, 560],
  repay: [560, 380], void: [700, 420], suit: [1000, 760], order: [900, 620],
};
const LENT = [1150, 950] as const;          // подпись соседа: от его участка к делу — и оттиск

interface Item { from: number; to: number; frame(k: number): void; end?(): void; done?: boolean }

const ease = (k: number): number => (k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2);
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

// Точка ломаной на доле пути k.
function along(points: readonly Point[]): (k: number) => Point {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y));
  const all = lengths.reduce((sum, d) => sum + d, 0);
  return (k) => {
    let left = Math.min(1, Math.max(0, k)) * all;
    for (let i = 0; i < lengths.length; i++) {
      const d = lengths[i]!, a = points[i]!, b = points[i + 1]!;
      if (left <= d && d > 0) return { x: mix(a.x, b.x, left / d), y: mix(a.y, b.y, left / d) };
      left -= d;
    }
    return points[points.length - 1]!;
  };
}

export function play(stage: Stage, done: () => void): Motion {
  const { fx, steps, marks, before, pieces, stood, wide } = stage, size = wide ? 1.4 : 1;
  const items: Item[] = [], hidden = new Set<SVGGElement>(), slid = new Set<Piece>();
  // Под копиями — сияние участка и надписи, над ними — оттиски.
  const under = group(''), middle = group(''), over = group('');
  fx.append(under, middle, over);

  const put = (node: SVGElement, p: Point, scale: number, lift = 0): void =>
    node.setAttribute('transform', `translate(${n(p.x)} ${n(p.y - lift)}) scale(${n(scale)})`);
  const show = (node: SVGElement, k: number): void => node.setAttribute('opacity', n(Math.min(1, Math.max(0, k))));
  const hide = (node: SVGGElement): void => { hidden.add(node); node.classList.add('coming'); };
  const reveal = (node: SVGGElement): void => { hidden.delete(node); node.classList.remove('coming'); };

  const near = (key: string): Mark => marks.get(key) ?? before.get(key) ?? { ...stage.gate, scale: size };
  const placeMark = (place: PlaceId): Mark => ('zone' in place ? near(`zone-${place.zone}`) : near(`feet-${place.seat}`));

  // ── Копии зверей: одна на дело, пока оно не встанет на место или не уедет ──

  interface Ghost { node: SVGGElement; spot: Mark; here: boolean }
  const ghosts = new Map<number, Ghost>();
  function ghost(c: Case, place: PlaceId): Ghost {
    const known = ghosts.get(c.id);
    if (known) return known;
    const old = stood.get(c.id), node = group('ghost', token(stage.kind(c), c)), home = placeMark(place);
    const made: Ghost = { node, here: old !== undefined, spot: old ?? { x: home.x, y: home.y, scale: 0.8 * home.scale } };
    put(node, made.spot, made.spot.scale);
    if (!made.here) show(node, 0);
    middle.append(node);
    ghosts.set(c.id, made);
    return made;
  }
  const strip = (g: Ghost, c: Case, more: SVGGElement[] = []): void => {
    // В дорогу — без папок: дело закрыто; чемодан при себе.
    g.node.textContent = '';
    g.node.append(...more, token(stage.kind(c), { ...withoutExtra(c), thickness: 0, signs: 0 }), at(21, 1, 1, luggage()));
  };

  // Дорогой от места к месту: выходит из своей точки, дальше — по середине дороги.
  function way(from: Point, to: Point, a: number | null, b: number): (k: number) => Point {
    const road = a === null ? null : stage.road(a, b);
    if (!road) return (k) => ({ x: mix(from.x, to.x, k), y: mix(from.y, to.y, k) - Math.sin(k * Math.PI) * 14 * size });
    const start = near(`feet-${a}`), points = Math.hypot(road[0]!.x - start.x, road[0]!.y - start.y) < Math.hypot(road[road.length - 1]!.x - start.x, road[road.length - 1]!.y - start.y) ? road : road.slice().reverse();
    const go = along(points), first = points[0]!, last = points[points.length - 1]!;
    return (k) => {
      const p = go(k), leave = (1 - k) ** 2, come = k ** 2;
      return { x: p.x + (from.x - first.x) * leave + (to.x - last.x) * come, y: p.y + (from.y - first.y) * leave + (to.y - last.y) * come };
    };
  }

  // ── Мелкое: оттиск падает, вымпел взлетает ──

  function drop(art: SVGElement, p: Point, scale: number, from: number, to: number, end?: () => void): void {
    const node = group('', art);
    show(node, 0);
    over.append(node);
    items.push({ from, to, end, frame: (k) => {
      const fall = Math.min(1, k / 0.35);
      put(node, p, scale * mix(2.3, 1, ease(fall)));
      show(node, k < 0.75 ? fall * 1.4 : (1 - k) * 4);
    } });
  }
  function carry(art: SVGElement, a: Point, b: Point, scale: number, from: number, to: number): void {
    const node = group('', art);
    show(node, 0);
    over.append(node);
    items.push({ from, to, frame: (k) => {
      const e = ease(k);
      put(node, { x: mix(a.x, b.x, e), y: mix(a.y, b.y, e) }, scale * (1 + Math.sin(k * Math.PI) * 0.35), Math.sin(k * Math.PI) * 26 * size);
      show(node, k < 0.9 ? k * 8 : (1 - k) * 10);
    } });
  }
  const words = (label: string, tone: string): SVGGElement => {
    const half = label.length * 4.4 + 7;
    return group(`sign-words ${tone}`, ...strokes([['paper', box(-half, -11, 2 * half, 21)], ['l alert', box(-half + 2, -9, 2 * half - 4, 17)]]), text('label alarm', 0, 5, 14.1, label, 'middle'));
  };
  const ring = (p: Point, scale: number, from: number, to: number): void => {
    const node = svg('path', { class: 'l halo-ring', d: oval(0, 0, 14) });
    show(node, 0);
    over.append(node);
    items.push({ from, to, frame: (k) => { put(node, p, scale * mix(0.6, 1.9, k)); show(node, 1 - k); } });
  };

  // ── Расписка: на новой карте листка уже нет, поэтому двигается его копия ──

  // Долги соседей между собой на карте не видны — их листок появляется у кредитора только на время показа.
  const slipKey = (seat: number, to: number): string => `slip-${to}-${seat}`;
  const slipMark = (seat: number, to: number): Mark => before.get(slipKey(seat, to)) ?? near(`seat-${to}`);
  const wasSeen = (node: SVGElement, seat: number, to: number): void => { if (!before.has(slipKey(seat, to))) show(node, 0); };
  function takeOff(seat: number, to: number, from: number, till: number): void {
    const p = slipMark(seat, to), node = group('', slip(faceOf(stage.table, seat)));
    put(node, p, p.scale);
    wasSeen(node, seat, to);
    over.append(node);
    items.push({ from, to: till, frame: (k) => { put(node, p, p.scale, ease(k) * 22 * p.scale); show(node, (1 - k) * 2); } });
  }
  function tear(seat: number, to: number, from: number, till: number): void {
    const p = slipMark(seat, to), face = faceOf(stage.table, seat);
    for (const side of [-1, 1]) {
      const node = group('', slipHalf(face, side));
      over.append(node);
      const frame = (k: number): void => {
        const e = ease(k);
        node.setAttribute('transform', `translate(${n(p.x + side * e * 13 * p.scale)} ${n(p.y + e * e * 16 * p.scale)}) rotate(${n(side * e * 34)}) scale(${n(1.25 * p.scale)})`);
        show(node, (1 - k) * 2.5);
      };
      frame(0);
      wasSeen(node, seat, to);
      items.push({ from, to: till, frame });
    }
  }

  // ── Шаги ──

  let clock = 60;
  const lastLeft = new Map<string, number>();   // когда с места ушёл последний
  const turns: { actor: number | null; from: number; to: number }[] = [];

  for (const step of steps) {
    // Чужая подпись ещё должна доехать.
    const [ms, pause] = step.kind === 'sign' && step.hand !== undefined ? LENT : TIMES[step.kind], from = clock, to = clock + ms, now = turns[turns.length - 1];
    if (now && now.actor === step.actor) now.to = to;
    else turns.push({ actor: step.actor, from, to });
    clock += pause;
    if (step.kind === 'settle' || step.kind === 'send' || step.kind === 'leave') lastLeft.set(JSON.stringify(step.at), from);

    switch (step.kind) {
      case 'quarter': {
        const card = marks.get('event');
        if (card) ring(card, card.scale * 2.6, from, to);
        break;
      }
      case 'arrive': {
        const g = ghost(step.case, step.at), real = pieces.get(step.case.id), deck = marks.get('deck') ?? { ...stage.gate, scale: size };
        const seat = 'seat' in step.at ? step.at.seat : null, end = step.settled ? near(`seat-${seat!}`) : real ?? g.spot;
        const target = { x: end.x, y: end.y, scale: step.settled ? 0.5 * end.scale : real ? real.scale : g.spot.scale };
        if (real) hide(real.node);
        items.push({ from, to, frame: (k) => {
          const e = ease(k);
          put(g.node, { x: mix(deck.x, target.x, e), y: mix(deck.y, target.y, e) }, mix(0.5 * size, target.scale, e), Math.sin(k * Math.PI) * 20 * size);
          show(g.node, step.settled && k > 0.8 ? (1 - k) * 5 : k * 6);
        }, end: () => {
          g.spot = target;
          if (real) { reveal(real.node); show(g.node, 0); }
        } });
        g.spot = target;
        break;
      }
      case 'repay':
      case 'sign': {
        const spot = pieces.get(step.case.id) ?? ghost(step.case, step.at).spot;
        const goal = { x: spot.x + 11 * spot.scale, y: spot.y }, lent = step.kind === 'sign' && step.hand !== undefined, falls = lent ? mix(from, to, 0.62) : from;
        if (lent) carry(stamp(), near(`seat-${step.hand}`), goal, 1.9 * spot.scale, from, falls);
        drop(stamp(), goal, 1.9 * spot.scale, falls, to);
        if (step.kind === 'repay') takeOff(step.seat, step.to, from + 160, to + 260);
        break;
      }
      case 'void':
        takeOff(step.seat, step.to, from, to);
        break;
      case 'suit': {
        tear(step.seat, step.to, from, to);
        const home = near(`seat-${step.seat}`);
        const node = group('', svg('g', { transform: 'rotate(-10)' }, words('иск', '')));
        drop(node, { x: Math.max(home.x, 44 * size), y: home.y - 14 * home.scale }, 1.2 * size, mix(from, to, 0.3), to + 350);
        break;
      }
      case 'leave': {
        const g = ghost(step.case, step.at), start = g.spot, scale = Math.min(start.scale, 0.95 * size);
        const walk = 0.5, ride = along(stage.rails), stop = stage.rails[0]!;
        items.push({ from, to, frame: (k) => {
          if (k <= walk) {
            const p = way(start, stop, null, 0)(ease(k / walk));
            put(g.node, p, mix(start.scale, scale, k / walk), Math.abs(Math.sin(k * 26)) * 4 * size);
            show(g.node, 1);
          } else {
            const e = (k - walk) / (1 - walk);
            put(g.node, ride(e * e), scale * 0.8, 4 * size);
            show(g.node, (1 - e) * 5);
          }
        }, end: () => show(g.node, 0) });
        // С чемоданом — сразу, на дрезину — у «Вокзала».
        items.push({ from, to: from + 1, frame() {}, end: () => strip(g, step.case) });
        items.push({ from: mix(from, to, walk), to: mix(from, to, walk) + 1, frame() {}, end: () => strip(g, step.case, [at(0, 2, 1, handcar())]) });
        break;
      }
      case 'settle':
      case 'send': {
        const g = ghost(step.case, step.at), start = g.spot, real = step.kind === 'send' ? pieces.get(step.case.id) : undefined;
        const home = step.kind === 'settle' ? near(`seat-${step.to}`) : real ?? near(`feet-${step.to}`), end = step.kind === 'settle' ? 0.55 * home.scale : real ? real.scale : 0.6 * home.scale;
        const go = way(start, home, 'seat' in step.at ? step.at.seat : null, step.to);
        if (real) hide(real.node);
        if (step.kind === 'settle') items.push({ from, to: from + 1, frame() {}, end: () => strip(g, step.case) });
        items.push({ from, to, frame: (k) => {
          put(g.node, go(ease(k)), mix(start.scale, end, k), Math.abs(Math.sin(k * 24)) * 4 * size);
          show(g.node, step.kind === 'settle' && k > 0.88 ? (1 - k) * 8 : 1);
        }, end: () => {
          show(g.node, 0);
          if (real) reveal(real.node);
        } });
        if (step.kind === 'settle') drop(hut(), { x: home.x + 16 * home.scale, y: home.y + 4 * home.scale }, 1.3 * home.scale, to - 120, to + 700);
        break;
      }
      case 'refuse': {
        const real = pieces.get(step.case.id), g = ghost(step.case, step.at), start = g.spot, home = near(`feet-${step.to}`);
        const go = way(start, home, 'seat' in step.at ? step.at.seat : null, step.to);
        if (real) hide(real.node);
        items.push({ from, to, frame: (k) => {
          put(g.node, go(ease(k < 0.5 ? k * 1.7 : Math.max(0, (1 - k) * 1.7))), start.scale, Math.abs(Math.sin(k * 24)) * 4 * size);
          show(g.node, 1);
        }, end: () => {
          if (real) { show(g.node, 0); reveal(real.node); }
        } });
        drop(words('отказ', ''), { x: home.x, y: home.y - 20 * home.scale }, size, mix(from, to, 0.4), to + 200);
        break;
      }
      case 'stamp': {
        const home = near(`seat-${step.seat}`);
        const node = group('', svg('g', { transform: 'rotate(-10)' }, words(step.words, step.words === 'чисто' ? 'calm' : '')));
        drop(node, { x: Math.max(home.x, 44 * size), y: home.y - 14 * home.scale }, 1.1 * size, from, to + 250);
        break;
      }
      case 'folder':
        carry(flying('folder'), near(`seat-${step.seat}`), near(`tray-${step.seat}`), 0.8 * near(`tray-${step.seat}`).scale, from, to);
        break;
      case 'door': {
        const door = near(`safe-${step.seat}`);
        drop(safe(1), door, 0.9 * door.scale, from, to);
        ring({ x: door.x, y: door.y - 8 * door.scale }, door.scale, from + 150, to + 150);
        break;
      }
      case 'opened': {
        const door = near(`safe-${step.seat}`);
        drop(safe(0), door, 0.9 * door.scale, from, to);
        ring({ x: door.x, y: door.y - 8 * door.scale }, door.scale, from + 150, to + 150);
        break;
      }
      case 'flag': {
        const flag = near(`flag-${step.seat}`);
        carry(flying('flag'), near(`seat-${step.seat}`), flag, flag.scale, from, to);
        break;
      }
      case 'ban': {
        const ban = near(`ban-${step.seat}`);
        ring(ban, 1.5 * ban.scale, from, to);
        ring(ban, 1.5 * ban.scale, from + 200, to + 200);
        break;
      }
      case 'complaint':
        carry(flying('complaint'), near(`seat-${step.seat}`), near(`seat-${step.to}`), 1.1 * size, from, to);
        break;
      case 'order': {
        const { order, seat, spot } = step, home = near(`seat-${seat}`);
        const piece = spot && (pieces.get(spot.case.id) ?? stood.get(spot.case.id) ?? ghost(spot.case, spot.at).spot), goal = piece ? { x: piece.x, y: piece.y - 14 * piece.scale } : near(`seat-${step.to}`);
        // «Выемка» — рубашкой и к тому, кто изъял: что на карте, соседям не показано.
        if (order === 'seize') {
          drop(flyingOrder(order), goal, 0.9 * size, from, to - 200);
          carry(handMark(0, 1), goal, home, 1.6 * size, mix(from, to, 0.35), to + 250);
        } else if (piece || step.to !== seat) carry(flyingOrder(order), home, goal, 1.05 * size, from, to);
        else drop(flyingOrder(order), { x: Math.max(home.x, 24 * size), y: home.y - 14 * home.scale }, 1.3 * size, from, to);
        break;
      }
    }
  }

  // ── Чей ход: сияет участок, у таблички — имя ──

  for (const { actor, from } of turns.slice(1)) items.push({ from, to: from + 1, frame() {}, end: () => stage.says(actor) });
  for (const { actor, from, to } of turns) {
    if (actor === null || actor === ME || !stage.yards[actor]) continue; // свой ход человек и так знает
    const plate = near(`plate-${actor}`), name = shortName(chief(actor, stage.table)), half = Math.max(36, name.length * 4.6 + 6);
    const node = group('', svg('path', { class: 'l actor-yard', d: stage.yards[actor]! }));
    const tag = at(plate.x - 11 * plate.scale, plate.y, plate.scale < 0.8 ? 1 : Math.max(1, plate.scale * 0.95), group('actor-name', svg('path', { class: 'pill-fill', d: box(-half, -11, 2 * half, 22) }), text('label strong', 0, 5, 14.1, name, 'middle')));
    show(node, 0);
    show(tag, 0);
    under.append(node);
    under.append(tag);
    const till = to + 150;
    items.push({ from, to: till, frame: (k) => { show(node, Math.min(k * 8, (1 - k) * 8)); show(tag, Math.min(k * 8, (1 - k) * 8)); } });
  }

  // ── Соседи по очереди сдвигаются, когда место освободилось ──

  for (const [id, piece] of pieces) {
    const old = stood.get(id);
    if (!old || hidden.has(piece.node) || Math.hypot(old.x - piece.x, old.y - piece.y) < 1) continue;
    const left = Math.max(0, ...lastLeft.values()), [x, y, k] = piece.base;
    const offset = (share: number) => piece.node.setAttribute('transform', `translate(${n(x + ((old.x - piece.x) / piece.unit) * share)} ${n(y + ((old.y - piece.y) / piece.unit) * share)}) scale(${n(k)})`);
    offset(1);
    slid.add(piece);
    items.push({ from: left + 260, to: left + 620, frame: (share) => offset(1 - ease(share)) });
  }

  // ── Баллы: пешки идут по дорожке, над участком — сколько ──

  const last = Math.max(600, ...items.map((one) => one.to));
  for (const pawn of stage.pawns) {
    if (Math.abs(pawn.from - pawn.total) < 0.5) continue;
    pawn.put(pawn.from);
    items.push({ from: last * 0.35, to: last, frame: (k) => pawn.put(mix(pawn.from, pawn.total, ease(k))) });
  }
  for (const [seat, amount] of stage.points) {
    if (!amount) continue;
    const plate = near(`plate-${seat}`), words = signed(amount), half = words.length * 5.6 + 8;
    const node = group('gain-words', svg('path', { class: 'paper', d: box(-half, -17, 2 * half, 23) }), text('label strong', 0, 0.6, 18, words, 'middle'));
    const rise = (k: number) => put(node, { x: plate.x + 40 * plate.scale, y: plate.y + 34 * size }, size, k * 16);
    rise(0);
    show(node, 0);
    over.append(node);
    items.push({ from: last - 500, to: last + 700, frame: (k) => { rise(k); show(node, Math.min(k * 6, (1 - k) * 4)); } });
  }

  // ── Часы ──

  const total = Math.max(...items.map((one) => one.to)), speed = Math.max(1, total / LONGEST_MS) * stage.haste;
  let start = -1, asked = 0, over_ = false;

  function finish(): void {
    if (over_) return;
    over_ = true;
    window.cancelAnimationFrame(asked);
    fx.textContent = '';
    for (const node of hidden) node.classList.remove('coming');
    for (const { node, base: [x, y, k] } of slid) node.setAttribute('transform', `translate(${n(x)} ${n(y)}) scale(${n(k)})`);
    for (const pawn of stage.pawns) pawn.put(pawn.total);
    done();
  }
  function tick(time: number): void {
    if (over_) return;
    if (start < 0) start = time;
    const t = (time - start) * speed;
    for (const item of items) {
      if (item.done || t < item.from) continue;
      item.frame(Math.min(1, (t - item.from) / (item.to - item.from)));
      if (t >= item.to) {
        item.done = true;
        item.end?.();
      }
    }
    if (t >= total) finish();
    else asked = window.requestAnimationFrame(tick);
  }
  if (turns[0]) stage.says(turns[0].actor);  // первый — сразу, не дожидаясь кадра
  asked = window.requestAnimationFrame(tick);
  // Вкладка в фоне кадров не даёт — партия из-за этого не стоит.
  window.setTimeout(finish, total / speed + 1500);
  return { finish };
}
