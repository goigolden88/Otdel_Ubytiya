// Окна договора поверх поля: кому переселить или переслать дело и что ответить соседу,
// который просит сам. Нажатие «Переселить» — уже согласие на названную цену.

import type { Habit } from '../data/habits.ts';
import { TABLES } from '../data/tables.ts';
import { ME, myConsentAsk, type After, type Party } from '../party.ts';
import type { RoomMove } from '../room/protocol.ts';
import { extraFee, specialCost } from '../rules/moves.ts';
import { district, findCase, isSmezhnik } from '../rules/state.ts';
import type { Case, Favour, Game, Move } from '../rules/types.ts';
import { bargain } from './bargain.ts';
import { habitChips } from './case.ts';
import { button, el } from './dom.ts';
import { conditions, keepsSeal, moveOffers, moveTerms, neighbourWord, planBonus, sendOffers, tripTerms, wayMeans, type Offer, type Way } from './offers.ts';
import { feeTerm, named, specialsLine } from './order-words.ts';
import { withPictures } from './orders.ts';
import { caseFacts, late, term, type Sheet } from './sheet.ts';
import { byGender, chief, count, place, side, signed, signsWords } from './words.ts';

export type Deal = 'move' | 'send';

export const DEAL_TEXTS: Readonly<Record<Deal, { title: string; button: string }>> = {
  move: { title: 'Переселение', button: 'Переселить' },
  send: { title: 'Переслать по принадлежности', button: 'Переслать' },
};

const sendWords = (g: Game): string => (extraFee(g) ? `Баллов вам не даст, а ${signed(-extraFee(g))} за приказ возьмёт` : 'Баллов вам не даст');

export const dealMove = (deal: Deal, id: number, to: number, way: Way): Move =>
  (deal === 'send' || way === 'usual' ? { kind: deal, case: id, to }
    : way === 'note' ? { kind: deal, case: id, to, note: true } : { kind: 'play', order: 'candy', case: id, to });

// Дело ушло к соседу; before — партия до просьбы.
export interface Done { deal: Deal; case: number; to: number; before: Game }

