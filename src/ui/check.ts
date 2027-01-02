// Окна приписок поверх поля: приписать, пожаловаться, карта проверки и вопрос о печати,
// когда проверяют меня. Бросок решён и записан до того, как кубик остановился на экране.

import { DOOR_RULES } from '../data/folders.ts';
import { ME, myAuditAsk, mySafeAsk, type After, type Party } from '../party.ts';
import type { RoomMove } from '../room/protocol.ts';
import { rollFrom } from '../rules/game.ts';
import { extraFee, specialCost } from '../rules/moves.ts';
import { district } from '../rules/state.ts';
import type { Game, Move } from '../rules/types.ts';
import { checkRows, complaintOffers, complaintRules, defence, folderOffers, verdict, type CheckRow, type ComplaintOffer } from './checks.ts';
import { dieFace, dieRoller } from './die.ts';
import { button, el } from './dom.ts';
import { opening } from './log.ts';
import { specialsLine } from './order-words.ts';
import { rollWords } from './outcome.ts';
import { quarterCard } from './quarter.ts';
import { late, term, type Sheet } from './sheet.ts';
import { chief, count, place, signed, type Seating } from './words.ts';

export interface CheckDoes {
  go(move: RoomMove, after: After, then: () => void): void; // мой ответ; then — когда он сделан
  closed(points: number | null, words: string): void; // окно закрыто; null — передумали
  replied(words: string): void;             // проверяющему ответили
  title(): void;
}

export type Paperwork = Extract<Move, { kind: 'folder' | 'door' | 'complaint' }>;

export interface CheckWindow {
  folder(): void;
  complaint(seat?: number): void;          // seat — на кого: участок выбрали на карте
  make(move: Paperwork): void;              // сразу, без окна выбора: что за ход, уже показано
  resume(): void;                           // партия ждёт моего ответа о печати
}

// ── Части окон, общие с картой квартала ──

const recordList = (id: string, records: readonly string[]): HTMLElement[] => {
  if (!records.length) return [];
  const node = el('ul', 'records', ...records.map((text) => el('li', '', text)));
  node.id = id;
  return [node];
};

// Участки проверяют по одному: appear — строки встают друг за другом.
export function checkList(rows: readonly CheckRow[], g: Seating, appear: boolean): HTMLElement {
  const node = el('ul', appear ? 'checks appear' : 'checks', ...rows.map(({ seat, die, roll, result, left, amount }, i) => {
    const row = el('li', 'check', dieFace(die), el('div', '',
      el('p', '', el('b', '', chief(seat, g)), ` — ${place(seat, g)}. `, el('b', '', result),
        ...(amount ? [' ', el('b', 'gain', signed(amount))] : [])),
      el('p', 'small', roll), el('p', 'small', left)));
    row.style.setProperty('--row', String(i));
    return row;
  }));
  node.id = 'checks';
  return node;
}

// ── Окна ──

