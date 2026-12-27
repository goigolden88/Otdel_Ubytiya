// Дело вне карты: привычки в окнах и след убывшего на листе. Запрещённая привычка
// выделена и цветом, и знаком «×», и жирным.

import { HABITS, type Habit } from '../data/habits.ts';
import type { Case } from '../rules/types.ts';
import { el } from './dom.ts';
import { signed } from './words.ts';

export const THICKNESS =['', 'тонкое', 'среднее', 'толстое'];

const PLANNED = 'в план';

// plan — привычка моего личного плана: подходит — ещё одна пометка.
export function habitChips(c: Case, bans: readonly Habit[], plan: Habit | null = null): HTMLElement {
  return el('span', 'chips', ...c.habits.map((h) => {
    const banned = bans.includes(h);
    const chip = el('span', banned ? 'chip banned' : 'chip', banned ? `× ${HABITS[h].short}` : HABITS[h].short);
    chip.title = HABITS[h].full;
    return chip;
  }), ...(plan && c.habits.includes(plan) ? [el('span', 'chip planned', PLANNED)] : []));
}

const SVG = 'http://www.w3.org/2000/svg';

export function suitcase(): Element {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 32 26');
  svg.setAttribute('class', 'suitcase');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ['M11 7V2h10v5', 'M2 7h28v17H2z', 'M8 7v17M24 7v17']) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

// Дело, которого на месте больше нет. Не уезжает тот, кто выиграл дело в суде, и тот,
// чьё дело переслали; to — участок, куда ушло дело или зверь.
// words — как убыл, если есть что рассказать.
export interface Gone { how: 'left' | 'won' | 'sent'; points: number; height: number; to?: string; words?: string }

// Стоит на месте дела до конца хода: карты под пальцем не съезжают.
export function goneCard(name: string, { how, points, height, to, words: tale }: Gone, leaving: boolean): HTMLElement {
  const words = how === 'won' ? 'выиграл дело и остаётся' : how === 'sent' ? `дело переслано: ${to}`
    : to ? `поселился: ${to}` : tale ?? 'убыл с чемоданом и суточными';
  const card = el('div', leaving ? 'gone leaving' : 'gone',
    el('b', '', name),
    ...(how === 'left' ? [el('span', 'road', el('b', 'gain', signed(points)), el('span', 'way'), suitcase())] : []),
    el('span', 'small', words));
  card.style.minHeight = `${height}px`;     // не ниже прежней карты
  return card;
}
