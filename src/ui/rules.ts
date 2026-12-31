// Экран «Правила»: показывает слова из rules-text.ts, длинные части свёрнуты. Здесь же
// возвращают подсказки первой партии, зовут или отпускают советчика, включают подсказки под мышью.

import { LADDERS, NUMBERS } from '../data/numbers.ts';
import { OPTIONS, type Options } from '../data/options.ts';
import { TABLES } from '../data/tables.ts';
import type { AdviceMemory } from '../advice.ts';
import type { Hints } from '../hints.ts';
import type { TipsMemory } from '../tips.ts';
import { button, el } from './dom.ts';
import { itemPicture } from './map/items.ts';
import { rulesText, type RulesSection } from './rules-text.ts';

function body({ lead, steps, pairs, lines, head = ['Действие', 'Что даёт'], rows, items }: RulesSection): HTMLElement[] {
  const bold = (tag: 'li' | 'p') => ([title, words]: readonly [string, string]) => el(tag, '', el('b', '', title), ` ${words}`);
  const things = items ? [el('ul', 'map-items', ...items.map(([picture, name, means]) => {
    const node = el('li', '');
    node.append(itemPicture(picture), el('span', '', el('b', '', name), ` — ${means}`));
    return node;
  }))] : [];
  const table = rows ? [el('table', 'acts',
    el('thead', '', el('tr', '', ...head.map((words) => el('th', '', words)))),
    el('tbody', '', ...rows.map(([name, note, gives]) => el('tr', '',
      el('td', '', el('b', '', name), el('span', 'small', note)), el('td', '', gives)))))] : [];
  return [...(lead ? [el('p', 'rules-lead', lead)] : []), ...(steps ? [el('ol', 'rules-steps', ...steps.map(bold('li')))] : []),
    ...(pairs ?? []).map(bold('p')), ...things, ...table, ...lines.map((line) => el('p', '', line))];
}

// Кнопка-выключатель: на ней — то, что случится, если нажать.
function toggle(id: string, memory: { on(): boolean; choose(on: boolean): void }, off: string, on: string): HTMLElement {
  const node = button(id, '', 'plain', () => { memory.choose(!memory.on()); write(); });
  const write = (): void => { node.textContent = memory.on() ? off : on; };
  write();
  return node;
}

// open — раздел, ради которого открыли: он развёрнут. options — ответы развилок начатой партии;
// её нет — с какими начнут новую.
export function rulesScreen(hints: Hints, onBack: () => void, advice: AdviceMemory | null = null, open: string | null = null, options: Options = OPTIONS, tips: TipsMemory | null = null): HTMLElement {
  const sections = rulesText(NUMBERS, LADDERS, TABLES, options).map((section) => {
    const node = section.folded
      ? el('details', 'rules-part', el('summary', '', section.title), ...body(section))
      : el('section', 'rules-part', el('h2', '', section.title), ...body(section));
    node.id = `rules-${section.id}`;
    if (section.id === open) node.setAttribute('open', '');
    return node;
  });

  const again = el('div', 'actions');
  if (advice) again.append(toggle('adviserSwitch', advice, 'Играть без советчика', 'Играть с советчиком'), el('p', 'small', 'Советчик может и сам сходить за вас: «Смотреть» — на листе под картой в ваш ход, «Играть самому» возвращает ход вам.'));
  if (tips) again.append(toggle('tipsSwitch', tips, 'Убрать подсказки под мышью', 'Включить подсказки под мышью'));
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
