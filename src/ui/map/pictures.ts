// Предметы на карте: дом отдела, знаки запретов, сейф, лоток, печати, фишка зверя на
// папках, постройки зон. Каждый стоит на своей точке: (0, 0) — середина низа.

import type { CalmEvent } from '../../data/events.ts';
import type { Habit } from '../../data/habits.ts';
import type { OrderKind } from '../../data/orders.ts';
import { signsNeeded } from '../../rules/state.ts';
import type { Case } from '../../rules/types.ts';
import { beast, type Beast } from '../beasts.ts';
import { at, box, group, n, oval, strokes, svg, text, type Stroke } from './svg.ts';

// ── Знаки участков: цвет и фигура ──

// Фигура в круге радиуса 5: участок узнают и без цвета.
const EMBLEMS: readonly string[] = [
  oval(0, 0, 3.4),
  box(-3.1, -3.1, 6.2, 6.2),
  'M0 -4.2L4 2.8H-4Z',
  'M0 -4.6L3.9 0L0 4.6L-3.9 0Z',
  'M0 -4.7L1.4 -1.5L4.7 -1.3L2.1 .9L3 4.2L0 2.3L-3 4.2L-2.1 .9L-4.7 -1.3L-1.4 -1.5Z',
  'M-1.5 -4.2H1.5V-1.5H4.2V1.5H1.5V4.2H-1.5V1.5H-4.2V-1.5H-1.5Z',
];
const AUTOMAT = 'M-3.8 -2.6H3.8V-.7H-3.8ZM-3.8 .7H3.8V2.6H-3.8Z';

// Всё ниже — по номеру участка (face), а не места за столом: чей он, говорит faceOf.
// Цвет — класс на общей группе: seat-0 … seat-5, seat-automat.
export const seatClass = (face: number, automat: boolean): string => (automat ? 'seat-automat' : `seat-${face}`);
export const emblem = (face: number, automat: boolean): SVGPathElement =>
  svg('path', { class: 'emblem', d: automat ? AUTOMAT : EMBLEMS[face]! });

export const pawn = (face: number): SVGGElement => group(`pawn ${seatClass(face, false)}`,
  svg('path', { class: 'q shade', d: oval(1.2, 1.6, 7.4) }), svg('path', { class: 'own-fill', d: oval(0, 0, 7) }), emblem(face, false));

// ── Привычки: рисунок 20 × 20 вокруг нуля ──

const HABIT_ART: Readonly<Record<Habit, readonly Stroke[]>> = {
  tail: [['solid', 'M-7 6Q-1 8 1.4 3Q3 -1 .4 -3Q-1.4 -4.4 -2.6 -3Q-3.4 -8 1.6 -8Q7.4 -7.4 7 0Q6.4 8 -3 8.4Q-6 8.4 -7 6Z']],
  sleep: [['solid', 'M1.6 -7Q-6.6 -6.4 -6.6 1Q-6 8 1 8Q6.4 7.6 7.4 2.4Q3 4.6 0 1.6Q-2.6 -2 1.6 -7Z'], ['l bold', 'M3.4 -6.6H7.4L3.6 -2H7.8']],
  stock: [['solid', 'M-6.4 -1.4H6.4Q6 5.4 0 8.4Q-6 5.4 -6.4 -1.4Z'], ['solid', 'M-7.4 -2.6Q-7 -6.6 0 -6.6Q7 -6.6 7.4 -2.6Z'], ['l bold', 'M0 -6.4V-9']],
  burrow: [['solid', 'M-9 7Q-7.4 -6.6 0 -6.8Q7.4 -6.6 9 7H4Q4.6 -1 0 -1.4Q-4.6 -1 -4 7Z']],
  whistle: [['solid', 'M-8.4 -4H3Q8 -3.6 8 1.6Q7.4 6.8 2.4 6.8Q-2.6 6.6 -3 1.4H-8.4Z'], ['hole', oval(2.4, 1.6, 1.9)], ['l bold', 'M-1 -6.4V-9M3 -6.2L4.4 -8.8M6.4 -4.8L8.8 -6.8']],
  moult: [['solid', 'M-7.6 8.6L-5.8 5Q-7.4 -3 .6 -6.4Q5 -8.4 8.4 -8.2Q8.6 -3 4.6 .6L1.6 1L3.2 2Q0 5.6 -4.4 5.6L-6.4 9Z'], ['l light', 'M-4.6 4Q-.6 -1.6 4.6 -4.6']],
};

export const habitArt = (habit: Habit): SVGGElement => group('habit', ...strokes(HABIT_ART[habit]));

// Дорожный знак «нельзя»: красное кольцо, черта и рисунок привычки. Точка — середина круга.
export function banSign(habit: Habit, fresh = false): SVGGElement {
  return group(`ban${fresh ? ' fresh' : ''}`,
    svg('path', { class: 'post', d: 'M-1 10H1V24H-1Z' }),
    svg('path', { class: 'q shade', d: oval(1.4, 1.6, 12) }),
    svg('path', { class: 'ring', d: oval(0, 0, 11) }),
    svg('path', { class: 'l slash', d: 'M-7 -7L7 7' }),
    at(0, 0, 0.78, habitArt(habit)));
}

