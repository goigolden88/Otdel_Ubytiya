// Карта квартала — поле партии. Земля рисуется раз на размер экрана (terrain.ts), места и
// фишки — от состояния после каждого хода. Чужой сейф — только через safeView. Карта сама
// ничего не решает: сообщает, на что нажали.

import type { Habit } from '../../data/habits.ts';
import { HABITS } from '../../data/habits.ts';
import { TABLES } from '../../data/tables.ts';
import { ME } from '../../party.ts';
import { district, isLawful, neighbours } from '../../rules/state.ts';
import type { Case, Game } from '../../rules/types.ts';
import { safeView } from '../../rules/view.ts';
import { el, fill } from '../dom.ts';
import { quarterCard } from '../quarter.ts';
import { caseText, chief, count, isAutomat, place } from '../words.ts';
import { layout, mapScale, OWN, RIVAL, ZONE, type Layout, type Spot } from './layout.ts';
import {
  banSign, die, emblem, eventArt, habitArt, hut, line, office, pawn, pen, pile, safe, seatClass, stamp, token, tokenHeight, tray, zoneArt, type EventArt,
} from './pictures.ts';
import { at, box, group, n, oval, strokes, svg, text } from './svg.ts';
import { roadKey, terrain, type Terrain } from './terrain.ts';

// Место на карте: участок или зона.
export type PlaceId = { readonly seat: number } | { readonly zone: number };
export interface Chosen { place: PlaceId | null; case: number | null }
export const samePlace = (a: PlaceId | null, b: PlaceId | null): boolean => JSON.stringify(a) === JSON.stringify(b);

export const casesAt = (g: Game, at: PlaceId): Case[] => ('seat' in at ? district(g, at.seat).open : g.zones[at.zone]!);
export const placeName = (g: Game, at: PlaceId): string =>
  ('seat' in at ? place(at.seat, g.players).slice(1, -1) : TABLES[g.players].zones[at.zone]!);

export interface BoardDoes {
  pick(place: PlaceId | null, caseId: number | null): void;
  card(): void;                             // перечитать карту квартала
}
export interface Board { node: HTMLElement; draw(g: Game, chosen: Chosen): void }

const FINGER = 50;                          // …и 44 точки
const LABEL = 14.1;                          // единиц карты: на самом узком телефоне — 12 точек
const LAPS = 50;                             // клеток на счётной дорожке

