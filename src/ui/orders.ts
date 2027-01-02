// Приказы на экране (У-27…У-30): окно «взять», свои — на своём участке, чужие — на чужом, и
// слова протокола о них. Чужая рука — только через handView (view.ts): закрытый приказ
// соперника здесь — число. Играют их кнопкой «Сыграть»: что она делает, знает поле (game.ts).

import { COURT } from '../data/court.ts';
import { ORDERS, type OrderKind } from '../data/orders.ts';
import { ME, myTakeAsk, type After, type Party } from '../party.ts';
import type { RoomMove } from '../room/protocol.ts';
import { whyNot } from '../rules/moves.ts';
import type { Game, LogEntry, Move } from '../rules/types.ts';
import { handView } from '../rules/view.ts';
import { button, el, fill, within } from './dom.ts';
import { sum, type Entry } from './log.ts';
import { orderPicture } from './map/pictures.ts';
import { cardOf, closedByOrder, fullRule, named } from './order-words.ts';
import { late, type Sheet } from './sheet.ts';
import { byGender, signed } from './words.ts';

// ── Рисунок рядом с именем ──

const NAMES = new RegExp(`(${ORDERS.map(({ kind }) => named(kind)).join('|')})`);

const nameTag = (kind: OrderKind): HTMLElement => el('span', 'order-name', orderPicture(kind), named(kind));

// Строка, где приказ назван: перед именем — тот же рисунок, что на самом приказе.
export const withPictures = (line: string): (Node | string)[] => line.split(NAMES).filter(Boolean).map((part) => {
  const card = ORDERS.find(({ kind }) => named(kind) === part);
  return card ? nameTag(card.kind) : part;
});

// ── Взять ──

// Букв: слово длиннее («Командировка») в треть телефона не встаёт — карты тогда друг под другом.
const LONG_WORD = 9;
const longClass = (look: string, list: readonly OrderKind[]): string =>
  (list.some((kind) => cardOf(kind).title.split(' ').some((word) => word.length > LONG_WORD)) ? `${look} long` : look);

export interface TakeDoes {
  go(move: RoomMove, after: After, then: () => void): void; // мой ответ; then — когда он сделан
  taken(words: string): void;               // приказ на руке; words — какой
  title(): void;
  advised(): Move | null;                   // смотрят: что возьмёт советчик
}

// «Назад» ведёт на титул, а вопрос ждёт: не взять нельзя.
export function takeWindow(party: Party, sheet: Sheet, does: TakeDoes): { resume(): void } {
  function take(place: number | null): void {
    const g = party.game;
    does.go({ kind: 'take', place }, 'stop', () => {
      sheet.close();
      const { secret } = handView(party.game, ME, ME), order = place === null ? secret![secret!.length - 1]! : g.board[place]!;
      does.taken(place === null ? `Вслепую взят приказ ${named(order)}. ` : `Приказ ${named(order)} — у вас. `);
    });
  }

  function resume(): void {
    const g = party.game;
    if (!myTakeAsk(g)) return;
    const { numbers } = g.rules, body = el('div', 'take');
    const blind = whyNot(g, { kind: 'take', place: null }) !== null ? [] : [button('takeBlind', '', 'order order-inbox', () => take(null))];
    for (const node of blind) node.append(orderPicture('inbox'), el('span', '', el('b', '', '«Входящие»:'), ' вслепую и тайно'));

    // picked — место на Доске, правило которого раскрыто.
    function draw(picked: number | null): void {
      const cards = g.board.map((kind, place) => {
        const node = button(`take-${place}`, '', 'order', () => pick(place));
        node.append(orderPicture(kind), el('b', '', cardOf(kind).title));
        node.setAttribute('aria-expanded', String(place === picked));
        return node;
      });
      const kind = picked === null ? undefined : g.board[picked];
      for (const node of blind) late(node);
      fill(body,
        ...(cards.length ? [el('p', 'small', 'С Доски — это увидят все'), el('div', longClass('order-board', g.board), ...cards)] : []),
        ...(kind ? [el('div', 'order-about', el('p', 'order-rule', cardOf(kind).rule(numbers)), late(button(`takeIt-${picked}`, 'Взять', 'main', () => take(picked))))] : []),
        ...blind);
    }
    function pick(place: number): void {
      draw(place);
      sheet.redrawn();
      document.getElementById(`take-${place}`)?.focus({ preventScroll: true });
      within(body, `takeIt-${place}`)?.scrollIntoView?.({ block: 'nearest' });
    }

    const advised = does.advised();
    draw(advised?.kind === 'take' ? advised.place : null);
    sheet.show('take', 'Возьмите приказ', does.title, ...sheet.hint('take'), body);
  }
  return { resume };
}

// ── Рука ──

// Мой ход: можно ли приказ сыграть и что будет по нажатию.
// shown — раскрыли или свернули карту: знак советчика переходит на новую кнопку.
export interface OrderPlay { why(kind: OrderKind): string | null; run(kind: OrderKind): void; shown(): void }