export const habitPicture = (habit: Habit, banned: boolean): SVGSVGElement =>
  svg('svg', { viewBox: '-13 -13 26 26', class: 'habit-picture', 'aria-hidden': 'true' },
    ...(banned ? [svg('path', { class: 'ring', d: oval(0, 0, 11) }), svg('path', { class: 'l slash', d: 'M-7 -7L7 7' }), at(0, 0, 0.78, habitArt(habit))]
      : [habitArt(habit)]));

// ── Дом отдела ──

export function office(face: number, automat: boolean): SVGGElement {
  return automat ? kiosk() : group('office',
    ...strokes([
      ['q shade', 'M-20 1Q4 -4 33 -1Q30 4 6 4Q-14 4 -20 1Z'],
      ['l pole', 'M-20 0V-50'],
      ['l smoke', 'M11 -45q-4 -4 0 -8t0 -7'],
      ['brick', 'M8 -31V-42H14.6V-29Z'], ['iron', 'M7 -44H15.6V-41.4H7Z'],
      ['wood', 'M-17 0V-21H18V0Z'], ['l thin', 'M-17 -5H18M-17 -10H18M-17 -15H18'],
      ['wood', 'M-15 -20L.5 -35L16 -20Z'], ['glow', oval(0.5, -25.4, 2.7)],
      ['own-fill', 'M-22.4 -17.6L.5 -39.6L23.4 -17.6L20.4 -15L.5 -34L-19.4 -15Z'],
      ['wood2', 'M-4 0V-13.4H5V0Z'], ['q ink', oval(3, -6.4, 0.8)], ['stone', 'M-6 0H7V2.6H-6Z'],
      ['glow', 'M-14 -13.6h7v7.4h-7Z'], ['glow', 'M8 -13.6h7v7.4h-7Z'], ['l thin', 'M-10.5 -13.6v7.4M-14 -10h7M11.5 -13.6v7.4M8 -10h7'],
      ['own-fill flag', 'M-20 -50Q-14 -53 -9 -50T2 -50V-38.6Q-3 -36.4 -9 -38.6T-20 -38.6Z'],
    ]),
    at(-9, -44.4, 1, emblem(face, false)));
}

// «Смежник» — участок-автомат: будка со щелью для печати.
const kiosk = (): SVGGElement => group('office',
  ...strokes([
    ['q shade', 'M-14 1Q4 -4 26 -1Q24 4 6 4Q-10 4 -14 1Z'],
    ['iron', 'M-13 0V-32H13V0Z'], ['own-fill', 'M-17 -30L-13 -40H13L17 -30Z'], ['paper q', 'M-7.6 -40H-2.4L-3.4 -30H-9.4ZM2.6 -40H7.8L9.6 -30H3.6Z'], ['l', 'M-17 -30L-13 -40H13L17 -30Z'],
    ['glow', 'M-9 -26H9V-16H-9Z'], ['ink', 'M-6 -11.6H6V-9H-6Z'], ['red', oval(9.4, -10.4, 1.7)], ['paper', 'M-4 -9.4H4V-3L2 -4.4L0 -3L-2 -4.4L-4 -3Z'], ['stone', 'M-15 0H15V2.6H-15Z'],
    ['l thin', 'M-6 -23H6M-6 -20.4H3'],
  ]));

// ── Сейф, лоток, печати ──

// Дверь закрывали — закрыта, и мелом сосчитано сколько раз; не закрывали — нараспашку и пусто.
export function safe(doors: number): SVGGElement {
  const chalk = Array.from({ length: Math.min(doors, 5) }, (_, i) => `M${-4.4 + i * 2.6} -17.4l-.5 5`).join('');
  return group(doors ? 'safe closed' : 'safe', ...strokes([
    ['q shade', 'M-10 1Q4 -3 17 -1Q15 3 0 3Z'],
    ['iron', 'M-10 0V-21H10V0Z'], ['iron2', 'M-9 0h4v2h-4ZM5 0h4v2h-4Z'],
    ...(doors ? [['iron2', 'M-7.6 -2V-19H7.6V-2Z'], ['paper', oval(-1.4, -7.2, 2.7)], ['l', 'M-1.4 -7.2L.4 -8.8'], ['l bold', 'M4.6 -9.4V-4.8'], ['l chalk', chalk]] as Stroke[]
      : [['hole', 'M-7.6 -2V-19H7.6V-2Z'], ['l thin', 'M-7.6 -10.6H7.6'], ['iron2', 'M7.6 -19L16 -16.4V1.4L7.6 -2Z'], ['paper', oval(12, -8, 1.7, 2.2)]] as Stroke[]),
  ]));
}

// Лоток отчёта: в нём столько папок, сколько приписок на виду.
export function tray(folders: number): SVGGElement {
  const shown = Math.min(folders, 5);
  return group('tray', ...strokes([['q shade', 'M-11 1Q4 -2 16 0Q12 3 0 3Z'], ['wood2', 'M-11 -3H11V0H-11Z']]),
    ...Array.from({ length: shown }, (_, i) => at(i % 2 ? 0.8 : -0.6, -3 - i * 4.4, 1, ...strokes([['folder', 'M-9 0V-4.4H9V0Z'], ['l tie', 'M3.4 -4.4V0'], ['paper', 'M-7 -3.4h5v2.2h-5Z']]))));
}