export function board(does: BoardDoes): Board {
  const node = el('div', 'map-box');
  let state: { g: Game; chosen: Chosen } | null = null;
  let size = '', scene: SVGSVGElement | null = null, plan: Layout | null = null, live = group('live');
  let land: Terrain | null = null;

  // Земля меняется только с размером окна и числом мест.
  function lay(g: Game): void {
    const width = Math.round(node.clientWidth) || 360, height = Math.round(node.clientHeight) || 480;
    const key = `${width}×${height}×${g.players}`;
    if (key === size) return;
    size = key;
    const { scale, wide } = mapScale(width, height);
    plan = layout(width / scale, height / scale, wide, g.districts.length - 1, g.zones.length);
    land = terrain(plan, g.players);
    live = group('live');
    scene = svg('svg', { class: wide ? 'map wide' : 'map', viewBox: `0 0 ${n(plan.width)} ${n(plan.height)}`, role: 'group', 'aria-label': 'Карта квартала' },
      land.node, creases(plan), frame(plan), svg('clipPath', { id: 'inside' }, svg('path', { d: box(plan.margin, plan.margin, plan.width - 2 * plan.margin, plan.height - 2 * plan.margin) })), live);
    land.node.addEventListener('click', () => does.pick(null, null));
    fill(node, scene);
  }

  function draw(g: Game, chosen: Chosen): void {
    state = { g, chosen };
    lay(g);
    const l = plan!, beast = chosen.case === null ? null : findBeast(g, chosen.case);
    fill(land!.glow, ...(beast ? welcome(g, beast) : []));
    fill(live, ...borders(g, chosen),
      ...(l.decks ? [at(l.decks.x, l.decks.y, l.decks.scale, decks(g))] : []),
      ...(l.event ? [eventCard(g, l.event)] : []),
      ...l.zones.map((spot, z) => zoneNode(g, z, spot, chosen)),
      ...l.districts.map((spot, seat) => (seat === ME ? ownNode(g, spot, chosen, beast) : rivalNode(g, seat, spot, chosen, beast))),
      ...pawns(g, l));
    tighten(node);
  }

  // Выбран зверь — видно, к кому из соседей его можно поселить: дорога светится.
  function welcome(g: Game, c: Case): SVGElement[] {
    return neighbours(g, ME).filter((seat) => isLawful(district(g, seat), c))
      .map((seat) => svg('path', { class: 'l lit-road', d: land!.roads.get(roadKey(ME, seat)) ?? '' }));
  }

  function eventCard(g: Game, spot: Spot): SVGGElement {
    const card = quarterCard(g);
    const node = at(spot.x, spot.y, spot.scale, ...strokes([['q shade', box(-49, -33, 104, 74)], ['card-back', 'M-53 -35L49 -39L53 31L-49 35Z'], ['paper', box(-52, -36, 104, 70)], ['l gold', box(-48.6, -32.6, 97.2, 63.2)]]),
      text('label soft', 12, -20, 9.4, `Квартал ${g.quarter} из ${g.rules.quarters}`, 'middle'),
      at(-30, 6, 0.86, eventArt(artOf(g))),
      ...wrap(card?.title ?? '', 9).map((words, i, all) => fit('label strong', 14, 10 + (i - (all.length - 1) / 2) * 13.4, 12.4, words, 66, 'middle')),
      ...strokes([['l clip', 'M-30 -30V-42Q-30 -46 -26.4 -46Q-22.8 -46 -22.8 -42V-27Q-22.8 -24.4 -25.2 -24.4Q-27.4 -24.4 -27.4 -27V-39']]));
    node.append(hit('event', -52, -44, 104, 80, `Карта квартала: ${card?.title ?? ''}. Перечитать`, does.card));
    node.classList.add('event-card');
    return node;
  }

  // ── Места ──

  // Чей ход и что выбрано — светится граница места.
  function borders(g: Game, chosen: Chosen): SVGElement[] {
    const { place: at } = chosen, d = at && ('seat' in at ? land!.yards[at.seat] : land!.glades[at.zone]);
    return [svg('g', { 'clip-path': 'url(#inside)' }, ...(g.turn ? [svg('path', { class: 'l moving-place', d: land!.yards[g.turn.seat]! })] : []),
      ...(d ? [svg('path', { class: 'l chosen-under', d }), svg('path', { class: 'l chosen-place', d })] : []))];
  }

  function zoneNode(g: Game, z: number, spot: Spot, chosen: Chosen): SVGGElement {
    const id: PlaceId = { zone: z }, name = TABLES[g.players].zones[z]!, cases = g.zones[z]!;
    const size = LABEL * Math.max(1, 1 / spot.scale), k = size / LABEL, width = (name.length * 7.3 + 14) * k;
    const node = at(spot.x - (ZONE.width * spot.scale) / 2, spot.y - (ZONE.height * spot.scale) / 2, spot.scale,
      at(50, 58, 0.98, zoneArt(name)),
      svg('path', { class: 'plate', d: `M${n(50 - width / 2)} ${n(80 - 16 * k)}h${n(width)}l-3.4 ${n(8 * k)}l3.4 ${n(8 * k)}h${n(-width)}l3.4 ${n(-8 * k)}Z` }),
      fit('label', 50, 80 - 3.6 * k, size, name, width - 8, 'middle'),
      hit(`place-z${z}`, 0, -2, ZONE.width, 84, `${name}: нейтральная зона, дел — ${cases.length}`, () => does.pick(id, null)),
      ...cases.map((c, i) => piece(g, c, i ? 81 : 19, Math.min(65, 81 - 16 * k), 0.84, id, chosen,
        // Пальцу — не меньше 44 точек: на узком телефоне место нажатия шире самой зоны.
        [i ? 1 : -1, Math.max(50, FINGER / spot.scale)])));
    return node;
  }

  function piece(g: Game, c: Case, x: number, y: number, scale: number, id: PlaceId, chosen: Chosen, [shift, width]: readonly [number, number] = [0, 0]): SVGGElement {
    const mine = 'zone' in id || id.seat === ME, on = chosen.case === c.id;
    const planned = mine && district(g, ME).plan !== null && c.habits.includes(district(g, ME).plan!);
    const node = at(x, y - (on ? 3 : 0), scale, token(c, planned));
    node.setAttribute('class', on ? 'token chosen-token' : 'token');
    if (mine) {
      // В зоне границы нажатия сходятся посередине, на участке — вокруг фишки.
      const from = shift ? (shift > 0 ? 50 - x : 50 - x - width) : -width / 2, height = Math.max(tokenHeight(c) + 4, (shift ? width : FINGER) / scale);
      node.append(hit(`piece-${c.id}`, from / scale, 5 - height, width / scale, height, `${caseText(c).name}, подписей ${c.signs} из ${c.thickness}`, () => does.pick(id, c.id)));
    }
    return node;
  }

  // Имя участка: знак и цвет хозяина, счёт; чей ход — табличка в цвет.
  function plate(g: Game, seat: number, width: number, points: boolean, scale: number): SVGGElement {
    const automat = isAutomat(seat, g.players), moving = g.turn?.seat === seat, k = Math.max(1, 1 / scale);
    return group(moving ? 'title moving' : 'title',
      svg('path', { class: 'q shade', d: `M3 3H${width + 2}V20H3Z` }),
      svg('path', { class: 'plate', d: `M8 0H${width}V18H8Z` }),
      svg('path', { class: 'own-fill', d: oval(9, 9, 9.6) }), at(9, 9, 1.3, emblem(seat, automat)),
      fit('label', 21.6, 13.8, LABEL * k, placeName(g, { seat }), width - 24 - (points ? 24 : 0)),
      ...(points ? [svg('path', { class: 'score', d: `M${width - 24} 0H${width}V18H${width - 24}Z` }), text('label strong', width - 12, 14.2, 14.2 * k, count(district(g, seat).points), 'middle')] : []));
  }

  // На дворе: вымпелы и договоры, сейф, лоток, печати.
  function vetoed(g: Game, seat: number): boolean {
    return Object.values(district(g, seat).veto).some((until) => (until ?? 0) >= g.quarter);
  }
  // Вето суда — оттиск на крыше отдела; какое именно — в листе.
  const veto = (x: number, y: number, scale: number): SVGGElement => at(x, y, scale, svg('g', { transform: 'rotate(-12)' },
    ...strokes([['paper', box(-20, -9, 40, 18)], ['l alert', box(-17.6, -6.8, 35.2, 13.6)]]), text('label alarm', 0, 4.4, 13, 'вето', 'middle')));

  function signs(g: Game, seat: number, c: Case | null, spots: readonly [number, number][], scale: number): SVGGElement[] {
    const { bans } = district(g, seat);
    return bans.map((habit: Habit, i) => {
      const [x, y] = spots[i]!, node = at(x, y, scale, banSign(habit, c?.habits.includes(habit)));
      node.append(svg('title', {}, `Запрет: ${HABITS[habit].full}`));
      return node;
    });
  }

  function rivalNode(g: Game, seat: number, spot: Spot, chosen: Chosen, c: Case | null): SVGGElement {
    const id: PlaceId = { seat }, d = district(g, seat), automat = isAutomat(seat, g.players), { doors } = safeView(g, ME, seat);
    const shown = d.open.slice(0, d.open.length > 4 ? 3 : 4), more = d.open.length - shown.length;
    const step = Math.min(36, 100 / Math.max(1, shown.length + (more ? 1 : 0)));
    const near = neighbours(g, ME).includes(seat), good = c && near && isLawful(d, c);
    const node = at(spot.x - (RIVAL.width * spot.scale) / 2, spot.y - (RIVAL.height * spot.scale) / 2, spot.scale,
      ...huts(d.residents.length, spot.x < plan!.width / 2 ? [[112, 96], [115, 34], [113, 62]] : [[-4, 96], [-7, 34], [-5, 62]], spot.scale),
      at(24, 67, automat ? 0.98 : 0.86, office(seat, automat)),
      ...signs(g, seat, c, [[64, 41], [91, 41]], 0.96),
      ...(automat ? [] : [
        at(57, 67, 0.72, safe(doors)), at(77, 67, 0.74, tray(d.folders)),
        ...Array.from({ length: d.seals }, (_, i) => at(91.5 + (i % 2) * 8.4 + (i > 1 ? 2 : 0), 67 - (i > 1 ? 5 : 0), 0.82, stamp())).reverse(),
        at(49, 18.6, 1, line(56, d.streak, d.contracts))]),
      ...(vetoed(g, seat) ? [veto(25, 43, 1.08 * Math.max(1, 1 / spot.scale))] : []),
      plate(g, seat, 105, !automat, spot.scale),
      hit(`place-d${seat}`, 0, 0, RIVAL.width, RIVAL.height, `Участок ${place(seat, g.players)}, ${chief(seat, g.players)}: баллы ${count(d.points)}, открытых дел ${d.open.length}`, () => does.pick(id, null)),
      ...shown.map((one, i) => piece(g, one, 18 + i * step, 102, 0.72, id, chosen)),
      ...(more ? [moreTag(18 + shown.length * step, 90, more)] : []),
      ...(good ? [tag(54, 57, 'примут', Math.max(1, 1 / spot.scale))] : []));
    node.setAttribute('class', seatClass(seat, automat));
    return node;
  }

  function ownNode(g: Game, spot: Spot, chosen: Chosen, c: Case | null): SVGGElement {
    const id: PlaceId = { seat: ME }, d = district(g, ME), { doors } = safeView(g, ME, ME);
    // Все не встают — последние ждут за табличкой «+3», а выбранный виден всегда.
    const most = spot.scale > 1.4 ? 6 : 5, first = d.open.slice(0, d.open.length > most ? most - 1 : most), more = d.open.length - first.length;
    const hidden = d.open.find((one, i) => i >= first.length && one.id === chosen.case);
    const shown = hidden ? [...first.slice(0, -1), hidden] : first;
    const step = Math.min(52, 262 / Math.max(1, shown.length + (more ? 0.8 : 0))), { planCases } = g.rules.numbers;
    const actions = g.turn?.seat === ME ? g.turn.actions : 0;
    const node = at(spot.x - (OWN.width * spot.scale) / 2, spot.y - (OWN.height * spot.scale) / 2, spot.scale,
      ...huts(d.residents.length, [[303, 62], [321, 58], [331, 72], [289, 58]], 2),
      at(33, 119, 1.22, office(ME, false)),
      ...(vetoed(g, ME) ? [veto(36, 84, 1.25)] : []),
      ...signs(g, ME, c, [[84, 36], [115, 36]], 1.22),
      ...(d.plan ? [at(137, 12, 1, planCard(d.plan, d.planDone, planCases))] : []),
      at(190, 61, 1.05, tray(d.folders)), at(219, 61, 1.05, safe(doors)),
      ...Array.from({ length: d.seals }, (_, i) => at(243 + i * 10.6, 61, 1.12, stamp())),
      at(176, 3, 1, line(100, d.streak, d.contracts)),
      plate(g, ME, 124, true, spot.scale),
      ...Array.from({ length: actions }, (_, i) => at(294 + i * 15, 24, 1, pen())),
      hit('place-d0', 0, 0, OWN.width, OWN.height, `Ваш участок ${place(ME, g.players)}: открытых дел ${d.open.length}`, () => does.pick(id, null)),
      ...shown.map((one, i) => piece(g, one, 98 + i * step, 122, 1, id, chosen, [0, step])),
      ...(more ? [moreTag(98 + shown.length * step, 104, more)] : []));
    node.setAttribute('class', seatClass(ME, false));
    return node;
  }

  // Размер поменяли — та же партия на новой карте.
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => { if (state && node.clientWidth) draw(state.g, state.chosen); }).observe(node);
  }
  return { node, draw };
}