export function checkWindow(screen: HTMLElement, party: Party, sheet: Sheet, does: CheckDoes): CheckWindow {
  const spin = dieRoller(screen, sheet);

  function close(points: number | null, words = ''): void {
    sheet.close();
    does.closed(points, words);
  }
  const notNow = () => button('notNow', 'Не сейчас', 'plain', () => close(null));

  // Нельзя — кнопка говорит почему.
  function choice(id: string, label: string, why: string | null, note: string, onClick: () => void): HTMLButtonElement {
    const node = button(id, label, why ? 'plain' : 'main', onClick);
    if (why ?? note) node.append(' ', el('span', 'button-note', why ?? note));
    if (why) node.disabled = true;
    else late(node);
    return node;
  }

  // ── Приписать ──

  function write(move: Exclude<Paperwork, { kind: 'complaint' }>): void {
    does.go(move, 'stop', () =>
      close(0, move.kind === 'folder' ? 'Папка — в отчёте. ' : move.folder ? 'Дверь закрыта, папка — в сейфе. ' : 'Дверь закрыта, за ней пусто. '));
  }

  function folder(): void {
    const g = party.game, { streak } = district(g, ME), { actions, clean } = g.turn!;
    const { adds, now, report, safe, empty } = folderOffers(g);
    const terms = el('ul', 'terms', term('Эта папка в годовом отчёте прибавит', adds), term('Все ваши папки сейчас стоят', now));
    terms.id = 'folderTerms';
    const open = el('li', 'offer',
      el('h3', '', 'В отчёт'), el('p', '', 'Даром, но на виду у всех.'),
      el('p', 'record', report.record), el('p', '', report.odds), el('p', '', report.loss),
      choice('toReport', 'В отчёт', report.why, '', () => write({ kind: 'folder' })));
    const door = el('li', 'offer',
      el('h3', '', 'Закрыть дверь'), el('p', '', `Действий — ${specialCost(g, 'door')}, осталось — ${actions}.`),
      ...DOOR_RULES.map((rule) => el('p', 'rule', rule)),
      el('p', 'record', safe.record), el('p', '', safe.loss),
      choice('toSafe', 'Папка в сейф', safe.why, '', () => write({ kind: 'door', folder: true })),
      el('p', '', `Баллов дверь впустую не даёт. ${empty.loss}`),
      choice('toNothing', 'Ничего — пусть гадают', empty.why, '', () => write({ kind: 'door', folder: false })));
    const offers = el('ul', 'offers', open, door);
    offers.id = 'folderOffers';
    sheet.show('folder', 'Приписать', () => close(null), terms, offers,
      el('div', 'bar',
        el('p', 'small', `${specialsLine(g)}${clean && streak ? ` Ваша серия вымпелов прервётся: подряд — ${streak}.` : ''}`),
        el('div', 'bar-buttons', notNow())));
    sheet.hold();
  }

  // ── Кляуза ──

  function complain(target: number, safe: boolean): void {
    // Хозяин папок отвечает о своей печати раньше, чем покажут кубик: человека в комнате ждут.
    does.go({ kind: 'complaint', target, safe }, 'reply', () => {
      sheet.hold();
      spin(() => (mySafeAsk(party.game) ? safeSeal() : tell()));
    });
  }

  function rival(g: Game, { seat, folders, report, safe }: ComplaintOffer): HTMLElement {
    const node = (id: string, label: string, isSafe: boolean, { why, chance }: { why: string | null; chance: string }) =>
      choice(`${id}-${seat}`, label, why, chance, () => complain(seat, isSafe));
    const onReport = node('onReport', 'На отчёт', false, report);
    if (!folders) onReport.className = 'plain'; // можно, но звать туда незачем
    return el('li', 'offer',
      el('p', '', el('b', '', chief(seat, g)), ` — ${place(seat, g)}`),
      el('p', '', report.words), ...(safe.words ? [el('p', '', safe.words)] : []),
      el('div', 'pair', onReport, node('onSafe', 'На сейф', true, safe)));
  }

  function complaint(seat?: number): void {
    const g = party.game;
    const list = el('ul', 'offers', ...complaintOffers(g).filter((offer) => seat === undefined || offer.seat === seat).map((offer) => rival(g, offer)));
    list.id = 'complaintOffers';
    sheet.show('complaint', 'Кляуза', () => close(null),
      ...complaintRules(g).map((rule) => el('p', '', rule)), list,
      el('div', 'bar',
        el('p', 'small', `Стоит действий — ${specialCost(g, 'complaint')}, осталось — ${g.turn!.actions}. ${specialsLine(g)} Вымпелу кляуза не мешает.`),
        el('div', 'bar-buttons', notNow())));
    sheet.hold();
  }

  function safeSeal(): void {
    const g = party.game, { die, cost, target } = mySafeAsk(g)!;
    const { safeGain, safeSorry } = g.rules.numbers, extra = extraFee(g), miss = signed(-g.rules.numbers.complaintFee - extra);
    const answer = (use: boolean) => () => does.go({ kind: 'seal', use }, 'reply', tell);
    sheet.show('safeSeal', 'Доплатить печатью?', does.title,
      el('p', 'small', `Кляуза на сейф: ${chief(target, g)} — ${place(target, g)}`),
      el('div', 'die-box', dieFace(die)),
      el('p', 'roll-words', `${rollWords(die, 0, 0, rollFrom(g, 'safe'))}: не хватает ${cost}`),
      el('p', '', `Доплатите — сейф вскроют: ${signed(safeGain)} за каждую папку${extra ? ` и ${signed(-extra)} за приказ` : ''}, а пуст — вам ${miss}, хозяину ${signed(safeSorry)}.`),
      el('p', '', `Нет — мимо: вам ${miss}.`),
      el('div', 'bar',
        ...sheet.hint('seal'),
        el('p', 'small', `Стоит печатей — ${cost}, у вас — ${district(g, ME).seals}`),
        el('div', 'bar-buttons', late(button('skipSeal', 'Не доплачивать', 'plain', answer(false))),
          late(button('paySeal', 'Доплатить', 'main', answer(true))))));
  }

  // ── Карта проверки ──

  function tell(): void {
    const g = party.game, v = verdict(g);
    const card = el('div', 'verdict', el('h3', '', v.title), el('p', '', v.text));
    card.id = 'verdict';
    const found = el('ul', 'losses', ...v.found.map((line) => el('li', '', line)));
    found.id = 'checkFound';
    const terms = el('ul', 'terms', ...v.terms.map((t) => term(t.label, t.amount)));
    terms.id = 'checkTerms';
    const done = () => close(v.total, '');
    sheet.show('check', 'Карта проверки', done,
      el('p', 'small', `Кляуза на ${v.safe ? 'сейф' : 'отчёт'}: ${chief(v.target, g)} — ${place(v.target, g)}`),
      el('div', 'die-line', dieFace(v.die), el('p', 'roll-words', v.roll)),
      card, found, ...recordList('checkRecords', v.records), terms,
      el('div', 'bar', el('div', 'bar-buttons', late(button('closeWindow', 'К участку', 'main', done)))));
    sheet.hold();
  }

  // ── Проверяют меня ──

  function defend(): void {
    const g = party.game, d = defence(g), { seals } = district(g, ME);
    const answer = (use: boolean) => () => does.go({ kind: 'seal', use }, 'quarter', () => {
      sheet.close();
      const lost = district(g, ME).folders - district(party.game, ME).folders;
      does.replied(use ? 'Вы отбились печатью. ' : `Поймали: папок −${lost}. `);
    });
    // Ревизия и сверка идут по кругу: кого уже проверили — видно.
    const rows = d.by === null ? checkRows(g, opening(g)) : [];
    sheet.show('defence', d.by === null ? quarterCard(g)!.title : 'На вас кляуза', does.title,
      el('p', '', d.by === null ? 'Проверяют ваш отчёт' : `Ваш отчёт проверяют по кляузе: ${chief(d.by, g)} — ${place(d.by, g)}`),
      el('div', 'die-line', dieFace(d.die), el('p', 'roll-words', `${d.roll}. Ровно столько и вышло: можно отбиться`)),
      el('p', '', d.kept), el('p', '', d.loss), ...recordList('defenceRecords', d.records),
      ...(rows.length ? [el('h3', '', 'Уже проверены'), checkList(rows, g, false)] : []),
      el('div', 'bar',
        ...sheet.hint('seal'),
        el('p', 'small', `Печатей у вас — ${count(seals)}`),
        el('div', 'bar-buttons', late(button('takeAudit', 'Не отбиваться', 'plain', answer(false))),
          late(button('payAudit', 'Отбиться печатью', 'main', answer(true))))));
  }

  return {
    folder, complaint,
    make(move) {
      if (move.kind !== 'complaint') return write(move);
      sheet.hold();
      complain(move.target, move.safe);
    },
    resume() {
      if (mySafeAsk(party.game)) safeSeal();
      else if (myAuditAsk(party.game)) defend();
    },
  };
}
