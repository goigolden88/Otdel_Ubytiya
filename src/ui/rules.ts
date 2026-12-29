// Экран «Правила»: показывает слова из rules-text.ts, длинные части свёрнуты. Здесь же
// возвращают подсказки первой партии и зовут или отпускают советчика.

import { LADDERS, NUMBERS } from '../data/numbers.ts';
import { OPTIONS, type Options } from '../data/options.ts';
import { TABLES } from '../data/tables.ts';
import type { AdviceMemory } from '../advice.ts';
import type { Hints } from '../hints.ts';
import { button, el } from './dom.ts';
import { itemPicture } from './map/items.ts';
import { rulesText, type RulesSection } from './rules-text.ts';

function body({ lines, rows, items }: RulesSection): HTMLElement[] {
  const things = items ? [el('ul', 'map-items', ...items.map(([picture, name, means]) => {
    const node = el('li', '');
    node.append(itemPicture(picture), el('span', '', el('b', '', name), ` — ${means}`));
    return node;
  }))] : [];
  const table = rows ? [el('table', 'acts',
    el('thead', '', el('tr', '', el('th', '', 'Действие'), el('th', '', 'Что даёт'))),
    el('tbody', '', ...rows.map(([name, price, gives]) => el('tr', '',
      el('td', '', el('b', '', name), el('span', 'small', price)), el('td', '', gives)))))] : [];
  return [...things, ...table, ...lines.map((line) => el('p', '', line))];
}

function adviserSwitch(advice: AdviceMemory): HTMLElement {
  const node = button('adviserSwitch', '', 'plain', () => { advice.choose(!advice.on()); write(); });
  const write = (): void => { node.textContent = advice.on() ? 'Играть без советчика' : 'Играть с советчиком'; };
  write();
  return node;
}

// open — раздел, ради которого открыли: он развёрнут. options — ответы развилок, с которыми
// начинают партии здесь: их может менять адрес (main.ts).
export function rulesScreen(hints: Hints, onBack: () => void, advice: AdviceMemory | null = null, open: string | null = null, options: Partial<Options> = {}): HTMLElement {
  const sections = rulesText(NUMBERS, LADDERS, TABLES, { ...OPTIONS, ...options }).map((section) => {
    const node = section.folded
      ? el('details', 'rules-part', el('summary', '', section.title), ...body(section))
      : el('section', 'rules-part', el('h2', '', section.title), ...body(section));
    node.id = `rules-${section.id}`;
    if (section.id === open) node.setAttribute('open', '');
    return node;
  });

  const again = el('div', 'actions');
  if (advice) again.append(adviserSwitch(advice), el('p', 'small', 'Советчик может и сам сходить за вас: «Смотреть» — на листе под картой в ваш ход, «Играть самому» возвращает ход вам.'));
  if (hints.restorable()) {
    again.append(button('hintsBack', 'Вернуть подсказки', 'plain', () => {
      hints.restore();
      const done = el('p', 'question', 'Подсказки вернулись: появятся в партии');
      done.setAttribute('role', 'status');
      document.getElementById('hintsBack')!.remove();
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
