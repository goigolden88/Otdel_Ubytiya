// Карта квартала — поле партии. Земля рисуется раз на размер экрана (terrain.ts), места и
// фишки — от состояния после каждого хода, движение между двумя состояниями — motion.ts.
// Чужой сейф — только через safeView, чужая рука — через handView. Карта сама ничего не решает: сообщает, на что нажали,
// а что светится, приносит поле (aims.ts).

import type { Habit } from '../../data/habits.ts';
import { HABITS } from '../../data/habits.ts';
import { TABLES } from '../../data/tables.ts';
import { GUESTS, ME } from '../../party.ts';
import { caseValue, district, jubileeValue, neighbours } from '../../rules/state.ts';
import type { Case, Game } from '../../rules/types.ts';
import { handView, safeView } from '../../rules/view.ts';
import { STATION, type Aim, type Aims, type Chosen } from '../aims.ts';
import { debtors } from '../debt.ts';
import { calm } from '../die.ts';
import { el, fill } from '../dom.ts';
import { LAPS, tipKey } from '../map-words.ts';
import { quarterCard } from '../quarter.ts';
import { beastOf, twins } from '../beasts.ts';
import { handWords } from '../order-words.ts';
import { byGender, caseText, chief, count, faceOf, isAutomat, place, shortName, signsWords } from '../words.ts';
import { fromSeat, layout, mapScale, mapSize, OWN, RIVAL, ZONE, type Layout, type Spot } from './layout.ts';
import { arrange, around, type Block, type Rect, type Want } from './pills.ts';
import { play, type Marks, type Motion, type Pawn, type Piece } from './motion.ts';
import {
  actArt, banSign, brandStamp, die, emblem, eventArt, handMark, hut, LABEL, lapTag, line, moreTag, office, pawn, pen, pile, planCard, round, safe, seatClass, slip, stamp, token, tokenHeight, tray, vetoStamp, zoneArt, TOKEN_WIDTH, type EventArt,
} from './pictures.ts';
import type { PlaceId, Step } from './story.ts';
import { at, box, group, n, oval, strokes, svg, text, type Point } from './svg.ts';
import { roadKey, terrain, type Terrain } from './terrain.ts';

export const samePlace = (a: PlaceId | null, b: PlaceId | null): boolean => JSON.stringify(a) === JSON.stringify(b);

export const casesAt = (g: Game, at: PlaceId): Case[] => ('seat' in at ? district(g, at.seat).open : g.zones[at.zone]!);
export const placeName = (g: Game, at: PlaceId): string =>
  ('seat' in at ? place(at.seat, g).slice(1, -1) : TABLES[g.players].zones[at.zone]!);

export interface BoardDoes {
  pick(place: PlaceId | null, caseId: number | null): void;
  open(place: PlaceId): void;               // только открыть место: ход — жетоном
  press(aim: Aim): void;                    // коснулись жетона хода
  card(): void;                             // перечитать карту квартала
  top(): number | null;                     // где листаемая карта стояла, когда с поля уходили
  laid(): void;                             // размер сменился — карта нарисована заново
}

export interface Board {
  node: HTMLElement;
  draw(g: Game, chosen: Chosen, aims: Aims): void;
  advise(id: string | null): void;          // чего коснуться, по совету: стрелка у цели
  // Показать, что случилось: turn — кто сходил (null — начался квартал), done — всё доехало.
  // Движения нет — сразу done.
  play(steps: readonly Step[], was: Game, turn: (actor: number | null) => void, done: (moved: boolean) => void, haste?: number): void;
  busy(): boolean;
  finish(): void;                           // доиграть сразу
}

const FIRST = 103;                            // где на своём участке стоит первое дело: левее — дом
const LONG_WORD = 9;                         // букв: длиннее — рядом с обычным рисунком карты слово не встаёт
const AWAY = { lost: 'нет связи', bot: 'ходит бот' } as const;
const ARROW = 30;                          // рост стрелки советчика, точек экрана