export interface DealDoes {
  // Мой ответ; then — когда он сделан: на одном телефоне сразу, в комнате — как ответит сервер.
  go(move: RoomMove, after: After, then: () => void): void;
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
    const { to, here, lines, fee, why } = offer, g = party.game, at = side(g, ME, to), automat = isSmezhnik(g, to), ways = conditions(offer);
    const give = (way: Way) => () => {
      // Сосед-бот отвечает сразу: цена уже названа на кнопке.
      does.go(dealMove(deal, c.id, to, way), 'reply', () => close({ deal, case: c.id, to, before: g }));
    };
    const about = [el('p', '', el('b', '', chief(to, g)), ...(automat ? [] : [` — ${place(to, g)}`]), ' ', el('span', 'side', at)),
      ...[here, ...lines].map((line) => el('p', '', line))];
    if (ways.length) {
      return el('li', 'offer', ...about, bargain(ways.map((one) => ({ ...one, id: `${one.way === 'usual' ? 'to' : one.way}-${to}`, run: give(one.way) })), late),
        ...wayMeans(g, offer).map((line) => el('p', 'small', line)));
    }
    const node = button(`to-${to}`, `${DEAL_TEXTS[deal].button}${fee && !why ? ' · −1 печать' : ''}`, 'main', give('usual'));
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
      caseLine(c, deal === 'move' ? district(g, ME).plan : null), ...(deal === 'move' ? moveGain(g, c, offers) :[el('p', '', `${sendWords(g)}: дело уйдёт на участок, где зверь «лишний»`)]),
      list,
      el('div', 'bar',
        el('p', 'small', `Стоит действий — ${specialCost(g, deal)}, осталось — ${actions}. ${specialsLine(g)}`
          + (clean && streak ? ` Ваша серия вымпелов прервётся: подряд — ${streak}.` : '')),
        el('div', 'bar-buttons', button('notNow', 'Не сейчас', 'plain', () => close(null)))));
    sheet.hold();
  }

  function moveGain(g: Game, c: Case, offers: readonly Offer[]): HTMLElement[] {
    const { now, contract, later } = moveTerms(g, ME, c);
    const plan = planBonus(g, c), can = (way: 'note' | 'candy') => offers.some((one) => one[way]?.why === null);
    const terms = el('ul', 'terms', term('Вам за дело, сразу', now), ...(can('note') ? [term('…а под расписку', moveTerms(g, ME, c, 'note').now)] : []),
      ...(can('candy') ? [term('…а с конфетами', moveTerms(g, ME, c, 'candy').now)] : []), ...(plan ? [term('Личный план выполнен', plan)] : []), ...feeTerm(extraFee(g)).map((t) => term(t.label, t.amount)), term(`Договор № ${contract}, в годовом отчёте ещё`, later));
    terms.id = 'dealTerms';
    return [terms];
  }

  // ── Просят меня ──

  function resume(): void {
    const g = party.game, ask = myConsentAsk(g);
    if (!ask) return;
    if (ask.from === ME) return askedSeal(g, ask.case);
    if (ask.order) return favour(g, ask.from, ask.case, ask.order);
    const { from } = ask, c = findCase(g, from, ask.case)!.case;
    const who = chief(from, g), rival = district(g, from), me = district(g, ME);
    const { hostGain, maxSeals, suitGain } = g.rules.numbers, { notes } = g.rules.options, noted = ask.note === true;
    const { now: full, contract, later } = moveTerms(g, from, c, noted ? 'note' : 'usual'), extra = extraFee(g), now = full - extra; // и у соседа особое бывает вторым
    const reply = (id: string, label: string, answer: 'accept' | 'fee' | 'refuse', className: string) =>
      late(button(id, label, className, () => does.go({ kind: 'consent', answer }, 'stop', () => {
        const paid = party.game.log.slice(g.log.length).some((e) => e.kind === 'moved');
        sheet.close();
        does.replied(answer === 'refuse' ? 'Вы отказали. ' : paid ? 'Зверь поселился у вас. ' : `${who}: печати не будет, сделки нет. `);
      })));
    const terms = el('ul', 'terms',
      term('Вам', hostGain), term(`${who}, сразу`, now), term(`${who}, договор № ${contract}, в годовом отчёте ещё`, later));
    terms.id = 'dealTerms';
    const answers = el('div', 'answers',
      reply('refuseIt', 'Отказать', 'refuse', 'plain'), reply('feeIt', notes ? 'За печать' : 'Принять за печать', 'fee', 'plain'),
      reply('acceptIt', noted ? 'Под расписку' : 'Принять', 'accept', 'main'));
    // Человеку без печати о ней и не напишешь: сервер такой ответ не примет.
    if (party.link && !rival.seals) (answers.children[1] as HTMLButtonElement).hidden = true;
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
      el('p', 'small', !rival.seals ? party.link ? 'Печати у соседа нет: попросить её не получится' : 'Попросите печать — сделки не будет: у соседа её нет'
        : `${seal}${me.seals < maxSeals ? '' : `. Печатей у вас ${me.seals}, больше не хранят: ещё одна пропадёт`}`),
      el('div', 'bar', ...sheet.hint(...(noted ? ['note', 'consent'] as const : ['consent'] as const)), answers));
  }

  // Сосед-человек согласен, но за печать: дать её или нет — решать мне. Закрыть нечем: пока не отвечу,
  // стоит вся комната.
  function askedSeal(g: Game, id: number): void {
    const { case: c } = findCase(g, ME, id)!, { seals } = district(g, ME), { now } = moveTerms(g, ME, c);
    const host = g.players === 2 ? 1 - ME : null; // кого просили, по вопросу не видно: за столом двое — ясно
    const reply = (id_: string, label: string, pay: boolean, className: string) => late(button(id_, label, className, () => does.go({ kind: 'pay', pay }, 'stop', () => {
      sheet.close();
      does.replied(pay ? '' : 'Печать осталась у вас, сделки нет. ');
    })));
    sheet.show('pay', 'За печать — согласны?', does.title,
      el('p', '', `${host === null ? 'Сосед' : chief(host, g)} примет зверя, но хочет вашу печать`), caseLine(c),
      el('p', '', 'Отдадите — дело уйдёт, вам сразу ', el('b', 'gain', signed(now + planBonus(g, c) - extraFee(g))), '. Нет — зверь остаётся, а просить в этом ходу больше нельзя'),
      el('p', 'small', `Печатей у вас — ${seals}`),
      el('div', 'bar', el('div', 'answers two', reply('keepSeal', 'Не давать', false, 'plain'), reply('giveSeal', 'Отдать печать', true, 'main'))));
  }

  // Просят приказом: условия — его, поэтому ответов два, без «За печать».
  function favour(g: Game, from: number, id: number, order: Favour): void {
    const c = findCase(g, from, id)!.case, who = chief(from, g), rival = district(g, from), trip = order === 'trip', { seals } = district(g, ME);
    const { hostGain, suitGain } = g.rules.numbers, must = byGender(from, g, 'он должен', 'она должна');
    const reply = (id_: string, label: string, answer: 'accept' | 'refuse', className: string) => late(button(id_, label, className, () => does.go({ kind: 'consent', answer }, 'stop', () => {
      const sealed = party.game.log.slice(g.log.length).some((e) => e.kind === 'seals' && e.seat === ME && e.why === 'order');
      sheet.close();
      does.replied(answer === 'refuse' ? 'Вы отказали. ' : trip ? `Подпись поставлена. ${who} ${byGender(from, g, 'должен', 'должна')} вам подпись. ` : `Зверь поселился у вас${sealed ? ', печать — вам' : ''}. `);
    })));
    const terms = (...list: HTMLElement[]) => {
      const node = el('ul', 'terms', ...list);
      node.id = 'dealTerms';
      return node;
    };
    const signing = (): HTMLElement[] => {
      const { after, gain } = tripTerms(g, from, c);
      return [
        el('p', 'rule', `Поставите подпись сейчас — ${must} вам подпись: в свой следующий ход, на вашем деле. Не поставит — вам ${signed(suitGain)}`),
        el('p', '', neighbourWord(g, from)),
        gain === null ? el('p', '', `Подписей было ${signsWords(c)}, станет ${signsWords(after)}: дело ещё открыто`) : terms(term(`${who}: подпись последняя, сразу`, gain)),
        el('p', 'small', 'Ни действия, ни печати это вам не стоит'),
      ];
    };
    const hosting = (): HTMLElement[] => {
      const { now, contract, later } = moveTerms(g, from, c, 'candy');
      return [
        el('p', 'rule', `Вам ${signed(hostGain)} и печать${keepsSeal(g, ME) ? '' : `. Печатей у вас ${seals}, больше не хранят: эта пропадёт`}`),
        el('p', '', 'У вас законен: поселится жильцом, без дела'),
        terms(term('Вам', hostGain), term(`${who}, сразу`, now), term(`${who}, договор № ${contract}, в годовом отчёте ещё`, later)),
      ];
    };
    const { zone } = findCase(g, from, id)!;
    const what = trip ? `просит подписать дело ${zone === null ? 'своего участка' : whereFrom(g, from, id)}` : `просит принять зверя ${whereFrom(g, from, id)}`;
    sheet.show('consent', 'Просьба соседа', does.title,
      el('p', '', el('b', '', who), ` — ${place(from, g)} `, el('span', 'side', side(g, ME, from)), ` ${what} — приказом `, ...withPictures(named(order))),
      caseLine(c), ...(trip ? signing() : hosting()),
      el('p', '', `Сейчас у соседа: договоров — ${rival.contracts}, печатей — ${rival.seals}, баллов — ${count(rival.points)}`),
      el('div', 'bar', el('div', 'answers two', reply('refuseIt', 'Отказать', 'refuse', 'plain'), reply('acceptIt', 'Принять', 'accept', 'main'))));
  }

  return { open, resume };
}
