// Окна договора поверх поля: кому переселить или переслать дело и что ответить соседу,
// который просит сам. Нажатие «Переселить» — уже согласие на названную цену.

import type { Habit } from '../data/habits.ts';
import { TABLES } from '../data/tables.ts';
import { answerNeighbour, ME, myConsentAsk, playOn, type Party } from '../party.ts';
import { act } from '../rules/game.ts';
import { extraFee, specialCost } from '../rules/moves.ts';
import { district, findCase, isSmezhnik } from '../rules/state.ts';
import type { Case, Game, Move } from '../rules/types.ts';
import { bargain } from './bargain.ts';
import { habitChips } from './case.ts';
import { button, el } from './dom.ts';
import { conditions, moveOffers, moveTerms, neighbourWord, noteMeans, planBonus, sendOffers, type Offer } from './offers.ts';
import { feeTerm, specialsLine } from './order-words.ts';
import { caseFacts, late, term, type Sheet } from './sheet.ts';
import { byGender, chief, count, place, side, signed } from './words.ts';

export type Deal = 'move' | 'send';

export const DEAL_TEXTS: Readonly<Record<Deal, { title: string; button: string }>> = {
  move: { title: 'Переселение', button: 'Переселить' },
  send: { title: 'Переслать по принадлежности', button: 'Переслать' },
};

const sendWords = (g: Game): string => (extraFee(g) ? `Баллов вам не даст, а ${signed(-extraFee(g))} за приказ возьмёт` : 'Баллов вам не даст');

export const dealMove =(deal: Deal, id: number, to: number, noted: boolean): Move =>
  (deal === 'move' && noted ? { kind: deal, case: id, to, note: true } : { kind: deal, case: id, to });

// Дело ушло к соседу; before — партия до просьбы.
export interface Done { deal: Deal; case: number; to: number; before: Game }

export interface DealDoes {
  become(next: Game): void;                 // партия изменилась
  closed(done: Done | null): void;          // null — передумали
  replied(words: string): void;             // соседу ответили
  title(): void;
}

export interface DealWindow {
  open(deal: Deal, id: number): void;
  resume(): void;                           // сосед ждёт ответа — показать вопрос
}