export const stamp = (): SVGGElement => group('stamp', ...strokes([
  ['wood', 'M-1.5 -4.6Q-2.4 -8 -2.6 -9.4Q-2.6 -13 0 -13Q2.6 -13 2.6 -9.4Q2.4 -8 1.5 -4.6Z'], ['iron', 'M-4 -4.8H4V-1.6H-4Z'], ['red', 'M-4 -1.6H4V0H-4Z'],
]));

// Перо в чернильнице — действие, которое ещё не потрачено.
export const pen = (): SVGGElement => group('pen', ...strokes([
  ['paper', 'M0 -6Q1 -16 8 -21Q9.4 -12 2 -6.6Z'], ['l thin', 'M.6 -5.6L6.4 -17'], ['iron2', 'M-4.6 0Q-6 -4 -3.4 -6H3.8Q6 -4 4.8 0Z'],
]));

// Верёвка: вымпелы за бумагу и договоры на прищепках.
export function line(room: number, pennants: number, contracts: number): SVGGElement {
  const all = pennants + contracts;
  if (!all) return group('');
  const step = Math.min(8.8, room / all), width = Math.max(20, step * all), sag = (x: number) => 3 * Math.sin((x / width) * Math.PI);
  return group('string', svg('path', { class: 'l', d: `M-3 0Q${n(width / 2)} 6 ${n(width + 3)} 0` }),
    ...Array.from({ length: all }, (_, i) => {
      const x = (i + 0.5) * (width / all);
      return at(x, sag(x), 1, ...strokes(i < pennants ? [['pennant', 'M-3.4 0H3.4L0 8.4Z']] : [['paper', 'M-3 -.6H3V7.4H-3Z'], ['red q', oval(1, 5, 1.2)], ['l thin', 'M-1.6 1.6H1.6M-1.6 3H.6']]));
    }));
}

// Домик жильца: светится, когда занят.
export const hut = (): SVGGElement => group('hut', ...strokes([
  ['q shade', 'M-7 .6Q3 -2 11 -.6Q9 2 0 2Z'], ['wood', 'M-5.4 0V-6.6H5.4V0Z'], ['thatch', 'M-8 -5.6L0 -13L8 -5.6Z'], ['glow', 'M-2 0V-3.4Q0 -6 2 -3.4V0Z'],
]));

// ── Фишка: зверь на папках дела ──

export const LAYER = 6.4;                    // толщина одной папки в стопке
export const TOKEN_WIDTH = 40;
const CARD = 38;                             // высота карточки со зверем

export const tokenHeight = (c: Case): number => CARD + signsNeeded(c) * LAYER;

// Папок столько, сколько нужно подписей; подписанная — с печатью; звезда — в личный план.
// Лишняя, от чужой «Справки», — сверху и другого вида: белая, с красной полосой, и торчит вбок.
// twin — который такой же зверь на этом месте: у второго карточка другого цвета.
export function token(kind: Beast, c: Case, planned = false, twin = 0): SVGGElement {
  const all = signsNeeded(c), top = -all * LAYER;
  const pile = Array.from({ length: all }, (_, i) => {
    const y = -(i + 1) * LAYER, extra = i >= c.thickness, x = extra ? 4 : [0, 1.4, -1][i % 3]!, signed = i < c.signs;
    return group(`${extra ? 'extra-folder' : 'case-folder'}${signed ? ' signed' : ''}`,
      svg('path', { class: extra ? 'paper' : 'manila', d: `M${x - 20} ${y + LAYER}V${y + 1}H${x - 9}L${x - 7} ${y}H${x + 20}V${y + LAYER}Z` }),
      ...(extra ? [svg('path', { class: 'red q', d: box(x - 16, y + 1.9, 18, 2.9) })] : []),
      svg('path', { class: signed ? 'red' : 'slot', d: oval(x + 11, y + LAYER / 2 + 0.2, 2.5) }));
  });
  return group('piece',
    svg('path', { class: 'q shade', d: `M-19 2Q6 -4 30 0Q26 5 4 5Q-14 5 -19 2Z` }),
    ...pile,
    svg('path', { class: 'q shade', d: `M-13 ${top}V${top - 24}Q-13 ${top - CARD + 2} 4 ${top - CARD + 2}Q21 ${top - CARD + 2} 21 ${top - 24}V${top}Z` }),
    svg('path', { class: twin ? `card twin-${twin % 3}` : 'card', d: `M-18 ${top}V${top - 20}Q-18 ${top - CARD} 0 ${top - CARD}Q18 ${top - CARD} 18 ${top - 20}V${top}Z` }),
    at(-16.6, top - 34.6, 0.83, beast(kind)),
    svg('path', { class: 'l card-edge', d: `M-18 ${top}V${top - 20}Q-18 ${top - CARD} 0 ${top - CARD}Q18 ${top - CARD} 18 ${top - 20}V${top}Z` }),
    ...(planned ? [at(14, top - CARD + 6, 1, ...strokes([['star', 'M0 -6.4L1.9 -2L6.6 -1.7L3 1.3L4.2 5.9L0 3.4L-4.2 5.9L-3 1.3L-6.6 -1.7L-1.9 -2Z']]))] : []));
}