export function board(does: BoardDoes): Board {
  const node = el('div', 'map-box');
  let state: { g: Game; chosen: Chosen; aims: Aims } | null = null;
  let size = '', plan: Layout | null = null, land: Terrain | null = null;
  let live = group('live'), lit = group('aims'), fx = group('fx'), arrow = group('arrows');
  // Где что стоит сейчас и стояло кадром раньше: между ними и движение.
  let marks: Marks = new Map(), before: Marks = new Map();
  let pieces = new Map<number, Piece>(), stood = new Map<number, Piece>();
  let runners: Pawn[] = [];
  let motion: Motion | null = null;
  let titles: SVGGElement[] = [], edge: SVGPathElement | null = null, card: SVGGElement | null = null;
  let finger = 50, tight = 50;              // место для пальца в единицах карты: просторно и ровно 44 точки

  // Земля меняется только с размером окна и тем, кто за столом.
  function lay(g: Game): void {
    const space = Math.round(node.clientWidth) || 360, room = Math.round(node.clientHeight) || 480;
    const { width, height } = mapSize(space, room, g.players), key = `${space}×${width}×${height}×${g.players}×${g.faces ?? ''}×${ME}`;
    if (key === size) return;
    size = key;
    const { scale, wide } = mapScale(width, height);
    finger = Math.max(50, 44.8 / scale);
    tight = 44.8 / scale;
    plan = fromSeat(layout(width / scale, height / scale, wide, g.districts.length - 1, g.zones.length), ME);
    land = terrain(plan, g);
    live = group('live');
    lit = group('aims');
    fx = group('fx');
    arrow = group('arrows');
    const scene = svg('svg', { class: wide ? 'map wide' : 'map', viewBox: `0 0 ${n(plan.width)} ${n(plan.height)}`, role: 'group', 'aria-label': 'Карта квартала' },
      land.node, creases(plan), frame(plan), svg('clipPath', { id: 'inside' }, svg('path', { d: box(plan.margin, plan.margin, plan.width - 2 * plan.margin, plan.height - 2 * plan.margin) })), live, lit, fx, arrow);
    land.node.addEventListener('click', () => does.pick(null, null));
    if (height > room) scene.style.height = `${height}px`;
    if (width < space) scene.style.width = `${width}px`;
    fill(node, scene);
    if (height > room) node.scrollTop = does.top() ?? height; // свой участок — внизу, с него и начинают
  }

  function draw(g: Game, chosen: Chosen, aims: Aims): void {
    motion?.finish();
    state = { g, chosen, aims };
    lay(g);
    fill(arrow);
    [before, stood, marks, pieces] = [marks, pieces, new Map(), new Map()];
    titles = [];
    const l = plan!, beast = chosen.case === null || aims.target ? null : findBeast(g, chosen.case);
    card = l.event ? eventCard(g, l.event) : null;
    edge = svg('path', { class: 'l moving-place' });
    if (l.decks) mark('deck', l.decks, 0, 0);
    if (l.event) mark('event', l.event, 0, 0);
    fill(land!.glow, ...welcome(aims));
    fill(live, ...borders(g, l, chosen, aims),
      ...(l.decks ? [at(l.decks.x, l.decks.y, l.decks.scale, decks(g))] : []),
      ...(card ? [card] : []),
      ...l.zones.map((spot, z) => zoneNode(g, z, spot, chosen, aims)),
      ...l.districts.map((spot, seat) => (seat === ME ? ownNode(g, spot, chosen, beast, aims) : rivalNode(g, seat, spot, chosen, beast, aims))),
      // Отчёт прибавит ещё: пока его не сдали, лидер дорожки — ещё не победитель (У-31).
      fit('label track-number', l.margin + 5, l.height - 3.2, LABEL, g.result ? 'баллы, отчёт сдан' : 'баллы · отчёт ещё впереди', l.width * 0.6),
      ...pawns(g, l));
    fill(lit, ...pills(chosen, aims));
    turnOf(g.turn?.seat ?? null);
    tighten(node);
  }

  // Чей ход: граница участка и табличка в цвет. Пока едет чужой ход — того, кто ходит.
  function turnOf(seat: number | null): void {
    edge?.setAttribute('d', seat === null ? '' : land!.yards[seat]!);
    titles.forEach((title, i) => title.setAttribute('class', i === seat ? 'title moving' : 'title'));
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
    // Длинное слово («Показательный») делит карту с рисунком: рисунок мельче, слово — справа от него.
    const long = (card?.title ?? '').split(' ').some((word) => word.length > LONG_WORD), [art, middle, size, room] = long ? [[-38, 0.56], 11, 10.4, 69] as const : [[-30, 0.86], 14, 12.4, 66] as const;
    const node = at(spot.x, spot.y, spot.scale, ...strokes([['q shade', box(-49, -33, 104, 74)], ['card-back', 'M-53 -35L49 -39L53 31L-49 35Z'], ['paper', box(-52, -36, 104, 70)], ['l gold', box(-48.6, -32.6, 97.2, 63.2)]]),
      text('label soft', 12, -20, 9.4, `Квартал ${g.quarter} из ${g.rules.quarters}`, 'middle'),
      at(art[0], 6, art[1], eventArt(artOf(g))),
      ...wrap(card?.title ?? '', 9).map((words, i, all) => fit('label strong', middle, 10 + (i - (all.length - 1) / 2) * 13.4, size, words, room, 'middle')),
      ...strokes([['l clip', 'M-30 -30V-42Q-30 -46 -26.4 -46Q-22.8 -46 -22.8 -42V-27Q-22.8 -24.4 -25.2 -24.4Q-27.4 -24.4 -27.4 -27V-39']]));
    node.append(hit('event', -52, -44, 104, 80, `Карта квартала: ${card?.title ?? ''}. Перечитать`, does.card));
    node.classList.add('event-card');
    return tip(node, 'card');
  }

  // ── Места ──

  // Чей ход, что выбрано и куда можно — светится граница места.
  function borders(g: Game, l: Layout, chosen: Chosen, { seats, station }: Aims): SVGElement[] {
    const { place: at } = chosen, d = at && borderOf(at);
    // Тесную зону касание только открывает: выехать — жетоном, а место не светится.
    const depart = station && !station.why && !cells(g, STATION, l.zones[STATION]!, chosen).cramped;
    const open: PlaceId[] = [...[...seats].filter(([, aim]) => !aim.why).map(([seat]) => ({ seat })), ...(depart ? [{ zone: STATION }] : [])];
    return [svg('g', { 'clip-path': 'url(#inside)' }, ...open.map(litPlace),
      edge!,
      ...(d ? [svg('path', { class: 'l chosen-under', d }), svg('path', { class: 'l chosen-place', d })] : []))];
  }
  const borderOf = (at: PlaceId): string => ('seat' in at ? land!.yards[at.seat]! : land!.glades[at.zone]!);
  const litPlace = (at: PlaceId): SVGPathElement => svg('path', { class: 'lit-place', d: borderOf(at) });

  // Кто что нажимает в зоне: один зверь — половина зверя, половина места; двое — под ними
  // табличка места. Не хватает росту на два ряда — первое касание открывает зону, второе берёт
  // зверя: открытая зона вся отдана им.
  function cells(g: Game, z: number, spot: Spot, chosen: Chosen) {
    const open = samePlace(chosen.place, { zone: z }), k = Math.max(1, 1 / spot.scale);
    const low = 85, cell = freeAbove(z) / spot.scale, thumb = tight / spot.scale, half = Math.max(ZONE.width / 2, thumb);
    const full = g.zones[z]!.length > 1, feet = Math.min(65, 81 - 16 * k), rows = full && !open && cell >= 2 * thumb - 0.5, tall = Math.max(thumb, Math.min(cell, 88));
    // Табличка заходит на зверей — касание только открывает зону, кто бы ни был выбран: иначе
    // вместо зверя вышел бы чужой выезд.
    const cramped = full && !open && (!rows || low - thumb < feet - 14);
    return { low, thumb, half, feet, rows, tall, cramped, beasts: !full || rows || open,
      bottom: rows ? low - thumb : low, upper: rows ? Math.max(thumb, Math.min(cell - thumb, 62)) : tall };
  }

  function zoneNode(g: Game, z: number, spot: Spot, chosen: Chosen, aims: Aims): SVGGElement {
    const id: PlaceId = { zone: z }, name = TABLES[g.players].zones[z]!, cases = g.zones[z]!, open = samePlace(chosen.place, id);
    const size = LABEL * Math.max(1, 1 / spot.scale), k = size / LABEL, width = (name.length * 7.3 + 14) * k;
    const aim = z === STATION ? aims.station : null, alike = twins(g, cases);
    const { low, thumb, half, feet, rows, tall, bottom, upper, beasts, cramped } = cells(g, z, spot, chosen);
    const place = tip(hit(`place-z${z}`, 50 - half, low - (rows ? thumb : tall), 2 * half, rows ? thumb : tall,
      `${name}: нейтральная зона, дел — ${cases.length}${cramped ? '' : told(aim)}`, () => (cramped ? does.open(id) : does.pick(id, null)), open && chosen.case === null), 'zone', z);
    mark(`zone-${z}`, spot, 50, 58, ZONE);
    const node = at(spot.x - (ZONE.width * spot.scale) / 2, spot.y - (ZONE.height * spot.scale) / 2, spot.scale,
      tip(at(50, 58, 0.98, zoneArt(name)), 'zone', z), ...(rows ? [] : [place]),
      ...cases.map((c, i) => piece(g, c, i ? 81 : 19, feet, 0.84, id, chosen, aims, spot, ZONE, alike[i]!,
        beasts ? { x: i ? 50 : 50 - half, y: bottom - upper, w: half, h: upper } : null)),
      // Имя — поверх папок: по нему зону узнают и нажимают.
      svg('path', { class: 'plate', d: `M${n(50 - width / 2)} ${n(80 - 16 * k)}h${n(width)}l-3.4 ${n(8 * k)}l3.4 ${n(8 * k)}h${n(-width)}l3.4 ${n(-8 * k)}Z` }),
      fit('label', 50, 80 - 3.6 * k, size, name, width - 8, 'middle'), ...(rows ? [place] : []));
    node.id = `zone-${z}`;
    return node;
  }

  // Сколько места над низом зоны до соседа сверху — другой зоны или участка.
  function freeAbove(z: number): number {
    const l = plan!, me = l.zones[z]!, low = me.y + 46 * me.scale;
    const above = [...l.zones.filter((one, i) => i !== z && Math.abs(one.x - me.x) < 60).map((one) => one.y + 46 * one.scale),
      ...l.districts.filter((one) => Math.abs(one.x - me.x) < 60).map((one) => one.y + (RIVAL.height / 2) * one.scale)].filter((y) => y < low - 1);
    return low - Math.max(0, ...above);
  }

  // area — где зверя нажимают, в единицах места; нет — его пока не взять.
  function piece(g: Game, c: Case, x: number, y: number, scale: number, id: PlaceId, chosen: Chosen, aims: Aims, spot: Spot, frame: { width: number; height: number }, twin: number,
    area: Rect | null = null): SVGGElement {
    const mine = 'zone' in id || id.seat === ME, on = chosen.case === c.id, { gather, target } = aims, base = y - (on ? 3 : 0);
    // Дело кредитора берут, как своё: по расписке его подписывают касанием. Дело соперника — и для
    // «Справки»; занятое не светится, а касание говорит почему.
    const owed = !mine && (aims.owes === id.seat || target?.rivals === true), takes = mine || owed;
    const { plan: habit } = district(g, ME), { bans } = district(g, owed ? id.seat : ME), planned = mine && habit !== null && c.habits.includes(habit);
    const node = at(x, base, scale, token(beastOf(g, c), c, planned, twin));
    const fits = gather && samePlace(id, chosen.place) && gather.fit.includes(c.id), picked = gather?.picked.includes(c.id) ?? false;
    node.setAttribute('class', ['token', mine && aims.ready ? 'can' : '', on || picked ? 'chosen-token' : fits ? 'fit-token' : (target ? target.ids.includes(c.id) : owed) ? 'owed-token' : ''].filter(Boolean).join(' '));
    node.dataset.case = String(c.id);
    tip(node, 'case', c.id);
    const extra = c.extra ? node.querySelector<SVGGElement>('.extra-folder') : null;
    if (extra) tip(extra, 'extra', c.id);
    if (picked) node.append(at(15, -tokenHeight(c) + 6, 1.1, ...strokes([['gold', oval(0, 0, 8)], ['l bold', 'M-3.6 .2L-1 3L4 -3']])));
    const put = { x: spot.x + (x - frame.width / 2) * spot.scale, y: spot.y + (y - frame.height / 2) * spot.scale };
    pieces.set(c.id, { ...put, scale: scale * spot.scale, unit: spot.scale, case: c, node, base: [x, base, scale], area: takes && area ? {
      x: spot.x + (area.x - frame.width / 2) * spot.scale, y: spot.y + (area.y - frame.height / 2) * spot.scale, w: area.w * spot.scale, h: area.h * spot.scale,
    } : null, mine: mine || owed && area !== null });
    if (takes && area) {
      const habits = c.habits.map((h) => `${HABITS[h].short}${'seat' in id && bans.includes(h) ? ' — запрет' : ''}`).join(', ');
      const name = `${caseText(g, c).name}: ${habits}. Подписей ${signsWords(c)}${c.extra ? ' — одна лишняя, от «Справки»' : ''}, баллов ${count(caseValue(g, c) + jubileeValue(g, c))}${planned ? ', в личный план' : ''}`;
      node.append(hit(`piece-${c.id}`, (area.x - x) / scale, (area.y - base) / scale, area.w / scale, area.h / scale, `${name}${on ? told(aims.sign) : ''}`, () => does.pick(id, c.id), on || picked));
    }
    return node;
  }

  // Имя участка: знак и цвет хозяина, счёт; чей ход — табличка в цвет.
  function plate(g: Game, seat: number, width: number, points: boolean, scale: number): SVGGElement {
    const automat = isAutomat(seat, g.players), k = Math.max(1, 1 / scale), room = 24 * Math.min(k, 1.3);
    const score = text('label strong', width - room / 2, 14.2, 14.2 * k, count(district(g, seat).points), 'middle');
    score.id = `score-${seat}`;
    const node = group('title',
      svg('path', { class: 'q shade', d: `M3 3H${width + 2}V20H3Z` }),
      svg('path', { class: 'plate', d: `M8 0H${width}V18H8Z` }),
      svg('path', { class: 'own-fill', d: oval(9, 9, 9.6) }), at(9, 9, 1.3, emblem(faceOf(g, seat), automat)),
      fit('label', 21.6, 13.8, LABEL * k, seat !== ME && GUESTS[seat]?.name ? shortName(GUESTS[seat]!.name) : placeName(g, { seat }), width - 24 - (points ? room : 0)),
      ...(points ? [svg('path', { class: 'score', d: `M${n(width - room)} 0H${width}V18H${n(width - room)}Z` }), score] : []));
    titles[seat] = node;
    return tip(node, 'yard', seat);
  }

  // Хозяин участка отошёл: видно у его таблички, пока он не вернётся.
  function awayTag(seat: number, k: number): SVGGElement[] {
    const away = GUESTS[seat]?.away;
    if (!away) return [];
    const words = AWAY[away], width = words.length * 7.5 + 10, node = at(105 - (width * k) / 2, 20 + 8 * k, k, group('away',
      svg('path', { class: 'pill-fill', d: box(-width / 2, -8.5, width, 17) }), text('label strong', 0, 4.8, 13.8, words, 'middle')));
    return [node];
  }

  function vetoed(g: Game, seat: number): boolean {
    return Object.values(district(g, seat).veto).some((until) => (until ?? 0) >= g.quarter);
  }
  // Дорожные знаки запретов; у выбранного зверя запрещённая привычка — знак крупнее.
  function signs(g: Game, seat: number, c: Case | null, spots: readonly [number, number][], scale: number): SVGGElement[] {
    const { bans } = district(g, seat);
    return bans.map((habit: Habit, i) => {
      const [x, y] = spots[i]!;
      return tip(at(x, y, scale, banSign(habit, c?.habits.includes(habit))), 'ban', seat, habit);
    });
  }

  // Дела кредитора — под палец. Одно-два берут сразу; больше — когда участок открыт: тогда он весь
  // отдан им, по двое в ряд, а дом и бумаги — на листе. Тесно — место растёт к середине карты и
  // вниз. areas пуст — касание пока только открывает участок.
  function stalls(spot: Spot, all: number, open: boolean): { full: boolean; feet: readonly Point[]; areas: readonly Rect[] } {
    const { width, height } = RIVAL, thumb = tight / spot.scale, few = all <= 2, columns = few ? Math.max(1, all) : 2;
    const w = Math.max(width / columns, thumb), h = few ? Math.max(thumb, height / 2) : Math.max(height / 2, thumb);
    const x = spot.x < plan!.width / 2 ? 0 : width - w * columns, y = few ? height - h : 0;
    const areas = Array.from({ length: Math.min(all, 4) }, (_, i): Rect => ({ x: x + (i % columns) * w, y: y + Math.floor(i / 2) * h, w, h }));
    const direct = few && width / columns >= thumb && height >= h + thumb;
    return { full: !few && open, feet: areas.map((one, i) => ({ x: one.x + w / 2, y: few ? 103 : i < 2 ? h + 4 : 2 * h - 1 })), areas: direct || open ? areas : [] };
  }

  // «Цапля: должна вам подпись» — в подписи участка.
  const owing = (g: Game, who: number): string => `${chief(who, g)}: ${byGender(who, g, 'должен', 'должна')} вам подпись`;

  // Листки расписок: на своём участке — должников, на чужом — мой, если должен я.
  function slips(g: Game, seat: number, spot: Spot, frame: { width: number; height: number }, x: number, y: number, scale: number): SVGGElement[] {
    return debtors(g, seat).map((who, i) => {
      const left = x + i * 24;
      marks.set(`slip-${seat}-${who}`, { x: spot.x + (left - frame.width / 2) * spot.scale, y: spot.y + (y - frame.height / 2) * spot.scale, scale: scale * spot.scale });
      const node = at(left, y, scale, slip(faceOf(g, who)));
      node.id = `slip-${seat}-${who}`;
      return tip(node, 'slip', seat, who);
    });
  }
  const noted = (g: Game, seat: number): string => debtors(g, seat).map((who) => (who === ME ? '. Вы должны подпись' : `. ${owing(g, who)}`)).join('') + (district(g, seat).branded ? '. Клеймо' : '')
    + (handOf(g, seat).length ? `. ${handWords(g, seat).slice(0, -1)}` : '');

  // Метка у участка с приказами: сколько их и есть ли закрытый. Какие — на листе, чужие — по handView.
  function handOf(g: Game, seat: number, x = 0, y = 0, scale = 1): SVGGElement[] {
    const { open, closed } = handView(g, ME, seat);
    return open.length + closed ? [tip(at(x, y, scale, handMark(open.length, closed)), 'hand', seat)] : [];
  }

  function rivalNode(g: Game, seat: number, spot: Spot, chosen: Chosen, c: Case | null, aims: Aims): SVGGElement {
    const id: PlaceId = { seat }, d = district(g, seat), automat = isAutomat(seat, g.players), { doors } = safeView(g, ME, seat);
    const shown = d.open.slice(0, d.open.length > 4 ? 3 : 4), more = d.open.length - shown.length, owed = aims.owes === seat || aims.target?.rivals === true && d.open.length > 0;
    // Спрятанного за «ещё» выбрали на вкладке — он занимает место последнего.
    const hidden = owed ? d.open.find((one, i) => i >= shown.length && one.id === chosen.case) : undefined;
    if (hidden) shown[shown.length - 1] = hidden;
    // Выбран зверь, которого здесь могут принять, — участок отвечает о нём, а не о своих делах.
    const stall = owed ? stalls(spot, shown.length + (more ? 1 : 0), samePlace(chosen.place, id)) : null, taken = aims.seats.has(seat), full = stall?.full ?? false;
    const step = Math.min(29, 100 / Math.max(1, shown.length + (more ? 1 : 0))), alike = twins(g, d.open), near = neighbours(g, ME).includes(seat);
    const veto = vetoed(g, seat), grown = Math.max(1, 1 / spot.scale), row = !stall || stall.feet.length > 2 && !full;
    const feet = (i: number): Point => (row ? { x: 15 + i * step, y: 103 } : stall!.feet[i]!), last = feet(shown.length - 1 + (more ? 1 : 0));
    for (const [key, x, y] of [['seat', 22, 62], ['plate', 54, 9], ['tray', 73, 62], ['safe', 54, 62], ['ban', 76, 35], ['flag', 60, 21], ['feet', 54, 90]] as const) mark(`${key}-${seat}`, spot, x, y, RIVAL);
    const node = at(spot.x - (RIVAL.width * spot.scale) / 2, spot.y - (RIVAL.height * spot.scale) / 2, spot.scale,
      tip(huts(d.residents.length, spot.x < plan!.width / 2 ? [[112, 96], [115, 34], [113, 62]] : [[-4, 96], [-7, 34], [-5, 62]], spot.scale), 'huts', seat),
      ...(full ? [] : [tip(at(22, 63, automat ? 0.94 : 0.78, office(faceOf(g, seat), automat)), 'yard', seat),
        ...signs(g, seat, near ? c : null, [[62, 39], [90, 39]], 0.92)]),
      ...(automat || full ? [] : [
        tip(at(53, 63, 0.7, safe(doors)), 'safe', seat), tip(at(74, 63, 0.7, tray(d.folders)), 'tray', seat),
        tip(group('', ...Array.from({ length: d.seals }, (_, i) => at(87.5 + i * 5.6, 63 - (i % 2) * 2.4, 0.82, stamp()))), 'seals', seat),
        tip(at(46, 18.6, 1, line(56, d.streak, d.contracts)), 'line', seat)]),
      ...(veto && !full ? [tip(vetoStamp(24, d.branded ? 48 : 45, 0.98 * grown), 'veto', seat)] : []),
      ...(d.branded ? [tip(full ? brandStamp(54, 60, 0.98 * grown) : brandStamp(23, veto ? 28 : 45, 0.98 * grown), 'brand', seat)] : []),
      ...(full ? [] : handOf(g, seat, 2, 66, 0.95 * Math.min(grown, 1.2))),
      ...slips(g, seat, spot, RIVAL, full ? 54 : 41.5, full ? 36 : d.branded ? 51 : 37, 1.05),
      plate(g, seat, 105, !automat, spot.scale), ...awayTag(seat, grown),
      tip(hit(`place-d${seat}`, 0, 0, RIVAL.width, Math.max(RIVAL.height, finger / spot.scale), `Участок ${place(seat, g)}, ${chief(seat, g)}: баллы ${count(d.points)}, открытых дел ${d.open.length}${noted(g, seat)}${GUESTS[seat]?.away ? `. ${AWAY[GUESTS[seat]!.away!]}` : ''}${offered(aims.seats.get(seat))}`, () => does.pick(id, null), samePlace(chosen.place, id) && chosen.case === null), 'yard', seat),
      ...shown.map((one, i) => piece(g, one, feet(i).x, feet(i).y, 0.66, id, owed ? chosen : { place: null, case: null }, aims, spot, RIVAL, alike[d.open.indexOf(one)]!, taken ? null : stall?.areas[i] ?? null)),
      ...(more ? [tip(moreTag(row ? 17 + shown.length * step : last.x, last.y - 17, more, grown), 'more', seat)] : []));
    node.setAttribute('class', seatClass(faceOf(g, seat), automat));
    node.id = `yard-${seat}`;
    return node;
  }

  function myPlan(habit: Habit, done: number, all: number): SVGGElement {
    const node = at(137, 12, 1, planCard(habit, done, all));
    node.id = 'plan';
    return tip(node, 'plan');
  }

  function ownNode(g: Game, spot: Spot, chosen: Chosen, c: Case | null, aims: Aims): SVGGElement {
    const id: PlaceId = { seat: ME }, d = district(g, ME), { doors } = safeView(g, ME, ME);
    // Все не встают — последние ждут за папкой «ещё 3», а выбранный виден всегда.
    const most = spot.scale > 1.4 ? 6 : 5, first = d.open.slice(0, d.open.length > most ? most - 1 : most), more = d.open.length - first.length;
    const on = (one: Case) => one.id === chosen.case || aims.gather?.picked.includes(one.id);
    const hidden = d.open.filter((one, i) => i >= first.length && on(one)), stay = first.slice();
    // Спрятанный выбран — уступает место последний из невыбранных.
    for (let i = stay.length - 1, left = hidden.length; left && i >= 0; i--) if (!on(stay[i]!)) { stay.splice(i, 1); left--; }
    const shown = [...stay, ...hidden], alike = twins(g, d.open);
    const step = Math.min(52, 260 / Math.max(1, shown.length + (more ? 0.8 : 0))), { planCases } = g.rules.numbers;
    const actions = g.turn?.seat === ME ? g.turn.actions : 0;
    for (const [key, x, y] of [['seat', 33, 112], ['plate', 62, 9], ['tray', 190, 60], ['safe', 219, 60], ['ban', 100, 36], ['flag', 180, 6], ['feet', 168, 118], ['own', 260, 0]] as const) mark(`${key}-${ME}`, spot, x, y, OWN);
    const node = at(spot.x - (OWN.width * spot.scale) / 2, spot.y - (OWN.height * spot.scale) / 2, spot.scale,
      tip(huts(d.residents.length, [[303, 62], [321, 58], [331, 72], [289, 58]], 2), 'huts', ME),
      tip(at(33, 119, 1.22, office(faceOf(g, ME), false)), 'yard', ME),
      ...(vetoed(g, ME) ? [tip(vetoStamp(36, 84, 1.25), 'veto', ME)] : []), ...(d.branded ? [tip(brandStamp(36, vetoed(g, ME) ? 108 : 84, 1.25), 'brand', ME)] : []),
      ...slips(g, ME, spot, OWN, 16, 37, 1.3),
      ...signs(g, ME, c, [[84, 36], [115, 36]], 1.22),
      ...(d.plan ? [myPlan(d.plan, d.planDone, planCases)] : []),
      tip(at(190, 61, 1.05, tray(d.folders)), 'tray', ME), tip(at(219, 61, 1.05, safe(doors)), 'safe', ME),
      tip(group('', ...Array.from({ length: d.seals }, (_, i) => at(243 + i * 10.6, 61, 1.12, stamp()))), 'seals', ME),
      tip(at(176, 3, 1, line(100, d.streak, d.contracts)), 'line', ME),
      ...handOf(g, ME, 203, 37, 1.35),
      plate(g, ME, 124, true, spot.scale),
      tip(group('pens', ...Array.from({ length: actions }, (_, i) => at(294 + i * 15, 24, 1, pen()))), 'pens'),
      tip(hit(`place-d${ME}`, 0, 0, OWN.width, OWN.height, `Ваш участок ${place(ME, g)}: баллы ${count(d.points)}, печатей ${d.seals}, действий ${actions}, открытых дел ${d.open.length}${noted(g, ME)}`, () => does.pick(id, null), samePlace(chosen.place, id) && chosen.case === null), 'yard', ME),
      ...shown.map((one, i) => {
        const height = Math.max(tokenHeight(one) + 4, finger / spot.scale);
        return piece(g, one, FIRST + i * step, 122, 1, id, chosen, aims, spot, OWN, alike[d.open.indexOf(one)]!, { x: FIRST + (i - 0.5) * step, y: 127 - height, w: step, h: height });
      }),
      ...(more ? [tip(moreTag(FIRST + shown.length * step, 104, more), 'more', ME)] : []));
    node.setAttribute('class', seatClass(faceOf(g, ME), false));
    node.id = `yard-${ME}`;
    return node;
  }

  // ── Что можно: подсвеченные места и жетоны ходов ──

  function pills(chosen: Chosen, { sign, seats, pointed, station, chips }: Aims): SVGElement[] {
    const l = plan!, k = l.wide ? 1.4 : 1, wants: Want[] = [], all: Aim[] = [], spot = chosen.case === null ? undefined : pieces.get(chosen.case);
    const add = (aim: Aim, anchor: Point, home = homeOf(aim.at), more: Partial<Want> = {}): void => {
      const grown = k * growth(aim, pointed);
      all.push(aim);
      wants.push({ width: pillWidth(aim.words) * grown, height: 25 * grown, anchor, home, of: JSON.stringify(aim.at), ...more });
    };
    for (const [seat, aim] of seats) add(aim, marks.get(`feet-${seat}`)!, homeOf(aim.at), { must: true });
    if (station) {
      const zone = l.zones[STATION]!;
      add(station, { x: zone.x, y: zone.y - (ZONE.height * zone.scale) / 2 - 2 * k }, beside(homeOf(station.at), station.words, k));
    }
    // Подпись — у ног зверя, но не на нём самом; касание по нему — тоже подпись.
    if (spot && sign && !sign.why) {
      const beast = pieceRect(spot), side = (pillWidth(sign.words) * k) / 2 - 20 * k, there = 'seat' in sign.at && sign.at.seat !== ME;
      // По расписке — на чужом участке: жетон обязателен, а звери рядом заняли его целиком.
      if (there) add(sign, { x: spot.x, y: spot.y + 14 * k }, beside(homeOf(sign.at), sign.words, k), { sign: true, must: true, reach: 46 });
      else add(sign, { x: spot.x, y: spot.y + 14 * k }, { x: beast.x - side, y: beast.y, w: beast.w + 2 * side, h: beast.h }, { sign: true });
    }
    if (chips.length && chosen.place) {
      const home = homeOf(chosen.place), y = 'zone' in chosen.place ? home.y - 2 * k : chosen.place.seat === ME ? home.y : home.y + home.h - 14 * k;
      const widths = chips.map((one) => pillWidth(one.words) * k + 5), sum = widths.reduce((total, w) => total + w, 0);
      let from = within('seat' in chosen.place && chosen.place.seat === ME ? home.x + home.w * 0.77 : home.x + home.w / 2, sum / 2 + 4, l.width - sum / 2 - 4) - sum / 2;
      chips.forEach((one, i) => {
        add(one, { x: from + widths[i]! / 2, y }, 'zone' in chosen.place! ? beside(home, one.words, k) : home);
        from += widths[i]!;
      });
    }
    if (!all.length) return [];
    const beasts = [...pieces.values()].filter((piece) => piece.mine && piece.case.id !== chosen.case).map(grip);
    const spots = arrange(wants, blocks(), spot ? lifted(spot) : null, beasts, l, finger, k);
    return all.flatMap((aim, i) => {
      const seat = spots[i];
      return seat ? [pill(seat, seat.touch, k * growth(aim, pointed), aim, samePlace(aim.at, pointed === null ? null : { seat: pointed }))] : [];
    });
  }

  // Навели на участок — его жетон крупнее.
  const growth = ({ at: place }: Aim, pointed: number | null): number => ('seat' in place && place.seat === pointed ? 1.1 : 1);

  // На зверях зоны жетону не место — тогда он встаёт сбоку от неё.
  function beside(home: Rect, words: string, k: number): Rect {
    const side = Math.max(0, (pillWidth(words) * k) / 2 - 20 * k);
    return { ...home, x: home.x - side, w: home.w + 2 * side };
  }

  function homeOf(id: PlaceId): Rect {
    const [spot, frame] = 'zone' in id ? [plan!.zones[id.zone]!, ZONE] : [plan!.districts[id.seat]!, id.seat === ME ? OWN : RIVAL];
    return around(spot, frame.width * spot.scale, frame.height * spot.scale);
  }
  const pieceRect = ({ x, y, scale, case: c }: Piece): Rect => {
    const height = tokenHeight(c) * scale, width = TOKEN_WIDTH * scale;
    return { x: x - width / 2, y: y - height, w: width, h: height + 2 };
  };

  // За что зверя берут: сам рисунок, а нажимается — то и место для пальца вокруг.
  function grip(piece: Piece): Rect {
    const rect = pieceRect(piece), { area } = piece;
    if (!area) return rect;
    const y = Math.min(rect.y, area.y + area.h - tight), x = Math.max(area.x, Math.min(rect.x, rect.x + (rect.w - tight) / 2));
    return { x, y, w: Math.min(area.x + area.w - x, Math.max(rect.w, tight)), h: Math.max(rect.y + rect.h, area.y + area.h) - y };
  }

  // Выбранный приподнят.
  function lifted(piece: Piece): Rect {
    const rect = pieceRect(piece), up = 5 * piece.unit;
    return { ...rect, y: rect.y - up, h: rect.h + up };
  }

  // Что жетонам жаль закрывать: чужой участок, зверей, имена и знаки.
  function blocks(): Block[] {
    const l = plan!, out: Block[] = [];
    const part = (spot: Spot, frame: { width: number; height: number }, x: number, y: number, w: number, h: number, cost: number) =>
      out.push({ rect: { x: spot.x + (x - frame.width / 2) * spot.scale, y: spot.y + (y - frame.height / 2) * spot.scale, w: w * spot.scale, h: h * spot.scale }, cost });
    l.districts.forEach((spot, seat) => {
      if (seat === ME) {
        part(spot, OWN, 0, -4, 126, 26, 2);
        part(spot, OWN, 66, 10, 66, 42, 1.4);
        part(spot, OWN, 134, 6, 42, 58, 1.4);
        part(spot, OWN, 176, 6, 160, 58, 0.25);
        part(spot, OWN, 0, 50, 70, 74, 0.45);
      } else {
        // С самого края участка жетон ещё можно стерпеть, глубже он читается как ход туда.
        const yard = homeOf({ seat }), of = JSON.stringify({ seat }), rim = 15 * spot.scale;
        out.push({ rect: yard, cost: 1, of, yard: true }, { rect: { x: yard.x + rim, y: yard.y, w: yard.w - 2 * rim, h: yard.h }, cost: 4, of });
        part(spot, RIVAL, 0, -2, 106, 24, 3);
        part(spot, RIVAL, 44, 22, 62, 32, 1.2);
      }
    });
    l.zones.forEach((spot, z) => {
      out.push({ rect: homeOf({ zone: z }), cost: 1.4, of: JSON.stringify({ zone: z }) });
      part(spot, ZONE, 4, 62, 92, 20, 2.5);
    });
    for (const piece of pieces.values()) if (!piece.mine) out.push({ rect: pieceRect(piece), cost: 1.4 });
    if (l.event) out.push({ rect: around(l.event, 104 * l.event.scale, 80 * l.event.scale), cost: 3 });
    const m = l.margin;
    for (const rect of [{ x: 0, y: 0, w: l.width, h: m }, { x: 0, y: l.height - m, w: l.width, h: m }, { x: 0, y: 0, w: m, h: l.height }, { x: l.width - m, y: 0, w: m, h: l.height }]) out.push({ rect, cost: 1.2 });
    return out;
  }

  // Жетон хода: значок и слово; нажимается весь и делает ровно то, что на нём написано.
  function pill({ x, y }: Point, touch: Rect, k: number, aim: Aim, pointed: boolean): SVGGElement {
    const width = pillWidth(aim.words);
    const node = at(x, y, k, svg('g', { class: ['pill', aim.why ? 'no' : '', pointed ? 'pointed' : ''].filter(Boolean).join(' ') },
      svg('path', { class: 'q shade', d: round(-width / 2 + 2, -10, width, 25, 12) }), svg('path', { class: 'pill-fill pill-outline', d: round(-width / 2, -12, width, 24, 12) }),
      aim.why ? at(-width / 2 + 13, 0, 1, svg('path', { class: 'l cross', d: 'M-4.4 -4.4L4.4 4.4M4.4 -4.4L-4.4 4.4' })) : at(-width / 2 + 14, 0, 0.66, actArt(aim.icon)),
      fit('label strong', 11, 4.9, LABEL, aim.words, width - 31, 'middle')),
    hit(aim.id, (touch.x - x) / k, (touch.y - y) / k, touch.w / k, touch.h / k, aim.why ? `${aim.words}: ${aim.why}` : aim.words, () => does.press(aim)));
    node.dataset.tip = aim.id;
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
    const tags: SVGGElement[] = [];
    const nodes = [...cells].flatMap(([cell, seats]) => seats.map((seat, i) => {
      const points = Math.max(0, district(g, seat).points), lap = Math.floor(points / LAPS);
      const along = middle(cell) + (i - (seats.length - 1) / 2) * (cell ? 11.5 : 9.6) * size;
      const node = group('', ...(lap ? [svg('path', { class: 'lap', d: oval(0, 0, 10) })] : []), pawn(faceOf(g, seat))), tag = lap ? lapTag(lap * LAPS) : null;
      if (tag) tags.push(tip(tag, 'lap', seat));
      tip(node, 'pawn', seat);
      const rim = 9.4 * size;                // за край не выглядывает
      const put = (s: number) => {
        const p = point(s);
        node.setAttribute('transform', `translate(${n(within(p.x, rim, l.width - rim))} ${n(within(p.y, rim, l.height - rim))}) scale(${size})`);
        if (!tag) return;
        // Второй круг — ярлык «50+» на самой дорожке, следом за пешкой; у угла — впереди неё.
        const back = point(s - 25 * size), q = back.side === p.side ? back : point(s + 25 * size);
        tag.setAttribute('transform', `translate(${n(within(q.x, rim, l.width - rim))} ${n(within(q.y, rim, l.height - rim))}) scale(${size})${q.side % 2 ? '' : ' rotate(-90)'}`);
      };
      put(along);
      const total = lap * track(l).length + along;
      runners.push({ seat, points: district(g, seat).points, from: old.find((one) => one.seat === seat)?.total ?? total, total, put });
      return node;
    }));
    return [...tags, ...nodes.reverse()];    // своя пешка — поверх чужих
  }

  // Размер поменяли — та же партия на новой карте.
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      if (!state || !node.clientWidth) return;
      draw(state.g, state.chosen, state.aims);
      does.laid();
    }).observe(node);
  }

  // Стрелка советчика — над тем, чего коснуться; сверху тесно — под ним, остриём вверх.
  function advise(id: string | null): void {
    fill(arrow);
    const target = id === null ? null : node.querySelector<SVGRectElement>(`#${id}`), scene = arrow.ownerSVGElement;
    if (!target || !scene) return;
    target.scrollIntoView({ block: 'nearest' }); // низкий экран: карта листается
    const sheet = scene.getBoundingClientRect(), area = target.getBoundingClientRect(), k = plan!.width / sheet.width;
    if (!sheet.width) return;               // карты уже нет на странице
    const up = (area.top - sheet.top) * k, above = up > ARROW * k;
    arrow.append(tip(svg('g', { transform: `translate(${n((area.left + area.width / 2 - sheet.left) * k)} ${n(above ? up + 3 * k : (area.bottom - sheet.top - 3) * k)}) scale(${n(k)} ${n(above ? k : -k)})` },
      svg('path', { class: 'arrow', d: 'M0 0L-13 -15H-5.5V-29H5.5V-15H13Z' })), 'advice'));
  }

  return {
    node, draw, advise,
    busy: () => motion !== null,
    finish: () => motion?.finish(),
    play(steps, was, turn, done, haste = 1) {
      const l = plan!, points = new Map(state!.g.districts.map((d, seat) => [seat, d.points - was.districts[seat]!.points]));
      if (calm() || !steps.length && ![...points.values()].some(Boolean)) return done(false);
      // Карта квартала и счёт меняются тогда, когда до них дойдёт рассказ.
      const now = state!.g, fresh = card, old = fresh && steps.some((s) => s.kind === 'quarter') ? eventCard(was, l.event!) : null;
      if (old) fresh!.replaceWith(old);
      const scores = [...points].filter(([, amount]) => amount).map(([seat]) => [node.querySelector(`#score-${seat}`), seat] as const);
      for (const [score, seat] of scores) if (score) score.textContent = count(was.districts[seat]!.points);
      const says = (actor: number | null): void => {
        if (actor === null) old?.replaceWith(fresh!);
        turnOf(actor);
        live.classList.toggle('rival-turn', actor !== ME);
        turn(actor);
      };
      motion = play({
        says, haste,
        fx, live, steps, points, marks, before, pieces, stood, pawns: runners, wide: l.wide, table: now,
        yards: land!.yards, road: (a, b) => land!.lanes.get(roadKey(a, b)) ?? null, rails: land!.rails,
        gate: { x: l.margin, y: l.height * 0.45 }, kind: (c) => beastOf(now, c),
      }, () => {
        motion = null;
        old?.replaceWith(fresh!);
        for (const [score, seat] of scores) if (score) score.textContent = count(now.districts[seat]!.points);
        turnOf(now.turn?.seat ?? null);
        live.classList.remove('rival-turn');
        done(true);
      });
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

// Домики жильцов — где на участке просторно; сколько их точно — в листе.
const huts = (residents: number, spots: readonly [number, number][], scale: number): SVGGElement =>
  group('', ...(scale > 1.4 ? spots.slice(0, residents) : []).map(([x, y]) => at(x, y, 0.9, hut())));

// Что это, скажет подсказка под мышью (tips.ts): слова — по этому ключу (map-words.ts).
function tip<T extends SVGElement>(node: T, kind: string, ...of: (number | string)[]): T {
  node.dataset.tip = tipKey(kind, ...of);
  return node;
}

const pillWidth = (words: string): number => 33 + words.length * 7.9;
const within = (v: number, from: number, to: number): number => Math.min(to, Math.max(from, v));

// Что сделает касание — и для читалки.
const told = (aim: Aim | null): string => (aim ? `. ${aim.why ? `${aim.words}: ${aim.why}` : `Коснитесь — ${aim.words}`}` : '');

const offered = (aim: Aim | undefined): string => (aim ? `. Для выбранного зверя — ${aim.why ?? aim.words}` : '');

const decks = (g: Game): SVGGElement => group('decks', tip(at(-28, 20, 1.05, pile('cases', 24)), 'cases'), tip(at(12, 20, 1.05, pile('events', g.deck.length - g.quarter)), 'events'), tip(at(44, 18, 1.1, die()), 'die'));

// Нажимаемое место: прозрачный прямоугольник поверх рисунка, с именем для читалки.
// pressed — выбрано ли; у жетонов его нет: они не выбираются.
function hit(id: string, x: number, y: number, w: number, h: number, name: string, onClick: () => void, pressed: boolean | null = null): SVGRectElement {
  const rect = svg('rect', { id, class: 'hit', x: n(x), y: n(y), width: n(w), height: n(h), rx: 8, role: 'button', tabindex: 0, 'aria-label': name, ...(pressed === null ? {} : { 'aria-pressed': String(pressed) }) });
  rect.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  rect.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    rect.dispatchEvent(new MouseEvent('click', { bubbles: true })); // подсказки и движение слушают касания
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
      numbers.push(fit('label track-number', p.x, p.y + (p.side === 1 ? 5.6 : 4), LABEL, String(i), m - 1, 'middle'));
    }
  }
  const start = edge(1);
  return group('frame',
    svg('path', { class: 'frame-fill', 'fill-rule': 'evenodd', d: `${box(0, 0, w, h)}${box(m, m, w - 2 * m, h - 2 * m)}` }),
    svg('path', { class: 'q frame-dark', d: dark.join('') }), svg('path', { class: 'frame-start', d: box(0, h - m / 2 - start, m, start + m / 2) }),
    svg('path', { class: 'l thin', d: ticks.join('') }),
    svg('path', { class: 'l', d: box(m, m, w - 2 * m, h - 2 * m) }),
    fit('label strong', m / 2, h - 3.2, LABEL, '0', m, 'middle'), ...numbers,
    // Рисовать нечего, но подсказке надо знать, где дорожка.
    ...[box(0, 0, m, h), box(w - m, 0, m, h), box(m, 0, w - 2 * m, m), box(m, h - m, w - 2 * m, m)].map((d) => tip(svg('path', { class: 'track-side', d }), 'track')));
}

// Сгибы бумажной карты.
function creases({ width: w, height: h, wide }: Layout): SVGGElement {
  const folds = wide ? [0.25, 0.5, 0.75] : [0.5];
  return group('creases', ...folds.map((k) => svg('path', { d: `M${n(w * k)} 0V${n(h)}` })), svg('path', { d: `M0 ${n(h * 0.5)}H${n(w)}` }));
}
