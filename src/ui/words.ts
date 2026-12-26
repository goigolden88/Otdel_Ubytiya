// Слова, общие для экранов: числа, имена участков и дел.

import { CASES, NAMES } from '../data/cases.ts';
import { CHIEFS, DISTRICTS, SMEZHNIK } from '../data/tables.ts';
import { neighbours } from '../rules/state.ts';
import type { Case, Game } from '../rules/types.ts';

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
export const chief = (seat: number, players: number): string => (isAutomat(seat, players) ? SMEZHNIK : CHIEFS[seat]!);
// «Опушка»; у «Смежника» участок — он сам.
export const place = (seat: number, players: number): string =>
  `«${isAutomat(seat, players) ? SMEZHNIK : DISTRICTS[seat]!}»`;

// С какой стороны граничит; не граничит — пусто.
export function side(g: Game, me: number, seat: number): string {
  const [left, right] = neighbours(g, me);
  return seat === left ? 'сосед слева' : seat === right ? 'сосед справа' : '';
}

// Строка дела — по паре привычек; своей строки нет — только имя, по номеру дела.
export function caseText(c: Case): { name: string; text: string } {
  const own = CASES.find(({ habits }) => c.habits.includes(habits[0]) && c.habits.includes(habits[1]));
  return own ? { name: own.name, text: own.text } : { name: NAMES[c.id % NAMES.length]!, text: '' };
}

// Одинаковые звери рядом: который он по счёту среди тёзок, с нуля.
export const twins = (cases: readonly Case[]): number[] => cases.map((c, i) =>
  cases.slice(0, i).filter((one) => caseText(one).name === caseText(c).name).length);