// Чемодан и дрезина — в дорогу; точка — середина низа.
export const luggage = (): SVGGElement => group('', ...strokes([
  ['l bold', 'M-3 -13V-16H3V-13'], ['wood', 'M-8 -13H8V0H-8Z'], ['wood2', 'M-5.4 -13H-3V0H-5.4ZM3 -13H5.4V0H3Z'], ['gold', 'M-1.4 -8.6H1.4V-5.4H-1.4Z'],
]));
export const handcar = (): SVGGElement => group('', ...strokes([
  ['wood2', 'M-23 -4H27V1H-23Z'], ['iron', oval(-14, 3.4, 4)], ['iron', oval(18, 3.4, 4)], ['l', 'M25 -4V-20M20 -20H30'],
]));

// Тем, что движется по карте: папка, кляуза, лупа проверки, вымпел.
export const flying = (kind: 'folder' | 'complaint' | 'flag'): SVGGElement => (kind === 'flag'
  ? group('', ...strokes([['pennant', 'M-7 -8H7L0 9Z']])) : actArt(kind));

// ── Колода, карта, кубик ──

export function pile(kind: 'cases' | 'events', left: number): SVGGElement {
  const layers = Math.max(1, Math.min(6, Math.ceil(left / 4)));
  return group(`deck ${kind}`, svg('path', { class: 'q shade', d: box(-13, -30, 32, 36) }),
    ...Array.from({ length: layers }, (_, i) => svg('path', { class: kind === 'cases' ? 'manila' : 'card-back', d: `M${-15 + i * 0.4} ${-i * 1.4}h29v-38h-29Z` })),
    at(-0.5 + layers * 0.4, -19 - layers * 1.4, 1, ...strokes(kind === 'cases'
      ? [['paper', 'M-9 -9H9V1H-9Z'], ['l thin', 'M-6 -6H6M-6 -3H3'], ['red q', oval(5, 9, 3)]]
      : [['l gold', box(-11, -15.4, 22, 31)], ['gold', 'M0 -8L2.4 -2.6L8 -2.2L3.6 1.6L5 7.4L0 4.2L-5 7.4L-3.6 1.6L-8 -2.2L-2.4 -2.6Z']])));
}

export const die = (): SVGGElement => group('board-die', ...strokes([
  ['q shade', 'M-10 2Q6 -4 24 -1Q20 5 2 5Z'], ['paper', 'M-11 -13L-1 -9V3L-11 -2Z'], ['paper2', 'M-1 -9L11 -13V-2L-1 3Z'], ['paper', 'M-11 -13L1 -17L11 -13L-1 -9Z'],
  ['ink q', oval(0, -13, 1.8, 1.1)], ['ink q', oval(-8.4, -8.6, 1.1, 1.5)], ['ink q', oval(-3.6, -2.4, 1.1, 1.5)], ['red q', oval(2.4, -4.6, 1.1, 1.5)], ['red q', oval(5, -6.6, 1.1, 1.5)], ['red q', oval(7.8, -8.8, 1.1, 1.5)],
]));

// ── Картинка карты квартала: 40 × 40 вокруг нуля ──

export type EventArt = CalmEvent | 'risk' | 'audit';

const LENS: readonly Stroke[] = [['paper', 'M-15 -16H8V14H-15Z'], ['l thin', 'M-11 -10H4M-11 -5H2M-11 0H-3'], ['water', oval(5, 3, 8.4)], ['l bold', 'M11 9L18 16'], ['l', 'M1 1q2 -4 6 -3']];
const EVENT_ART: Readonly<Record<EventArt, readonly Stroke[]>> = {
  redaction: [['paper', 'M-15 -16H9V15H-15Z'], ['l thin', 'M-11 -10H5M-11 -5H4M-11 0H-1'], ['l bold', 'M-11 -5H4'], ['gold', 'M2 9L15 -9L19 -6L6.4 12L1 14.6Z']],
  revision: LENS, audit: LENS,
  seals: [['wood', 'M-3.6 3Q-5.4 -4 -6 -8Q-6 -16 0 -16Q6 -16 6 -8Q5.4 -4 3.6 3Z'], ['iron', 'M-12 2.6H12V9H-12Z'], ['red', 'M-12 9H12V13H-12Z']],
  arrivals: [['manila', 'M-17 13V-9H-7L-4 -5H15V13Z'], ['paper', 'M-11 1H3V8H-11Z'], ['red', 'M8 -17H13V-12H18V-7H13V-2H8V-7H3V-12H8Z']],
  quiet: [['iron', 'M-12 -4L-4 -5.6L10 -13V11L-4 4.6L-12 3Z'], ['iron2', 'M-9 3.4L-7 13H-2L-4 4.4Z'], ['l alert', 'M-15 -14L15 14']],
  short: [['paper', oval(0, 0, 15)], ['l bold', 'M0 -9V0L7 4'], ['l', 'M0 -15V-12M15 0H12M0 15V12M-15 0H-12'], ['red q', oval(0, 0, 1.8)]],
  amnesty: [['paper', 'M-12 -17H12V11H-12Z'], ['l thin', 'M-8 -11H8M-8 -6H8M-8 -1H2'], ['red', 'M2 8L0 18L5 15L10 18L8 8Z'], ['gold', oval(5, 6, 5)]],
  jubilee: [['manila', 'M-16 14V-8H-6L-3 -4H14V14Z'], ['wood', 'M-16 14H14V9H-16Z'], ['gold', 'M0 -18L2.8 -11.6L9.6 -11L4.4 -6.6L6 0L0 -3.6L-6 0L-4.4 -6.6L-9.6 -11L-2.8 -11.6Z']],
  risk: [['paper', 'M-14 -9L-1 -4V14L-14 8Z'], ['paper2', 'M-1 -4L14 -9V8L-1 14Z'], ['paper', 'M-14 -9L1 -15L14 -9L-1 -4Z'], ['ink q', oval(0, -9.4, 2.4, 1.4)], ['red q', oval(3, 2.4, 1.5, 2)], ['red q', oval(6.6, 0, 1.5, 2)], ['red q', oval(10.2, -2.6, 1.5, 2)], ['ink q', oval(-10.6, -2, 1.5, 2)], ['ink q', oval(-4.4, 6, 1.5, 2)]],
};
export const eventArt = (kind: EventArt): SVGGElement => group('event-art', ...strokes(EVENT_ART[kind]));
export const eventPicture = (kind: EventArt): SVGSVGElement =>
  svg('svg', { viewBox: '-20 -20 40 40', class: 'act-picture event-picture', 'aria-hidden': 'true' }, eventArt(kind));