// ── Части ──

export function artOf(g: Game): EventArt {
  const card = g.event === null ? undefined : g.rules.events[g.event];
  return !card ? 'audit' : card.kind === 'risk' ? 'risk' : card.event;
}

const findBeast = (g: Game, id: number): Case | null =>
  [...g.zones, ...g.districts.map((d) => d.open)].flat().find((c) => c.id === id) ?? null;

const round = (x: number, y: number, w: number, h: number, r: number): string =>
  `M${x + r} ${y}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - 2 * r}q0 ${r} ${-r} ${r}h${2 * r - w}q${-r} 0 ${-r} ${-r}v${2 * r - h}q0 ${-r} ${r} ${-r}Z`;

// Домики жильцов — где на участке просторно; сколько их точно — в листе.
const huts = (residents: number, spots: readonly [number, number][], scale: number): SVGGElement[] =>
  (scale > 1.4 ? spots.slice(0, residents) : []).map(([x, y]) => at(x, y, 0.9, hut()));

const tag = (x: number, y: number, words: string, scale: number): SVGGElement => at(x, y, scale, group('tag',
  svg('path', { class: 'tag-fill', d: round(-27, -9.6, 54, 19, 9) }), fit('label strong', 0, 4.6, LABEL, words, 50, 'middle')));

