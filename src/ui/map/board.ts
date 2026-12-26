// Карта квартала — поле партии. Земля рисуется раз на размер экрана (terrain.ts), места и
// фишки — от состояния после каждого хода, движение между двумя состояниями — motion.ts.
// Чужой сейф — только через safeView. Карта сама ничего не решает: сообщает, на что нажали,
// а что светится, приносит поле (aims.ts).

import type { Habit } from '../../data/habits.ts';
import { HABITS } from '../../data/habits.ts';
import { TABLES } from '../../data/tables.ts';
import { ME } from '../../party.ts';
import { district, neighbours } from '../../rules/state.ts';
import type { Case, Game } from '../../rules/types.ts';
import { safeView } from '../../rules/view.ts';
import { STATION, type Aim, type Aims, type Chosen } from '../aims.ts';
import { calm } from '../die.ts';
import { el, fill } from '../dom.ts';
import { quarterCard } from '../quarter.ts';
import { caseText, chief, count, isAutomat, place, twins } from '../words.ts';
import { layout, mapScale, OWN, RIVAL, ZONE, type Layout, type Spot } from './layout.ts';
import { play, type Marks, type Motion, type Pawn, type Piece } from './motion.ts';
import {
  actArt, banSign, die, emblem, eventArt, habitArt, hut, line, office, pawn, pen, pile, safe, seatClass, stamp, token, tokenHeight, tray, zoneArt, type EventArt,
} from './pictures.ts';
import type { PlaceId, Step } from './story.ts';
import { at, box, group, n, oval, strokes, svg, text } from './svg.ts';
import { roadKey, terrain, type Terrain } from './terrain.ts';

export const samePlace = (a: PlaceId | null, b: PlaceId | null): boolean => JSON.stringify(a) === JSON.stringify(b);

export const casesAt = (g: Game, at: PlaceId): Case[] => ('seat' in at ? district(g, at.seat).open : g.zones[at.zone]!);
export const placeName = (g: Game, at: PlaceId): string =>
  ('seat' in at ? place(at.seat, g.players).slice(1, -1) : TABLES[g.players].zones[at.zone]!);

export interface BoardDoes {
  pick(place: PlaceId | null, caseId: number | null): void;
  card(): void;                             // перечитать карту квартала
  laid(): void;                             // размер сменился — карта нарисована заново
}

export interface Board {
  node: HTMLElement;
  draw(g: Game, chosen: Chosen, aims: Aims): void;
  // Показать, что случилось; done — когда всё доехало. Движения нет — сразу.
  play(steps: readonly Step[], was: Game, done: (moved: boolean) => void): void;
  busy(): boolean;
  finish(): void;                           // доиграть сразу
}

const LABEL = 14.1;                          // единиц карты: на самом узком телефоне — 12 точек
const LAPS = 50;                             // клеток на счётной дорожке: с пятидесяти — второй круг

