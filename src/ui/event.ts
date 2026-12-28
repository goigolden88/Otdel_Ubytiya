// Окно карты квартала: перед ходами — само, потом — по кнопке на поле до конца квартала.
// Рисковая карта сначала вопрос (risk.ts), а здесь её только перечитывают.

import type { Party } from '../party.ts';
import { checkList } from './check.ts';
import { checkRows } from './checks.ts';
import { button, el } from './dom.ts';
import { opening } from './log.ts';
import { quarterCard } from './quarter.ts';
import { late, type Sheet } from './sheet.ts';
import { youAre } from './words.ts';

export interface EventWindow {
  open(): void;                             // карта нового квартала
  reread(): void;
}

export function eventWindow(party: Party, sheet: Sheet, does: { closed(): void; title(): void }): EventWindow {
  // first — карту открывают впервые: участки сверки встают по одному.
  function show(back: () => void, first: boolean): void {
    const g = party.game, card = quarterCard(g)!, checked = checkRows(g, opening(g));
    const rule = el('p', 'rule', card.rule);
    rule.id = 'cardRule';
    const details = el('ul', 'losses', ...card.details.map((line) => el('li', '', line)));
    details.id = 'cardDetails';
    sheet.show('card', card.title, back,
      el('p', 'small', `Квартал ${g.quarter} из ${g.rules.quarters}`),
      ...(first && g.quarter === 1 ? [el('p', 'you-are', youAre(g))] : []),
      el('p', 'card-text', card.text),
      el('h3', '', 'Что меняется'), rule,
      ...(checked.length ? [el('h3', '', 'Проверка — по участкам'), checkList(checked, g, first)] : card.details.length ? [details] : []),
      el('div', 'bar', el('div', 'bar-buttons', late(button('closeCard', 'К участку', 'main', close)))));
  }

  function close(): void {
    sheet.close();
    does.closed();
  }

  return {
    // Непрочитанная карта ждёт, как вопрос: «Назад» ведёт на титул.
    open: () => show(does.title, true),
    reread() {
      show(close, false);
      sheet.hold();
    },
  };
}