const moreTag = (x: number, y: number, more: number): SVGGElement => at(x, y, 1, ...strokes([['manila', 'M-14 12V-9H-5L-3 -12H14V12Z']]), text('label strong', 0, 6, 16, `+${more}`, 'middle'));

function planCard(habit: Habit, done: number, all: number): SVGGElement {
  const node = group('plan-card', ...strokes([['q shade', box(2, 2, 35, 50)], ['paper', 'M0 0H35L36.4 48H1Z']]),
    text('label soft', 18, 13, LABEL, 'план', 'middle'), at(18, 25, 0.82, habitArt(habit)),
    ...Array.from({ length: all }, (_, i) => svg('path', { class: i < done ? 'red' : 'slot', d: oval(12.6 + i * 11, 41, 3.6) })),
    ...strokes([['red', oval(18, -0.6, 2.6)]]));
  node.append(svg('title', {}, `Личный план: ${HABITS[habit].full}, убыли ${done} из ${all}`));
  return node;
}

const decks = (g: Game): SVGGElement => group('decks', at(-28, 20, 1.05, pile('cases', 24)), at(12, 20, 1.05, pile('events', g.deck.length - g.quarter)), at(44, 18, 1.1, die()));

// Нажимаемое место: прозрачный прямоугольник поверх рисунка, с именем для читалки.
function hit(id: string, x: number, y: number, w: number, h: number, name: string, onClick: () => void): SVGRectElement {
  const rect = svg('rect', { id, class: 'hit', x: n(x), y: n(y), width: n(w), height: n(h), rx: 8, role: 'button', tabindex: 0, 'aria-label': name });
  rect.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  rect.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    onClick();
  });
  return rect;
}

