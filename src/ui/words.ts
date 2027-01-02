// Слова, общие для экранов: числа, имена участков и дел.

import { CASES, type CaseText } from '../data/cases.ts';
import { HABIT_IDS, type Habit } from '../data/habits.ts';
import { DEPARTURES } from '../data/report.ts';
import { HE } from '../data/names.ts';
import { CHIEFS, DISTRICTS, SMEZHNIK, YOU } from '../data/tables.ts';
import { GUESTS, ME } from '../party.ts';
import { neighbours, signsNeeded } from '../rules/state.ts';
import type { Case, Game, LogEntry } from '../rules/types.ts';
import { firstCase, pick } from './papers.ts';

// 1 бот, 2 бота, 5 ботов.
export function plural(n: number, one: string, few: string, many: string): string {
  const tail = n % 100;
  if (tail >= 11 && tail <= 14) return many;
  if (n % 10 === 1) return one;
  return n % 10 >= 2 && n % 10 <= 4 ? few : many;
}

export const count = (n: number): string => String(n).replace('-', '−');
export const signed = (n: number): string => (n > 0 ? `+${n}` : count(n));

export const points = (n: number): string => `${signed(n)} ${plural(Math.abs(n), 'балл', 'балла', 'баллов')}`;

export const percent = (share: number): string => `${Math.round(share * 100)} %`;

// По какой квартал включительно; дальше последнего партия не идёт.
export const until = (quarter: number, quarters: number): string =>
  (quarter >= quarters ? 'до конца года' : `до конца квартала ${quarter}`);

export const isAutomat = (seat: number, players: number): boolean => seat >= players;
// Кто за столом. Имя, начальник, цвет и фигура — от участка, а не от номера места.
export type Seating = Pick<Game, 'players' | 'faces'>;
export const faceOf = ({ faces }: Seating, seat: number): number => faces?.[seat] ?? seat;
// За человеком комнаты — его имя; не назвался — он тот начальник, чей участок.
export const chief = (seat: number, g: Seating): string =>
  (isAutomat(seat, g.players) ? SMEZHNIK : seat === ME ? YOU : GUESTS[seat]?.name || CHIEFS[faceOf(g, seat)]!);
// Слово о начальнике — в его роде, по окончанию имени: «Цапля должна», «Крот должен», «Илья должен».
export const byGender = (seat: number, g: Seating, he: string, she: string): string => {
  const name = chief(seat, g);
  return /[ая]$/i.test(name) && !HE.includes(name.toLowerCase().replace(/ё/g, 'е')) ? she : he;
};
// Где места мало — на карте: «Константин…».
const SHORT_NAME = 11;
export const shortName = (name: string): string => (name.length > SHORT_NAME ? `${name.slice(0, SHORT_NAME - 1).trimEnd()}…` : name);
// Кому — местоимением: «Сова: … ей −3», «Крот: … ему −3».
export const dative = (seat: number, g: Seating): string => byGender(seat, g, 'ему', 'ей');
// «Опушка»; у «Смежника» участок — он сам.
export const place = (seat: number, g: Seating): string =>
  `«${isAutomat(seat, g.players) ? SMEZHNIK : DISTRICTS[faceOf(g, seat)]!}»`;

// Кем играет человек: участок каждый раз другой, и в начале партии его называют.
export const youAre = (g: Seating): string => `Вы — ${place(ME, g)}, начальник — ${CHIEFS[faceOf(g, ME)]!}. Ваш двор — внизу карты.`;

// С какой стороны граничит; не граничит — пусто.
export function side(g: Game, me: number, seat: number): string {
  const [left, right] = neighbours(g, me);
  return seat === left ? 'сосед слева' : seat === right ? 'сосед справа' : '';
}

// ── Имя и строка дела ──

// Сколько подписей есть и сколько нужно, лишняя от «Справки» — тоже: «1 из 3».
export const signsWords = (c: Case): string => `${c.signs} из ${signsNeeded(c)}`;

const pairOf = (habits: readonly Habit[]): string => HABIT_IDS.filter((h) => habits.includes(h)).join();
const BY_PAIR = new Map<string, CaseText[]>();
for (const one of CASES) BY_PAIR.set(pairOf(one.habits), [...(BY_PAIR.get(pairOf(one.habits)) ?? []), one]);
const PAIRS = [...BY_PAIR.keys()];

// Который по счёту зверь со своей парой привычек пришёл в партию, с нуля. Журнал после хода
// новый, поэтому считается один раз на ход.
const counted = new WeakMap<readonly LogEntry[], ReadonlyMap<number, number>>();
function orderOf(log: readonly LogEntry[]): ReadonlyMap<number, number> {
  const known = counted.get(log);
  if (known) return known;
  const order = new Map<number, number>(), came = new Map<string, number>();
  for (const e of log) {
    if (e.kind !== 'dealt' && e.kind !== 'drawn') continue;
    const pair = pairOf(e.case.habits), n = came.get(pair) ?? 0;
    came.set(pair, n + 1);
    order.set(e.case.id, n);
  }
  counted.set(log, order);
  return order;
}

// Строки пары идут по кругу: пока есть непоказанные, ни одна не повторится. С какой начать,
// решает номер первого дела партии, у каждой пары — по-своему.
export function caseText(g: Game, c: Case): CaseText {
  const pair = pairOf(c.habits), list = BY_PAIR.get(pair)!;
  const from = Math.imul(firstCase(g) * PAIRS.length + PAIRS.indexOf(pair), 2654435761) >>> 16;
  return pick(list, from + (orderOf(g.log).get(c.id) ?? c.id));
}

// Отъезд по бумаге: у участка строки идут по кругу, подряд одна и та же не выпадет.
export function departure(g: Game, id: number): string {
  const signed = g.log.flatMap((e) => (e.kind === 'closed' && e.by === 'sign' ? [e] : []));
  const seat = signed.find((e) => e.case.id === id)?.seat ?? 0;
  const n = signed.filter((e) => e.seat === seat).findIndex((e) => e.case.id === id);
  return pick(DEPARTURES, firstCase(g) + seat * 3 + n);
}