// ── Постройки зон ──

const ZONE_ART: Readonly<Record<string, readonly Stroke[]>> = {
  'Вокзал': [
    ['q shade', 'M-24 1Q6 -4 34 -1Q30 4 4 4Z'], ['stone', 'M-25 0H25V3.4H-25Z'],
    ['plaster', 'M-22 0V-17H22V0Z'], ['roof', 'M-25 -16L-20 -24H20L25 -16Z'],
    ['plaster', 'M-7 0V-31H7V0Z'], ['roof', 'M-9.4 -30L0 -41L9.4 -30Z'], ['l', 'M0 -41V-45'],
    ['paper', oval(0, -23, 4.6)], ['l', 'M0 -26V-23L2.2 -22'],
    ['wood2', 'M-3.6 0V-9Q0 -14 3.6 -9V0Z'],
    ['glow', 'M-18.6 -3V-10Q-16 -13 -13.4 -10V-3Z'], ['glow', 'M13.4 -3V-10Q16 -13 18.6 -10V-3Z'], ['l thin', 'M-20 -20H-10M10 -20H20'],
  ],
  'Поляна': [
    ['q shade', 'M-17 1Q8 -5 32 -1Q26 4 0 4Z'], ['wood2', 'M-5 0Q-3 -8 -4 -16H5Q4 -8 7 0Z'],
    ['leaf', 'M-4 -13Q-17 -11 -19 -20Q-20 -28 -12 -30Q-10 -41 1 -41Q12 -41 14 -31Q22 -29 21 -20Q18 -11 6 -13Q0 -10 -4 -13Z'], ['l thin', 'M-11 -20q4 -4 7 0M1 -28q4 -4 7 0M-4 -33q3 -3 5 0M8 -18q3 -3 5 0'],
    ['paper', 'M13 0V-5H17V0Z'], ['red', 'M9.6 -4.4Q10 -10 15 -10Q20 -10 20.4 -4.4Z'], ['paper q', oval(13, -7, 0.9)], ['paper q', oval(17, -6.6, 0.9)],
    ['paper', 'M-17 0V-3.4H-14.4V0Z'], ['red', 'M-19.4 -3Q-19 -7 -15.7 -7Q-12.4 -7 -12 -3Z'],
  ],
  'Санаторий': [
    ['q shade', 'M-24 1Q6 -4 34 -1Q30 4 4 4Z'], ['stone', 'M-25 0H25V3H-25Z'],
    ['plaster', 'M-23 0V-20H23V0Z'], ['glow', 'M-20.4 -4V-14H-14.6V-4ZM14.6 -4V-14H20.4V-4Z'], ['l thin', 'M-20.4 -9H-14.6M14.6 -9H20.4'],
    ['hole', 'M-9.6 0V-20H9.6V0Z'], ['wood2', 'M-3 0V-11H3V0Z'],
    ['paper', 'M-11.4 0V-21H-8V0ZM-5.6 0V-21H-2.6V0ZM2.6 0V-21H5.6V0ZM8 0V-21H11.4V0Z'],
    ['plaster', 'M-14 -20.6L0 -33L14 -20.6Z'], ['leaf', 'M-3.6 -23.4Q-4 -29 3.6 -29.4Q4.4 -23.4 -3.6 -23.4Z'], ['roof', 'M-25 -20H-13L-11.6 -22.4H-23Z'], ['roof', 'M25 -20H13L11.6 -22.4H23Z'],
  ],
  'Рынок': [
    ['q shade', 'M-24 1Q6 -4 34 -1Q30 4 4 4Z'],
    ['wood', 'M-22 0V-10H-2V0Z'], ['l', 'M-21 -10V-23M-3 -10V-23'], ['paper', 'M-25 -20L-21 -29H-3L1 -20Q-1 -17 -4.2 -20Q-6.6 -17 -9.4 -20Q-12 -17 -14.6 -20Q-17 -17 -19.8 -20Q-22.4 -17 -25 -20Z'],
    ['red', 'M-19.8 -20L-17.4 -29H-13.6L-14.6 -20Q-17 -17 -19.8 -20ZM-9.4 -20L-10 -29H-6.4L-4.2 -20Q-6.6 -17 -9.4 -20Z'],
    ['leaf', oval(-17.6, -11.6, 2.3)], ['gold', oval(-12.6, -11.6, 2.3)], ['red', oval(-7.4, -11.6, 2.3)],
    ['wood', 'M4 0V-9H23V0Z'], ['l', 'M5 -9V-20M22 -9V-20'], ['paper', 'M1.4 -17.6L5 -25.6H22L25.6 -17.6Q23 -15 20.6 -17.6Q18 -15 15.8 -17.6Q13.4 -15 11 -17.6Q8.6 -15 6.2 -17.6Q4 -15 1.4 -17.6Z'],
    ['folder', 'M6.2 -17.6L8.6 -25.6H12L11 -17.6Q8.6 -15 6.2 -17.6ZM15.8 -17.6L15.4 -25.6H18.8L20.6 -17.6Q18 -15 15.8 -17.6Z'],
    ['thatch', 'M7 -9Q8 -14 11.4 -14Q14 -14 15 -9Z'], ['gold', oval(18.6, -10.6, 2.2)], ['l thin', 'M-22 -5H-2M4 -4.6H23'],
  ],
  'Аэродром': [
    ['q shade', 'M-24 1Q6 -4 34 -1Q30 4 4 4Z'],
    ['iron', 'M-24 0V-13Q-15 -22 -6 -13V0Z'], ['hole', 'M-21 0V-11Q-15 -17 -9 -11V0Z'],
    ['l pole', 'M-1 0V-34'], ['red', 'M-1 -34L13 -31.6V-28L-1 -26Z'], ['paper q', 'M3.4 -33.2L7.6 -32.4V-27.4L3.4 -26.8Z'], ['l', 'M-1 -34L13 -31.6V-28L-1 -26Z'],
    ['plaster', 'M2 -5L6 -11H20L26 -15L25 -6L12 -2.6Z'], ['red', 'M4 -14.6H18V-12H4ZM5.6 -5H19V-2.6H5.6Z'], ['l', 'M7 -12V-5M16 -12V-5M2 -11V0'], ['ink q', oval(9, 0.4, 2)], ['ink q', oval(23, -1, 1.3)], ['glow', oval(12.6, -11.6, 1.8)],
  ],
};

