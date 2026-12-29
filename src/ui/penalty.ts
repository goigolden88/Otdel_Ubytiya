// Окно «Взыскание»: слова не сдержал сам игрок. Иск уже в партии и записан — окно только
// рассказывает, поэтому после перезагрузки второй раз не откроется и ничего не отнимет.

import type { Penalty } from './debt.ts';
import { button, el } from './dom.ts';
import { total } from './outcome.ts';
import { late, term, type Sheet } from './sheet.ts';
import { signed } from './words.ts';

export function penaltyWindow(sheet: Sheet, { what, card, terms, changes }: Penalty, closed: () => void): void {
  const close = (): void => {
    sheet.close();
    closed();
  };
  const verdict = el('div', 'verdict', el('h3', '', card.title), el('p', '', `«${card.text}»`));
  verdict.id = 'verdict';
  const sum = el('b', 'gain', signed(total(terms)));
  sum.id = 'windowTotal';
  const list = el('ul', 'terms', ...terms.map((t) => term(t.label, t.amount)), el('li', 'term total', el('span', '', 'Итого'), sum));
  list.id = 'windowTerms';
  const rest = el('ul', 'losses', ...changes.map((line) => el('li', '', line)));
  rest.id = 'windowChanges';
  sheet.show('penalty', 'Взыскание', close, el('p', '', what), verdict, list, rest,
    el('div', 'bar', el('div', 'bar-buttons', late(button('closeWindow', 'К участку', 'main', close)))));
  sheet.hold();
}