export function board(does: BoardDoes): Board {
  const node = el('div', 'map-box');
  let state: { g: Game; chosen: Chosen; aims: Aims } | null = null;
  let size = '', plan: Layout | null = null, land: Terrain | null = null;
  let live = group('live'), lit = group('aims'), fx = group('fx');
  // Где что стоит сейчас и стояло кадром раньше: между ними и движение.
  let marks: Marks = new Map(), before: Marks = new Map();
  let pieces = new Map<number, Piece>(), stood = new Map<number, Piece>();
  let runners: Pawn[] = [];
  let motion: Motion | null = null;
  let finger = 50;                          // место для пальца: 44 точки в единицах карты

  // Земля меняется только с размером окна и числом мест.
  function lay(g: Game): void {
    // На совсем низком экране карта выше своего места и листается: иначе участки не читаются.
    const width = Math.round(node.clientWidth) || 360, room = Math.round(node.clientHeight) || 480;
    const height = Math.max(room, width < 620 ? Math.round(width * (g.players > 5 ? 1.17 : g.players === 4 ? 1.14 : 1.06)) : 0);
    const key = `${width}×${height}×${g.players}`;
    if (key === size) return;
    size = key;
    const { scale, wide } = mapScale(width, height);
    finger = Math.max(50, 44.8 / scale);
    plan = layout(width / scale, height / scale, wide, g.districts.length - 1, g.zones.length);
    land = terrain(plan, g.players);
    live = group('live');
    lit = group('aims');
    fx = group('fx');
    const scene = svg('svg', { class: wide ? 'map wide' : 'map', viewBox: `0 0 ${n(plan.width)} ${n(plan.height)}`, role: 'group', 'aria-label': 'Карта квартала' },
      land.node, creases(plan), frame(plan), svg('clipPath', { id: 'inside' }, svg('path', { d: box(plan.margin, plan.margin, plan.width - 2 * plan.margin, plan.height - 2 * plan.margin) })), live, lit, fx);
    land.node.addEventListener('click', () => does.pick(null, null));
    if (height > room) scene.style.height = `${height}px`;
    fill(node, scene);
    if (height > room) node.scrollTop = height; // свой участок — внизу, с него и начинают
  }

  function draw(g: Game, chosen: Chosen, aims: Aims): void {
    motion?.finish();
    state = { g, chosen, aims };
    lay(g);
    [before, stood, marks, pieces] = [marks, pieces, new Map(), new Map()];
    const l = plan!, beast = chosen.case === null ? null : findBeast(g, chosen.case);
    if (l.decks) mark('deck', l.decks, 0, 0);
    if (l.event) mark('event', l.event, 0, 0);
    fill(land!.glow, ...welcome(aims));
    fill(live, ...borders(g, chosen, aims),
      ...(l.decks ? [at(l.decks.x, l.decks.y, l.decks.scale, decks(g))] : []),
      ...(l.event ? [eventCard(g, l.event)] : []),
      ...l.zones.map((spot, z) => zoneNode(g, z, spot, chosen, aims)),
      ...l.districts.map((spot, seat) => (seat === ME ? ownNode(g, spot, chosen, beast, aims) : rivalNode(g, seat, spot, beast, aims))),
      ...pawns(g, l));
    fill(lit, ...pills(chosen, aims));
    tighten(node);
  }

  // Точка места: x и y — в его единицах, от левого верхнего угла; колоды и карта — от середины.
  function mark(key: string, spot: Spot, x: number, y: number, frame = { width: 0, height: 0 }): void {
    marks.set(key, { x: spot.x + (x - frame.width / 2) * spot.scale, y: spot.y + (y - frame.height / 2) * spot.scale, scale: spot.scale });
  }

  // Зверь выбран — дорога к соседу, который его примет, светится.
  const welcome = ({ seats }: Aims): SVGElement[] => [...seats].filter(([, aim]) => !aim.why)
    .map(([seat]) => svg('path', { class: 'l lit-road', d: land!.roads.get(roadKey(ME, seat)) ?? '' }));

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

  // Чей ход, что выбрано и куда можно — светится граница места.
  function borders(g: Game, chosen: Chosen, { seats, station }: Aims): SVGElement[] {
    const { place: at } = chosen, d = at && borderOf(at);
    const open: PlaceId[] = [...[...seats].filter(([, aim]) => !aim.why).map(([seat]) => ({ seat })), ...(station && !station.why ? [{ zone: STATION }] : [])];
    return [svg('g', { 'clip-path': 'url(#inside)' }, ...open.map(litPlace),
      ...(g.turn ? [svg('path', { class: 'l moving-place', d: land!.yards[g.turn.seat]! })] : []),
      ...(d ? [svg('path', { class: 'l chosen-under', d }), svg('path', { class: 'l chosen-place', d })] : []))];
  }
  const borderOf = (at: PlaceId): string => ('seat' in at ? land!.yards[at.seat]! : land!.glades[at.zone]!);
  const litPlace = (at: PlaceId): SVGPathElement => svg('path', { class: 'lit-place', d: borderOf(at) });

  function zoneNode(g: Game, z: number, spot: Spot, chosen: Chosen, aims: Aims): SVGGElement {
    const id: PlaceId = { zone: z }, name = TABLES[g.players].zones[z]!, cases = g.zones[z]!;
    const size = LABEL * Math.max(1, 1 / spot.scale), k = size / LABEL, width = (name.length * 7.3 + 14) * k;
    const aim = z === STATION ? aims.station : null, height = Math.max(84, finger / spot.scale), alike = twins(cases);
    mark(`zone-${z}`, spot, 50, 58, ZONE);
    const node = at(spot.x - (ZONE.width * spot.scale) / 2, spot.y - (ZONE.height * spot.scale) / 2, spot.scale,
      at(50, 58, 0.98, zoneArt(name)),
      svg('path', { class: 'plate', d: `M${n(50 - width / 2)} ${n(80 - 16 * k)}h${n(width)}l-3.4 ${n(8 * k)}l3.4 ${n(8 * k)}h${n(-width)}l3.4 ${n(-8 * k)}Z` }),
      fit('label', 50, 80 - 3.6 * k, size, name, width - 8, 'middle'),
      hit(`place-z${z}`, 0, 82 - height, ZONE.width, height + 8, `${name}: нейтральная зона, дел — ${cases.length}${told(aim)}`, () => does.pick(id, null)),
      ...cases.map((c, i) => piece(g, c, i ? 81 : 19, Math.min(65, 81 - 16 * k), 0.84, id, chosen, aims, spot, ZONE, alike[i]!,
        // Пальцу — не меньше 44 точек: на узком телефоне место нажатия шире самой зоны.
        [i ? 1 : -1, Math.max(50, finger / spot.scale)])));
    node.id = `zone-${z}`;
    return node;
  }

  function piece(g: Game, c: Case, x: number, y: number, scale: number, id: PlaceId, chosen: Chosen, aims: Aims, spot: Spot, frame: { width: number; height: number }, twin: number,
    [shift, width]: readonly [number, number] = [0, 0]): SVGGElement {
    const mine = 'zone' in id || id.seat === ME, on = chosen.case === c.id, { gather } = aims;
    const planned = mine && district(g, ME).plan !== null && c.habits.includes(district(g, ME).plan!);
    const node = at(x, y - (on ? 3 : 0), scale, token(c, planned, twin));
    const fits = gather && samePlace(id, chosen.place) && gather.fit.includes(c.id), picked = gather?.picked.includes(c.id);
    node.setAttribute('class', ['token', mine && aims.ready ? 'can' : '', on || picked ? 'chosen-token' : fits ? 'fit-token' : ''].filter(Boolean).join(' '));
    node.dataset.case = String(c.id);
    if (picked) node.append(at(15, -tokenHeight(c) + 6, 1.1, ...strokes([['gold', oval(0, 0, 8)], ['l bold', 'M-3.6 .2L-1 3L4 -3']])));
    const put = { x: spot.x + (x - frame.width / 2) * spot.scale, y: spot.y + (y - frame.height / 2) * spot.scale };
    pieces.set(c.id, { ...put, scale: scale * spot.scale, unit: spot.scale, case: c, node, base: [x, y - (on ? 3 : 0), scale] });
    if (mine) {
      // В зоне границы нажатия сходятся посередине, на участке — вокруг фишки.
      const from = shift ? (shift > 0 ? 50 - x : 50 - x - width) : -width / 2, height = Math.max(tokenHeight(c) + 4, (shift ? width : finger / spot.scale) / scale), low = shift ? 1 : 5;
      node.append(hit(`piece-${c.id}`, from / scale, low - height, width / scale, height, `${caseText(c).name}, подписей ${c.signs} из ${c.thickness}${on ? told(aims.sign) : ''}`, () => does.pick(id, c.id)));
    }
    return node;
  }

  // Имя участка: знак и цвет хозяина, счёт; чей ход — табличка в цвет.
  function plate(g: Game, seat: number, width: number, points: boolean, scale: number): SVGGElement {
    const automat = isAutomat(seat, g.players), moving = g.turn?.seat === seat, k = Math.max(1, 1 / scale), room = 24 * Math.min(k, 1.3);
    const score = text('label strong', width - room / 2, 14.2, 14.2 * k, count(district(g, seat).points), 'middle');
    score.id = `score-${seat}`;
    return group(moving ? 'title moving' : 'title',
      svg('path', { class: 'q shade', d: `M3 3H${width + 2}V20H3Z` }),
      svg('path', { class: 'plate', d: `M8 0H${width}V18H8Z` }),
      svg('path', { class: 'own-fill', d: oval(9, 9, 9.6) }), at(9, 9, 1.3, emblem(seat, automat)),
      fit('label', 21.6, 13.8, LABEL * k, placeName(g, { seat }), width - 24 - (points ? room : 0)),
      ...(points ? [svg('path', { class: 'score', d: `M${n(width - room)} 0H${width}V18H${n(width - room)}Z` }), score] : []));
  }

  function vetoed(g: Game, seat: number): boolean {
    return Object.values(district(g, seat).veto).some((until) => (until ?? 0) >= g.quarter);
  }
  // Вето суда — оттиск на крыше отдела; какое именно — в листе.
  const veto = (x: number, y: number, scale: number): SVGGElement => {
    const node = at(x, y, scale, svg('g', { transform: 'rotate(-12)' },
      ...strokes([['paper', box(-20, -9, 40, 18)], ['l alert', box(-17.6, -6.8, 35.2, 13.6)]]), text('label alarm', 0, 4.8, LABEL, 'вето', 'middle')));
    node.setAttribute('class', 'veto');
    return node;
  };

  // Дорожные знаки запретов; у выбранного зверя запрещённая привычка — знак крупнее.
  function signs(g: Game, seat: number, c: Case | null, spots: readonly [number, number][], scale: number): SVGGElement[] {
    const { bans } = district(g, seat);
    return bans.map((habit: Habit, i) => {
      const [x, y] = spots[i]!, node = at(x, y, scale, banSign(habit, c?.habits.includes(habit)));
      node.append(svg('title', {}, `Запрет: ${HABITS[habit].full}`));
      return node;
    });
  }

  function rivalNode(g: Game, seat: number, spot: Spot, c: Case | null, aims: Aims): SVGGElement {
    const id: PlaceId = { seat }, d = district(g, seat), automat = isAutomat(seat, g.players), { doors } = safeView(g, ME, seat);
    const shown = d.open.slice(0, d.open.length > 4 ? 3 : 4), more = d.open.length - shown.length;
    const step = Math.min(29, 100 / Math.max(1, shown.length + (more ? 1 : 0))), alike = twins(d.open), near = neighbours(g, ME).includes(seat);
    for (const [key, x, y] of [['seat', 22, 62], ['plate', 54, 9], ['tray', 73, 62], ['safe', 54, 62], ['ban', 76, 35], ['flag', 60, 21], ['feet', 54, 90]] as const) mark(`${key}-${seat}`, spot, x, y, RIVAL);
    const node = at(spot.x - (RIVAL.width * spot.scale) / 2, spot.y - (RIVAL.height * spot.scale) / 2, spot.scale,
      ...huts(d.residents.length, spot.x < plan!.width / 2 ? [[112, 96], [115, 34], [113, 62]] : [[-4, 96], [-7, 34], [-5, 62]], spot.scale),
      at(22, 63, automat ? 0.94 : 0.78, office(seat, automat)),
      ...signs(g, seat, near ? c : null, [[62, 39], [90, 39]], 0.92),
      ...(automat ? [] : [
        at(53, 63, 0.7, safe(doors)), at(74, 63, 0.7, tray(d.folders)),
        ...Array.from({ length: d.seals }, (_, i) => at(87.5 + i * 5.6, 63 - (i % 2) * 2.4, 0.82, stamp())),
        at(46, 18.6, 1, line(56, d.streak, d.contracts))]),
      ...(vetoed(g, seat) ? [veto(24, 45, 0.98 * Math.max(1, 1 / spot.scale))] : []),
      plate(g, seat, 105, !automat, spot.scale),
      hit(`place-d${seat}`, 0, 0, RIVAL.width, Math.max(RIVAL.height, finger / spot.scale), `Участок ${place(seat, g.players)}, ${chief(seat, g.players)}: баллы ${count(d.points)}, открытых дел ${d.open.length}${told(aims.seats.get(seat) ?? null)}`, () => does.pick(id, null)),
      ...shown.map((one, i) => piece(g, one, 15 + i * step, 103, 0.66, id, { place: null, case: null }, aims, spot, RIVAL, alike[i]!)),
      ...(more ? [moreTag(15 + shown.length * step, 91, more)] : []));
    node.setAttribute('class', seatClass(seat, automat));
    node.id = `yard-${seat}`;
    return node;
  }

  function ownNode(g: Game, spot: Spot, chosen: Chosen, c: Case | null, aims: Aims): SVGGElement {
    const id: PlaceId = { seat: ME }, d = district(g, ME), { doors } = safeView(g, ME, ME);
    // Все не встают — последние ждут за табличкой «+3», а выбранный виден всегда.
    const most = spot.scale > 1.4 ? 6 : 5, first = d.open.slice(0, d.open.length > most ? most - 1 : most), more = d.open.length - first.length;
    const hidden = d.open.find((one, i) => i >= first.length && one.id === chosen.case);
    const shown = hidden ? [...first.slice(0, -1), hidden] : first, alike = twins(d.open);
    const step = Math.min(52, 262 / Math.max(1, shown.length + (more ? 0.8 : 0))), { planCases } = g.rules.numbers;
    const actions = g.turn?.seat === ME ? g.turn.actions : 0;
    for (const [key, x, y] of [['seat', 33, 112], ['plate', 62, 9], ['tray', 190, 60], ['safe', 219, 60], ['ban', 100, 36], ['flag', 180, 6], ['feet', 168, 118], ['own', 260, 0]] as const) mark(`${key}-${ME}`, spot, x, y, OWN);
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
      hit('place-d0', 0, 0, OWN.width, OWN.height, `Ваш участок ${place(ME, g.players)}: баллы ${count(d.points)}, печатей ${d.seals}, действий ${actions}, открытых дел ${d.open.length}`, () => does.pick(id, null)),
      ...shown.map((one, i) => piece(g, one, 98 + i * step, 122, 1, id, chosen, aims, spot, OWN, alike[d.open.indexOf(one)]!, [0, step])),
      ...(more ? [moreTag(98 + shown.length * step, 104, more)] : []));
    node.setAttribute('class', seatClass(ME, false));
    node.id = 'yard-0';
    return node;
  }

  // ── Что можно: подсвеченные места и жетоны ходов ──

  function pills(chosen: Chosen, { sign, seats, station, chips }: Aims): SVGElement[] {
    const l = plan!, k = l.wide ? 1.4 : 1, out: SVGElement[] = [];
    for (const [seat, aim] of seats) {
      const { x, y } = marks.get(`feet-${seat}`)!;
      out.push(pill(l, x, y, k, aim, false));
    }
    const spot = chosen.case === null ? undefined : pieces.get(chosen.case);
    // Подпись — у ног зверя; само касание — по нему же.
    if (spot && sign && !sign.why) out.push(pill(l, spot.x, spot.y + 5 * k, k, sign, false));
    if (station) {
      const zone = l.zones[STATION]!;
      out.push(pill(l, zone.x, zone.y - (ZONE.height * zone.scale) / 2 - 2 * k, k, station, true));
    }
    if (chips.length && chosen.place) {
      const { x, y } = 'zone' in chosen.place ? { x: l.zones[chosen.place.zone]!.x, y: l.zones[chosen.place.zone]!.y - (ZONE.height * l.zones[chosen.place.zone]!.scale) / 2 - 2 * k }
        : chosen.place.seat === ME ? marks.get('own-0')! : marks.get(`feet-${chosen.place.seat}`)!;
      const widths = chips.map((one) => pillWidth(one.words) * k + 5), all = widths.reduce((sum, w) => sum + w, 0);
      const middle = within(x, all / 2 + 4, l.width - all / 2 - 4);
      let from = middle - all / 2;
      chips.forEach((one, i) => {
        out.push(pill(l, from + widths[i]! / 2, y, k, one, true));
        from += widths[i]!;
      });
    }
    return out;
  }

  // Жетон хода: значок и слово. press — нажимается сам, иначе — место под ним.
  function pill(l: Layout, x: number, y: number, k: number, aim: Aim, press: boolean): SVGGElement {
    const width = pillWidth(aim.words), half = (width * k) / 2;
    const node = at(within(x, half + 3, l.width - half - 3), within(y, 17 * k, l.height - 13 * k), k, svg('g', { class: aim.why ? 'pill no' : 'pill' },
      svg('path', { class: 'q shade', d: round(-width / 2 + 2, -10, width, 25, 12) }), svg('path', { class: 'pill-fill', d: round(-width / 2, -12, width, 24, 12) }),
      aim.why ? at(-width / 2 + 13, 0, 1, svg('path', { class: 'l cross', d: 'M-4.4 -4.4L4.4 4.4M4.4 -4.4L-4.4 4.4' })) : at(-width / 2 + 14, 0, 0.66, actArt(aim.icon)),
      fit('label strong', 11, 4.9, LABEL, aim.words, width - 31, 'middle')));
    if (press) node.append(hit(aim.id, -width / 2, -finger / 2 / k, width, finger / k, aim.why ? `${aim.words}: ${aim.why}` : aim.words, aim.run));
    return node;
  }

  // ── Счётная дорожка ──

  function pawns(g: Game, l: Layout): SVGGElement[] {
    const { point, middle } = track(l), size = l.wide ? 1.35 : 1;
    const cells = new Map<number, number[]>();
    for (let seat = 0; seat < g.players; seat++) {
      const cell = Math.max(0, district(g, seat).points) % LAPS;
      cells.set(cell, [...(cells.get(cell) ?? []), seat]);
    }
    const old = runners;
    runners = [];
    const nodes = [...cells].flatMap(([cell, seats]) => seats.map((seat, i) => {
      const points = Math.max(0, district(g, seat).points), lap = Math.floor(points / LAPS);
      const along = middle(cell) + (i - (seats.length - 1) / 2) * (cell ? 11.5 : 9.6) * size;
      const node = group('', ...(lap ? [svg('path', { class: 'lap', d: oval(0, 0, 9) })] : []), pawn(seat));
      node.append(svg('title', {}, `${chief(seat, g.players)}: ${count(district(g, seat).points)}`));
      const rim = 9.4 * size;                // за край не выглядывает
      const put = (s: number) => {
        const p = point(s);
        node.setAttribute('transform', `translate(${n(within(p.x, rim, l.width - rim))} ${n(within(p.y, rim, l.height - rim))}) scale(${size})`);
      };
      put(along);
      const total = lap * track(l).length + along;
      runners.push({ seat, points: district(g, seat).points, from: old.find((one) => one.seat === seat)?.total ?? total, total, put });
      return node;
    }));
    return nodes.reverse();                  // своя пешка — поверх чужих
  }

  // Размер поменяли — та же партия на новой карте.
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      if (!state || !node.clientWidth) return;
      draw(state.g, state.chosen, state.aims);
      does.laid();
    }).observe(node);
  }

  return {
    node, draw,
    busy: () => motion !== null,
    finish: () => motion?.finish(),
    play(steps, was, done) {
      const l = plan!, points = new Map(state!.g.districts.map((d, seat) => [seat, d.points - was.districts[seat]!.points]));
      if (calm() || !steps.length && ![...points.values()].some(Boolean)) return done(false);
      motion = play({
        fx, live, steps, points, marks, before, pieces, stood, pawns: runners, wide: l.wide, players: state!.g.players,
        yards: land!.yards, road: (a, b) => land!.lanes.get(roadKey(a, b)) ?? null, rails: land!.rails,
        gate: { x: l.margin, y: l.height * 0.45 },
      }, () => { motion = null; done(true); });
    },
  };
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