export const zoneArt = (name: string): SVGGElement => group('building', ...strokes(ZONE_ART[name] ?? []));

// ── Значки действий 28 × 28 вокруг нуля ──

export type ActIcon = 'sign' | 'force' | 'move' | 'send' | 'meeting' | 'raid' | 'folder' | 'complaint';

const ICONS: Readonly<Record<ActIcon, readonly Stroke[]>> = {
  sign: [['wood', 'M-3 2Q-4.6 -4 -5 -7Q-5 -13 0 -13Q5 -13 5 -7Q4.6 -4 3 2Z'], ['iron', 'M-9 1.6H9V7H-9Z'], ['red', 'M-9 7H9V10H-9Z']],
  force: [['red', 'M-10 -3.4L-3 -4.6L9 -11V9L-3 3.6L-10 2.4Z'], ['iron', 'M-7.4 2.8L-5.6 11H-1.4L-3 3.4Z'], ['l', 'M12 -5L15 -7M12.4 -1H16M12 3L15 5']],
  move: [['l bold', 'M-4.6 -7V-11H4.6V-7'], ['wood', 'M-12 -7H12V10H-12Z'], ['wood2', 'M-8 -7H-4.6V10H-8ZM4.6 -7H8V10H4.6Z'], ['gold', 'M-1.8 -1.4H1.8V2.4H-1.8Z']],
  send: [['paper', 'M-13 -8H13V9H-13Z'], ['l', 'M-13 -8L0 3L13 -8M-13 9L-4 .4M13 9L4 .4'], ['red q', oval(0, 2.6, 2.8)]],
  meeting: [['paper', 'M-13 -12H6V0H-2L-6 4.4V0H-13Z'], ['folder', 'M-4 -4H14V7H9.4V11L5 7H-4Z'], ['l thin', 'M0 -.4H10M0 3.2H7']],
  raid: [['manila', 'M-9 -5H8V-9.4H-9ZM-7 -9.4H9V-13.4H-7Z'], ['wood', 'M-12 -5H10L8 4H-10Z'], ['l', 'M10 -5L15 -10'], ['iron', oval(-6, 7.4, 3.4)], ['iron', oval(5, 7.4, 3.4)]],
  folder: [['folder', 'M-13 10V-9H-4L-1.6 -6H13V10Z'], ['paper', 'M-8 -1H8V5H-8Z'], ['l thin', 'M-5.4 2H5']],
  complaint: [['paper', 'M-11 -11H6V11H-11Z'], ['l thin', 'M-8 -6.4H3M-8 -2.4H2M-8 1.6H-1'], ['gold', 'M1 6L11.6 -9L15 -6.6L4.4 8.4L.2 10.4Z']],
};