export function dealWindow(party: Party, sheet: Sheet, does: DealDoes): DealWindow {
  const caseLine = (c: Case, plan: Habit | null = null): HTMLElement =>
    el('p', 'case-line', ...caseFacts(party.game, c), habitChips(c, district(party.game, ME).bans, plan));

  function whereFrom(g: Game, seat: number, id: number): string {
    const { zone } = findCase(g, seat, id)!;
    return zone === null ? 'со своего участка' :`из зоны «${TABLES[g.players].zones[zone]!}»`;
  }

  // ── Кому ──

  function close(done: Done | null): void {
    sheet.close();
    does.closed(done);
  }

  function offerRow(deal: Deal, c: Case, offer: Offer): HTMLElement {
    const { to, here, lines, fee, why, note } = offer, g = party.game, at = side(g, ME, to), automat = isSmezhnik(g, to);
    const give = (noted: boolean) => () => {
      // Сосед-бот отвечает сразу: цена уже названа на кнопке.
      does.become(playOn(act(g, dealMove(deal, c.id, to, noted)), party.styles));
      close({ deal, case: c.id, to, before: g });
    };
    const about = [el('p', '', el('b', '', chief(to, g)), ...(automat ? [] : [` — ${place(to, g)}`]), ' ', el('span', 'side', at)),
      ...[here, ...lines].map((line) => el('p', '', line))];
    if (note) {
      return el('li', 'offer', ...about, bargain(conditions(offer).map((one) => ({ ...one, id: `${one.note ? 'note' : 'to'}-${to}`, run: give(one.note) })), late),
        ...(note.why === null ? [el('p', 'small', noteMeans(g, to))] : []));
    }
    const node = button(`to-${to}`, `${DEAL_TEXTS[deal].button}${fee && !why ? ' · −1 печать' : ''}`, 'main', give(false));
    if (why) {
      node.className = 'plain';
      node.disabled = true;
      node.append(' ', el('span', 'button-note', why));
    } else late(node);
    return el('li', 'offer', ...about, node);
  }

  function open(deal: Deal, id: number): void {
    const g = party.game, c = findCase(g, ME, id)!.case;
    const offers = deal === 'move' ? moveOffers(party, c) : sendOffers(g, c);
    const { streak } = district(g, ME), { actions, clean } = g.turn!;
    const list = el('ul', 'offers', ...offers.map((offer) => offerRow(deal, c, offer)));
    list.id = 'offers';
    sheet.show(deal, DEAL_TEXTS[deal].title, () => close(null),
      // Переселённый план выполняет, пересланный — нет.
      caseLine(c, deal === 'move' ? district(g, ME).plan : null), ...(deal === 'move' ? moveGain(g, c, offers.some(({ note }) => note?.why === null)) :[el('p', '', `${sendWords(g)}: дело уйдёт на участок, где зверь «лишний»`)]),
      list,
      el('div', 'bar',
        el('p', 'small', `Стоит действий — ${specialCost(g, deal)}, осталось — ${actions}. ${specialsLine(g)}`
          + (clean && streak ? ` Ваша серия вымпелов прервётся: подряд — ${streak}.` : '')),
        el('div', 'bar-buttons', button('notNow', 'Не сейчас', 'plain', () => close(null)))));
    sheet.hold();
  }

  function moveGain(g: Game, c: Case, noted: boolean): HTMLElement[] {
    const { now, contract, later } = moveTerms(g, ME, c);
    const plan = planBonus(g, c);
    const terms = el('ul', 'terms', term('Вам за дело, сразу', now), ...(noted ? [term('…а под расписку', moveTerms(g, ME, c, true).now)] : []), ...(plan ? [term('Личный план выполнен', plan)] : []), ...feeTerm(extraFee(g)).map((t) => term(t.label, t.amount)), term(`Договор № ${contract}, в годовом отчёте ещё`, later));
    terms.id = 'dealTerms';
    return [terms];
  }

  // ── Просят меня ──

  function resume(): void {
    const g = party.game, ask = myConsentAsk(g);
    if (!ask) return;
    const { from } = ask, c = findCase(g, from, ask.case)!.case;
    const who = chief(from, g), rival = district(g, from), me = district(g, ME);
    const { hostGain, maxSeals, suitGain } = g.rules.numbers, { notes } = g.rules.options, noted = ask.note === true;
    const { now: full, contract, later } = moveTerms(g, from, c, noted), extra = extraFee(g), now = full - extra; // и у соседа особое бывает вторым
    const reply = (id: string, label: string, answer: 'accept' | 'fee' | 'refuse', className: string) =>
      late(button(id, label, className, () => {
        const next = answerNeighbour(party, answer);
        const paid = next.log.slice(g.log.length).some((e) => e.kind === 'moved');
        does.become(next);
        sheet.close();
        does.replied(answer === 'refuse' ? 'Вы отказали. ' : paid ? 'Зверь поселился у вас. ' : `${who}: печати не будет, сделки нет. `);
      }));
    const terms = el('ul', 'terms',
      term('Вам', hostGain), term(`${who}, сразу`, now), term(`${who}, договор № ${contract}, в годовом отчёте ещё`, later));
    terms.id = 'dealTerms';
    const answers = el('div', 'answers',
      reply('refuseIt', 'Отказать', 'refuse', 'plain'), reply('feeIt', notes ? 'За печать' : 'Принять за печать', 'fee', 'plain'),
      reply('acceptIt', noted ? 'Под расписку' : 'Принять', 'accept', 'main'));
    const seal = noted ? `За печать — она вместо подписи, а соседу сразу ${signed(moveTerms(g, from, c).now - extra)}. Сосед вправе не дать: тогда сделки нет`
      : 'За печать — вам ещё и она, но сосед вправе не дать: тогда сделки нет';
    sheet.show('consent', 'Просьба соседа', does.title,
      el('p', '', el('b', '', who), ` — ${place(from, g)} `, el('span', 'side', side(g, ME, from)),
        ` просит принять зверя ${whereFrom(g, from, c.id)}${noted ? ' — под расписку' : ''}`),
      caseLine(c),
      // Верить ли — решают по этому: на низком экране оно выше сгиба.
      ...(noted ? [el('p', 'rule', `Расписка: в свой следующий ход ${who} ${byGender(from, g, 'должен', 'должна')} подпись на вашем деле; не поставит — вам ${signed(suitGain)}`)] : []),
      ...(notes ? [el('p', '', neighbourWord(g, from))] : []),
      el('p', '', 'У вас законен: поселится жильцом, без дела'), terms,
      el('p', '', `Сейчас у соседа: договоров — ${rival.contracts}, печатей — ${rival.seals}, баллов — ${count(rival.points)}`),
      el('p', 'small', !rival.seals ? 'Попросите печать — сделки не будет: у соседа её нет'
        : `${seal}${me.seals < maxSeals ? '' : `. Печатей у вас ${me.seals}, больше не хранят: ещё одна пропадёт`}`),
      el('div', 'bar', ...sheet.hint(...(noted ? ['note', 'consent'] as const : ['consent'] as const)), answers));
  }

  return { open, resume };
}