const pillWidth = (words: string): number => 33 + words.length * 7.9;
const within = (v: number, from: number, to: number): number => Math.min(to, Math.max(from, v));

// Что сделает касание — и для читалки.
const told = (aim: Aim | null): string => (aim ? `. ${aim.why ? `${aim.words}: ${aim.why}` : `Коснитесь — ${aim.words}`}` : '');

const moreTag = (x: number, y: number, more: number): SVGGElement => at(x, y, 1, ...strokes([['manila', 'M-14 12V-9H-5L-3 -12H14V12Z']]), text('label strong', 0, 6, 16, `+${more}`, 'middle'));

function planCard(habit: Habit, done: number, all: number): SVGGElement {
  const node = group('plan-card', ...strokes([['q shade', box(2, 2, 35, 50)], ['paper', 'M0 0H35L36.4 48H1Z']]),
    text('label soft', 18, 13, LABEL, 'план', 'middle'), at(18, 25, 0.82, habitArt(habit)),
    ...Array.from({ length: all }, (_, i) => svg('path', { class: i < done ? 'red' : 'slot', d: oval(12.6 + i * 11, 41, 3.6) })),
    ...strokes([['red', oval(18, -0.6, 2.6)]]));
  node.id = 'plan';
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

// Точка дорожки на расстоянии s от левого нижнего угла, по часовой стрелке; клетка нуля —
// длинная: на ней в начале года стоят все.
function track(l: Layout): { length: number; point(s: number): { x: number; y: number; side: number }; edge(cell: number): number; middle(cell: number): number } {
  const half = l.margin / 2, w = l.width - l.margin, h = l.height - l.margin, length = 2 * (w + h);
  const start = l.wide ? 104 : 74, step = (length - half - start) / (LAPS - 1);
  const edge = (cell: number): number => (cell ? start + (cell - 1) * step : 0);
  return {
    length, edge,
    middle: (cell) => (cell ? edge(cell) + step / 2 : (half + start) / 2 + 2),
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
  const { width: w, height: h, margin: m } = l, { point, edge, middle } = track(l);
  const ticks: string[] = [], numbers: SVGTextElement[] = [], dark: string[] = [];
  for (let i = 1; i <= LAPS; i++) {
    const from = point(edge(i)), to = point(edge(i + 1));
    ticks.push(from.side % 2 ? `M${n(from.x)} ${n(from.y - m / 2)}v${m}` : `M${n(from.x - m / 2)} ${n(from.y)}h${m}`);
    if (i < LAPS && i % 2 && from.side === to.side) {
      dark.push(from.side % 2 ? box(Math.min(from.x, to.x), from.y - m / 2, Math.abs(to.x - from.x), m) : box(from.x - m / 2, Math.min(from.y, to.y), m, Math.abs(to.y - from.y)));
    }
    // Числа — через десять и бледно: это дорожка, а не счёт соседнего участка.
    if (i % 10 === 0 && i < LAPS) {
      const p = point(middle(i));
      numbers.push(fit('label track-number', p.x, p.y + (p.side === 1 ? 5.6 : 4.6), LABEL, String(i), m - 1, 'middle'));
    }
  }
  const start = edge(1);
  return group('frame',
    svg('path', { class: 'frame-fill', 'fill-rule': 'evenodd', d: `${box(0, 0, w, h)}${box(m, m, w - 2 * m, h - 2 * m)}` }),
    svg('path', { class: 'q frame-dark', d: dark.join('') }), svg('path', { class: 'frame-start', d: box(0, h - m / 2 - start, m, start + m / 2) }),
    svg('path', { class: 'l thin', d: ticks.join('') }),
    svg('path', { class: 'l', d: box(m, m, w - 2 * m, h - 2 * m) }),
    fit('label strong', m / 2, h - 2.6, LABEL, '0', m, 'middle'), text('label track-number', m + 5, h - 2.6, LABEL, 'баллы'), ...numbers);
}

// Сгибы бумажной карты.
function creases({ width: w, height: h, wide }: Layout): SVGGElement {
  const folds = wide ? [0.25, 0.5, 0.75] : [0.5];
  return group('creases', ...folds.map((k) => svg('path', { d: `M${n(w * k)} 0V${n(h)}` })), svg('path', { d: `M0 ${n(h * 0.5)}H${n(w)}` }));
}
