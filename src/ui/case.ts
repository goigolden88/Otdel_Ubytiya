// Карта дела: имя, две привычки, толщина с подписями, баллы. Запрещённая привычка
// выделена и цветом, и знаком «×», и жирным.

import { HABITS, type Habit } from '../data/habits.ts';
import type { Case } from '../rules/types.ts';
import { el } from './dom.ts';
import { caseText, signed } from './words.ts';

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

function pips(c: Case): HTMLElement {
  const row = el('span', 'pips', ...Array.from({ length: c.thickness }, (_, i) => el('span', i < c.signs ? 'pip signed' : 'pip')));
  row.setAttribute('aria-hidden', 'true');
  return row;
}

// С чем сверяют дело: запреты участка, привычка плана и пометки карты квартала.
export interface Look { bans: readonly Habit[]; plan: Habit | null; marks: readonly string[] }

// Дело — кнопка: нажал — подписал. onSign нет — подписать сейчас нельзя.
export function caseCard(c: Case, { bans, plan, marks }: Look, value: number, onSign: (() => void) | null): HTMLButtonElement {
  const { name, text } = caseText(c);
  const card = el('button', 'case',
    el('b', '', name),
    el('span', 'case-row', el('span', 'small', `№ ${c.id}`), el('b', 'worth', signed(value))),
    habitChips(c, bans, plan),
    ...(marks.length ? [el('span', 'chips', ...marks.map((mark) => el('span', 'chip mark', mark)))] : []),
    ...(text ? [el('span', 'small case-text', text)] : []),
    el('span', 'case-row case-foot', el('span', 'small', `${THICKNESS[c.thickness] ?? ''}: ${c.signs} из ${c.thickness}`), pips(c)),
  );
  card.type = 'button';
  card.id = `case-${c.id}`;
  card.disabled = !onSign;
  const banned = c.habits.filter((h) => bans.includes(h)).map((h) => HABITS[h].short);
  card.setAttribute('aria-label', `${name}, № ${c.id}. Привычки: ${c.habits.map((h) => HABITS[h].short).join(', ')}. `
    + `${banned.length ? `Запрещено на вашем участке: ${banned.join(', ')}. ` : ''}`
    + `${plan && c.habits.includes(plan) ? 'Подходит к личному плану. ' : ''}${marks.map((mark) => `Событие квартала: ${mark}. `).join('')}`
    + `Дело ${THICKNESS[c.thickness] ?? ''},подписей ${c.signs} из ${c.thickness}. За закрытие ${signed(value)}`);
  if (onSign) card.addEventListener('click', onSign);
  return card;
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
export interface Gone { how: 'left' | 'won' | 'sent'; points: number; height: number; to?: string }

// Стоит на месте дела до конца хода: карты под пальцем не съезжают.
export function goneCard(c: Case, { how, points, height, to }: Gone, leaving: boolean): HTMLElement {
  const words = how === 'won' ? 'выиграл дело и остаётся' : how === 'sent' ? `дело переслано: ${to}`
    : to ? `поселился: ${to}` : 'убыл с чемоданом и суточными';
  const card = el('div', leaving ? 'gone leaving' : 'gone',
    el('b', '', caseText(c).name),
    ...(how === 'left' ? [el('span', 'road', el('b', 'gain', signed(points)), el('span', 'way'), suitcase())] : []),
    el('span', 'small', words));
  card.style.minHeight = `${height}px`;     // не ниже прежней карты
  return card;
}