// Свои приказы — кнопками: касание раскрывает правило, «Сыграть» и шутку.
export function ownHand(g: Game, play: OrderPlay | null): HTMLElement[] {
  const { open, secret } = handView(g, ME, ME);
  const held = [...open.map((kind) => ({ kind, shut: false })), ...secret!.map((kind) => ({ kind, shut: true }))];
  if (!held.length) return [];
  const about = el('div', 'order-about');
  about.id = 'orderAbout';
  about.hidden = true;
  let shown: number | null = null;
  const buttons = held.map(({ kind, shut }, i) => {
    const node = button(`order-${i}`, '', 'order', () => show(i));
    node.append(orderPicture(kind), el('span', '', el('b', '', cardOf(kind).title),
      ...(shut ? [el('span', 'small order-secret', orderPicture('lock'), 'видите только вы')] : [])));
    node.setAttribute('aria-expanded', 'false');
    return node;
  });
  // Нельзя — кнопка бледная, а причина рядом.
  function playRow(i: number, kind: OrderKind): HTMLElement[] {
    if (!play) return [];
    const why = play.why(kind), go = button(`playOrder-${i}`, 'Сыграть', 'main', () => play.run(kind));
    go.disabled = why !== null;
    // Переселение «Конфетами» — особое действие, как всякое другое.
    return [el('div', 'order-play', go, el('span', 'small why', why ?? (kind === 'candy' ? 'Стоит как переселение' : 'Действий не тратит')))];
  }
  function show(i: number): void {
    shown = shown === i ? null : i;
    buttons.forEach((node, at) => node.setAttribute('aria-expanded', String(at === shown)));
    about.hidden = shown === null;
    const { kind } = held[i]!;
    fill(about, ...(shown === null ? [] : [el('p', 'order-rule', fullRule(kind, g.rules.numbers)), ...playRow(i, kind), el('p', 'card-text', cardOf(kind).text)]));
    if (shown !== null) about.scrollIntoView?.({ block: 'nearest' });
    play?.shown();
  }
  const node = el('div', 'hand', el('div', longClass('order-hand', held.map(({ kind }) => kind)), ...buttons), about);
  node.id = 'hand';
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', 'Ваши приказы');
  return [node];
}

const CLOSED = ['', 'один закрытый', 'два закрытых'];

// Чужие: открытые — по имени, закрытые — только числом.
export function rivalHand(g: Game, seat: number): HTMLElement[] {
  const { open, closed } = handView(g, ME, seat);
  const list = [...open.map(nameTag), ...(closed ? [CLOSED[closed] ?? `закрытых — ${closed}`] : [])];
  if (!list.length) return [];
  const node = el('p', 'rival-hand', 'Приказы: ', ...list.flatMap((one, i) => (i ? [i === list.length - 1 ? ' и ' : ', ', one] : [one])));
  node.id = 'rivalHand';
  return [node];
}

// ── Протокол ──

export interface OrderNames { name(id: number): string; where(seat: number): string }

// Что взято и сыграно в этом ходу; entries — журнал глазами игрока me: чего он не видел, того здесь нет.
export function orderLines(g: Game, entries: readonly LogEntry[], seat: number, me: number, { name, where }: OrderNames): string[] {
  const all = <K extends LogEntry['kind']>(kind: K) => entries.filter((e): e is Entry<K> => e.kind === kind);
  const took = seat === me ? 'взяли' : byGender(seat, g, 'взял', 'взяла');
  const known = all('inbox')[0], seized = all('seized')[0], { tripSigns } = g.rules.numbers;
  const ends = closedByOrder(entries) ? ', подписи собраны, убыл' : '';
  const sealed = (to: number): boolean => all('seals').some((e) => e.why === 'order' && e.seat === to);

  function done(e: Entry<'played'>): string {
    switch (e.order) {
      case 'backdate': {
        const paid = sum(entries.filter((one) => one.kind === 'points' && one.why === 'order'), seat);
        return `ещё одно особое действие${paid ? `, ${signed(paid)}` : ''}`;
      }
      case 'void':
        if (e.case !== undefined) return `лишняя подпись снята — ${name(e.case)}${ends}`;
        if (e.veto) return `снято — ${COURT.filter((card) => e.veto!.includes(card.veto)).map((card) => `«${card.title}»`).join(', ')}`;
        return `снимать нечего, ${sealed(seat) ? 'печать из запаса' : 'а печать хранить негде'}`;
      case 'seize': {
        const what = e.to === me ? 'изъят ваш закрытый приказ' : 'изъят закрытый приказ';
        return `${what}${seized ? ` ${named(seized.order)}` : ''}${e.to === me ? '' : ` — участок ${where(e.to!)}`}${sealed(e.to!) ? ', взамен — печать' : ''}`;
      }
      case 'certificate':
        return e.to === seat ? `дело толще — ${name(e.case!)}` : `нужна ещё подпись — ${name(e.case!)}, участок ${where(e.to!)}`;
      case 'trip':
        // Сколько подписей — число «Командировки»; долг за них — всегда одна.
        return `${tripSigns === 1 ? 'подпись соседа' : `подписи соседа, ${tripSigns}`} — ${name(e.case!)}, участок ${where(e.to!)}${ends}, взамен — расписка`;
      case 'candy':
        return `переселение с подарком — ${name(e.case!)}, участок ${where(e.to!)}${sealed(e.to!) ? `, ${e.to === me ? 'вам' : 'соседу'} — печать` : ''}`;
    }
  }

  return [
    ...all('took').map((e) => `${took} с Доски ${named(e.order)}`),
    ...all('tookBlind').map(() => `${took} приказ вслепую${known ? ` — ${named(known.order)}` : ''}`),
    ...all('played').map((e) => `приказ ${named(e.order)}: ${done(e)}`),
  ];
}
