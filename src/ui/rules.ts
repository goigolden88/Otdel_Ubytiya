// Экран «Правила»: показывает слова из rules-text.ts, длинные части свёрнуты. Здесь же
// возвращают подсказки первой партии.

import { LADDERS, NUMBERS } from '../data/numbers.ts';
import { OPTIONS } from '../data/options.ts';
import { TABLES } from '../data/tables.ts';
import type { Hints } from '../hints.ts';
import { button, el } from './dom.ts';
import { rulesText, type RulesSection } from './rules-text.ts';

function body({ lines, rows }: RulesSection): HTMLElement[] {
  const table = rows ? [el('table', 'acts',
    el('thead', '', el('tr', '', el('th', '', 'Действие'), el('th', '', 'Что даёт'))),
    el('tbody', '', ...rows.map(([name, price, gives]) => el('tr', '',
      el('td', '', el('b', '', name), el('span', 'small', price)), el('td', '', gives)))))] : [];
  return [...table, ...lines.map((line) => el('p', '', line))];
}

export function rulesScreen(hints: Hints, onBack: () => void): HTMLElement {
  const sections = rulesText(NUMBERS, LADDERS, TABLES, OPTIONS).map((section) => {
    const node = section.folded
      ? el('details', 'rules-part', el('summary', '', section.title), ...body(section))
      : el('section', 'rules-part', el('h2', '', section.title), ...body(section));
    node.id = `rules-${section.id}`;
    return node;
  });

  const again = el('div', 'actions');
  if (hints.restorable()) {
    again.append(button('hintsBack', 'Вернуть подсказки', 'plain', () => {
      hints.restore();
      const done = el('p', 'question', 'Подсказки вернулись: появятся в партии');
      done.setAttribute('role', 'status');
      again.textContent = '';
      again.append(done);
    }));
  }

  return el('section', 'screen rules',
    el('h1', 'heading', 'Правила'),
    ...sections,
    again,
    el('div', 'bar', el('div', 'bar-buttons', button('back', 'Назад', 'main', onBack))),
  );
}