// Подпись не шире своего места: другой шрифт на телефоне бывает шире.
function fit(name: string, x: number, y: number, size: number, words: string, room: number, anchor = 'start'): SVGTextElement {
  const node = text(name, x, y, size, words, anchor);
  node.dataset.room = n(room);
  return node;
}
function tighten(root: Element): void {
  for (const node of root.querySelectorAll<SVGTextElement>('text[data-room]')) {
    const room = Number(node.dataset.room);
    if (node.getComputedTextLength?.() > room) {
      node.setAttribute('textLength', String(room));
      node.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
  }
}

export function wrap(words: string, limit: number): string[] {
  const lines: string[] = [''];
  for (const word of words.split(' ')) {
    const last = lines[lines.length - 1]!;
    if (last && last.length + word.length + 1 > limit) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines;
}

// ── Края карты: счётная дорожка ──

// Точка дорожки на расстоянии s от левого нижнего угла, по часовой стрелке.
function track(l: Layout): { length: number; point(s: number): { x: number; y: number; side: number } } {
  const half = l.margin / 2, w = l.width - l.margin, h = l.height - l.margin, length = 2 * (w + h);
  return {
    length,
    point(s) {
      let t = ((s % length) + length) % length;
      if (t < h) return { x: half, y: l.height - half - t, side: 0 };
      if ((t -= h) < w) return { x: half + t, y: half, side: 1 };
      if ((t -= w) < h) return { x: l.width - half, y: half + t, side: 2 };
      return { x: l.width - half - (t - h), y: l.height - half, side: 3 };
    },
  };
}

function frame(l: Layout): SVGGElement {
  const { width: w, height: h, margin: m } = l, { length, point } = track(l), step = length / LAPS;
  const ticks: string[] = [], numbers: SVGTextElement[] = [], dark: string[] = [];
  for (let i = 0; i < LAPS; i++) {
    const edge = point((i - 0.5) * step), next = point((i + 0.5) * step);
    ticks.push(edge.side % 2 ? `M${n(edge.x)} ${n(edge.y - m / 2)}v${m}` : `M${n(edge.x - m / 2)} ${n(edge.y)}h${m}`);
    if (i % 2 && edge.side === next.side) {
      dark.push(edge.side % 2 ? box(Math.min(edge.x, next.x), edge.y - m / 2, Math.abs(next.x - edge.x), m) : box(edge.x - m / 2, Math.min(edge.y, next.y), m, Math.abs(next.y - edge.y)));
    }
    if (i % 5 === 0) {
      const p = point(i * step);
      numbers.push(fit('label track-number', p.x, p.y + 4.6, l.wide ? 14 : LABEL, String(i), m - 1, 'middle'));
    }
  }
  return group('frame',
    svg('path', { class: 'frame-fill', 'fill-rule': 'evenodd', d: `${box(0, 0, w, h)}${box(m, m, w - 2 * m, h - 2 * m)}` }),
    svg('path', { class: 'q frame-dark', d: dark.join('') }),
    svg('path', { class: 'l thin', d: ticks.join('') }),
    svg('path', { class: 'l', d: box(m, m, w - 2 * m, h - 2 * m) }), ...numbers);
}

function pawns(g: Game, l: Layout): SVGGElement[] {
  const { length, point } = track(l), step = length / LAPS, size = l.wide ? 1.35 : 1;
  const cells = new Map<number, number[]>();
  for (let seat = 0; seat < g.players; seat++) {
    const cell = Math.max(0, district(g, seat).points) % LAPS;
    cells.set(cell, [...(cells.get(cell) ?? []), seat]);
  }
  return [...cells].flatMap(([cell, seats]) => seats.map((seat, i) => {
    const p = point(cell * step + (i - (seats.length - 1) / 2) * 11.5 * size);
    const rim = 9.4 * size, within = (v: number, to: number): number => Math.min(to - rim, Math.max(rim, v));   // за край не выглядывает
    const node = at(within(p.x, l.width), within(p.y, l.height), size, ...(district(g, seat).points >= LAPS ? [svg('path', { class: 'lap', d: oval(0, 0, 9) })] : []), pawn(seat));
    node.append(svg('title', {}, `${chief(seat, g.players)}: ${count(district(g, seat).points)}`));
    return node;
  }));
}

// Сгибы бумажной карты.
function creases({ width: w, height: h, wide }: Layout): SVGGElement {
  const folds = wide ? [0.25, 0.5, 0.75] : [0.5];
  return group('creases', ...folds.map((k) => svg('path', { d: `M${n(w * k)} 0V${n(h)}` })), svg('path', { d: `M0 ${n(h * 0.5)}H${n(w)}` }));
}