export const actArt = (icon: ActIcon): SVGGElement => group('', ...strokes(ICONS[icon]));
export const actPicture = (icon: ActIcon): SVGSVGElement =>
  svg('svg', { viewBox: '-15 -15 32 30', class: 'act-picture', 'aria-hidden': 'true' }, actArt(icon));

// ── Приказы: 32 × 32 вокруг нуля; inbox — стопка «Входящие», lock — «видите только вы» ──

export type OrderArt = OrderKind | 'inbox' | 'lock';

const ORDER_ART: Readonly<Record<OrderArt, readonly Stroke[]>> = {
  // Отрывной календарь листают назад.
  backdate: [['paper', 'M-12 -10H12V13H-12Z'], ['red', 'M-12 -11H12V-4.6H-12Z'], ['l bold', 'M-6 -14V-8M6 -14V-8'], ['l bold', 'M8 9V5.6Q8 2.4 4.4 2.4H-6M-2 -1.6L-6.4 2.4L-2 6.6']],
  // Котелок начальника на портфеле.
  trip: [['wood', 'M-13 -1H13V13H-13Z'], ['wood2', 'M-13 -1H13V4.6H-13Z'], ['gold', 'M-2.4 2.4H2.4V7H-2.4Z'], ['iron2', 'M-6.4 -4.4Q-7 -13.6 0 -13.6Q7 -13.6 6.4 -4.4Z'], ['iron2', 'M-10.6 -5Q0 -2.4 10.6 -5Q9.4 -1 0 -1Q-9.4 -1 -10.6 -5Z'], ['l', 'M-6.4 -6.6Q0 -4.8 6.4 -6.6']],
  // Справка, а под ней — ещё справка.
  certificate: [['paper2', 'M-6 -14H13V7H-6Z'], ['l thin', 'M8.6 -10V3'], ['paper', 'M-13 -8.6H7V13.4H-13Z'], ['l thin', 'M-9.6 -4H3.4M-9.6 -.4H3.4M-9.6 3.2H-2'], ['red', oval(1.4, 7.4, 3.6)]],
  // Бумага, перечёркнутая крест-накрест.
  void: [['paper', 'M-11 -13.6H11V13.6H-11Z'], ['l thin', 'M-7 -8.6H7M-7 -4H7M-7 .6H7M-7 5.2H2'], ['l alert', 'M-13.6 10L13.6 -10M-13.6 -10L13.6 10']],
  candy: [['red', 'M-12.6 -2.4H12.6V12.6H-12.6Z'], ['red', 'M-14 -7H14V-1.6H-14Z'], ['gold', 'M-2.4 -7H2.4V12.6H-2.4Z'], ['gold', 'M0 -7Q-9.4 -16.4 -9.8 -10Q-9.6 -6.4 0 -7Q9.6 -6.4 9.8 -10Q9.4 -16.4 0 -7Z']],
  // Из ящика картотеки уходит бумага.
  seize: [['paper', 'M-8 -14H8V4H-8Z'], ['l bold', 'M0 -.6V-10M-3.8 -6.4L0 -10.4L3.8 -6.4'], ['iron', 'M-13.4 2H13.4V13.6H-13.4Z'], ['iron2', 'M-4.6 6H4.6V9H-4.6Z']],
  inbox: [['card-back', 'M-9 -13H13V9H-9Z'], ['card-back', 'M-11 -10.6H11V11.4H-11Z'], ['card-back', 'M-13 -8.2H9V13.8H-13Z'], ['gold', 'M-2 -4.6L.2 .2L5.2 .6L1.4 4L2.6 9L-2 6.2L-6.6 9L-5.4 4L-9.2 .6L-4.2 .2Z']],
  lock: [['l bold', 'M-6.4 -1V-6Q-6.4 -12.6 0 -12.6Q6.4 -12.6 6.4 -6V-1'], ['gold', 'M-10 -1.6H10V13H-10Z'], ['ink', 'M-1.4 9.4L-2.2 4.6Q-3 1.8 0 1.6Q3 1.8 2.2 4.6L1.4 9.4Z']],
};

export const orderPicture = (kind: OrderArt): SVGSVGElement =>
  svg('svg', { viewBox: '-16 -16 32 32', class: 'act-picture order-picture', 'aria-hidden': 'true' }, ...strokes(ORDER_ART[kind]));

// Приказ в движении — тот же рисунок, но на карте.
export const flyingOrder = (kind: OrderArt): SVGGElement => group('', ...strokes(ORDER_ART[kind]));

// Метка руки: карт столько, сколько приказов, закрытые — рубашкой и с замком. Точка — левый низ.
export const handMark = (open: number, closed: number): SVGGElement => group('hand-mark',
  ...Array.from({ length: open + closed }, (_, i) => at(i * 8.4, i % 2 ? -1.6 : 0, 1, ...strokes(i < open
    ? [['q shade', box(1.2, -12.6, 11, 14)], ['paper', box(0, -14, 11, 14)], ['l thin', 'M2.4 -11H8.6M2.4 -8.6H8.6'], ['red q', oval(7, -3.8, 2.1)]]
    : [['q shade', box(1.2, -12.6, 11, 14)], ['card-back', box(0, -14, 11, 14)], ['l gold', 'M3.4 -7.2V-9Q3.4 -11.4 5.5 -11.4Q7.6 -11.4 7.6 -9V-7.2'], ['gold q', box(2.5, -7.4, 6, 4.8)]]))));

// Место — для листа: знак участка или постройка зоны.
export const seatPicture = (face: number, automat: boolean): SVGSVGElement =>
  svg('svg', { viewBox: '-10 -10 20 20', class: `place-picture ${seatClass(face, automat)}`, 'aria-hidden': 'true' }, svg('path', { class: 'own-fill', d: oval(0, 0, 9) }), at(0, 0, 1.25, emblem(face, automat)));
export const zonePicture = (name: string): SVGSVGElement =>
  svg('svg', { viewBox: '-28 -46 58 52', class: 'place-picture', 'aria-hidden': 'true' }, zoneArt(name));

// ── Бумаги и ярлыки с надписями ──

export const LABEL = 14.1;                          // единиц карты: на самом узком телефоне — 12 точек

export const round = (x: number, y: number, w: number, h: number, r: number): string =>
  `M${x + r} ${y}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - 2 * r}q0 ${r} ${-r} ${r}h${2 * r - w}q${-r} 0 ${-r} ${-r}v${2 * r - h}q0 ${-r} ${r} ${-r}Z`;

// Вето суда — оттиск на крыше отдела; какое именно — в листе.
export const vetoStamp = (x: number, y: number, scale: number): SVGGElement => {
  const node = at(x, y, scale, svg('g', { transform: 'rotate(-12)' },
    ...strokes([['paper', box(-20, -9, 40, 18)], ['l alert', box(-17.6, -6.8, 35.2, 13.6)]]), text('label alarm', 0, 4.8, LABEL, 'вето', 'middle')));
  node.setAttribute('class', 'veto');
  return node;
};

// Клеймо «недобросовестный контрагент» — такой же оттиск; широкий шрифт его не раздвинет.
export const brandStamp = (x: number, y: number, scale: number): SVGGElement => {
  const words = text('label alarm', 0, 4.8, LABEL, 'клеймо', 'middle');
  words.dataset.room = '45';
  const node = at(x, y, scale, svg('g', { transform: 'rotate(-8)' },
    ...strokes([['paper', box(-26, -9, 52, 18)], ['l alert', box(-23.8, -6.8, 47.6, 13.6)]]), words));
  node.setAttribute('class', 'brand');
  return node;
};

// Расписка — листок на булавке со знаком того, кто должен. Точка — середина.
const SLIP = 'M-7.6 -9.8H7.6V6.6L4.2 10H-7.6Z', TORN = 'L-2 -5L1.8 0L-1.8 5L0 10';
export const slip = (face: number): SVGGElement => group(`slip ${seatClass(face, false)}`,
  ...strokes([['q shade', 'M-5.6 -7.8H9.6V12H-5.6Z'], ['paper', SLIP], ['own-fill', oval(0, -1.2, 5.4)]]),
  at(0, -1.2, 1, emblem(face, false)), ...strokes([['l thin', 'M-4.6 7H2']]), svg('path', { class: 'red', d: oval(0, -9.8, 2) }));
// …и его половина: порван пополам. side — −1 левая, 1 правая.
export const slipHalf = (face: number, side: number): SVGGElement => group(`slip ${seatClass(face, false)}`,
  ...strokes([['paper', side < 0 ? `M-7.6 -9.8H0${TORN}H-7.6Z` : `M7.6 -9.8H0${TORN}H4.2L7.6 6.6Z`], ['own-fill', side < 0 ? 'M-1.4 -6.2Q-5.4 -5 -5.4 -1.2Q-5.4 3 -1.4 3.8Z' : 'M2 -6.2Q5.4 -5 5.4 -1.2Q5.4 3 2 3.8Z']]));

// Папка вместо тех, кто не поместился.
export const moreTag = (x: number, y: number, more: number, k = 1): SVGGElement => at(x, y, k, ...strokes([['q shade', 'M-15 21V-13H20V21Z'], ['manila', 'M-18 18V-15H-7L-4 -19H18V18Z']]),
  text('label soft', 0, -3, LABEL, 'ещё', 'middle'), text('label strong', 0, 13, 16, String(more), 'middle'));

// Пешка на втором круге: к своей клетке прибавляет весь первый.
export const lapTag = (from: number): SVGGElement => {
  const words = `${from}+`, width = 6 + words.length * 8; // «100+» шире, чем «50+»
  return group('lap-tag', svg('path', { class: 'lap', d: round(-width / 2, -8.5, width, 17, 5) }), text('label strong', 0, 5, LABEL, words, 'middle'));
};

// Личный план: привычка и сколько ещё надо.
export function planCard(habit: Habit, done: number, all: number): SVGGElement {
  return group('plan-card', ...strokes([['q shade', box(2, 2, 35, 50)], ['paper', 'M0 0H35L36.4 48H1Z']]),
    text('label soft', 18, 13, LABEL, 'план', 'middle'), at(18, 25, 0.82, habitArt(habit)),
    ...Array.from({ length: all }, (_, i) => svg('path', { class: i < done ? 'red' : 'slot', d: oval(12.6 + i * 11, 41, 3.6) })),
    ...strokes([['red', oval(18, -0.6, 2.6)]]));
}
