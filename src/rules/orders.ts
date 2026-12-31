// Приказы (У-27…У-30): колода, Доска, «Входящие», рука и сыгранная карта. Без ключа
// options.cards колоды нет, и случая партии здесь не трогают. Просьбы к соседу — «Командировка» и
// «Коробка конфет» — рядом с обычной: условия в moves.ts, ответ в game.ts; отсюда у них только карта.

import type { VetoKind } from '../data/court.ts';
import type { OrderKind } from '../data/orders.ts';
import { below, deck, shuffle } from './random.ts';
import {
  changeSeals, district, isLast, isSmezhnik, isThick, isVetoed, note, replaceCase, signsToGo, takeCase, withoutExtra,
} from './state.ts';
import type { Case, Favour, Game, HeldOrder, Move, Numbers, Special, Turn } from './types.ts';

export type Play = Extract<Move, { kind: 'play' }>;
export type FavourPlay = Extract<Play, { order: Favour }>;
export const isFavour = (move: Play): move is FavourPlay => move.order === 'trip' || move.order === 'candy';

// ── Колода ──

// Вдвоём Доску выкладывают заново в каждый квартал приказов, а взятое не пополняют.
const isDuel = (g: Game): boolean => g.players === 2;
const isOrderQuarter = (g: Game): boolean => g.rules.options.cards && g.rules.numbers.orderQuarters.includes(g.quarter);

// Верхняя карта «Входящих»; кончились — замешан сброс. null — карт нет нигде.
function draw(g: Game): OrderKind | null {
  if (!g.inbox.length) {
    if (!g.discard.length) return null;
    g.inbox = shuffle(g.random, g.discard);
    g.discard = [];
  }
  return g.inbox.shift()!;
}

function fillBoard(g: Game): void {
  while (g.board.length < g.rules.numbers.boardSize) {
    const order = draw(g);
    if (!order) return;
    g.board.push(order);
  }
}

// Создание партии. Вдвоём первая Доска — со второго квартала: раньше с неё не берут, и три
// карты ушли бы в сброс, никому не достававшись.
export function dealOrders(g: Game): void {
  if (!g.rules.options.cards) return;
  g.inbox = shuffle(g.random, deck(g.rules.orders).map(({ kind }) => kind));
  if (!isDuel(g)) fillBoard(g);
}

// Начало квартала.
export function renewBoard(g: Game): void {
  if (!isOrderQuarter(g) || !isDuel(g)) return;
  g.discard.push(...g.board);
  g.board = [];
  fillBoard(g);
}

// ── Взять ──

const canDraw = (g: Game): boolean => g.inbox.length + g.discard.length > 0;

// Спрашивают ли этот участок, какой приказ взять: рука полна или карт нет — вопроса нет.
export function takesOrder(g: Game, seat: number): boolean {
  return isOrderQuarter(g) && district(g, seat).hand.length < g.rules.numbers.handLimit && (g.board.length > 0 || canDraw(g));
}

export function askOrder(g: Game, seat: number): void {
  if (!isDuel(g)) fillBoard(g);             // место пустовало, пока карт не было
  g.ask = { kind: 'take', seat };
}

export function whyNotTake(g: Game, move: Move): string | null {
  if (move.kind !== 'take') return 'сначала приказ: взять его придётся';
  if (move.place === null) return canDraw(g) ? null : 'во «Входящих» пусто';
  return Number.isInteger(move.place) && g.board[move.place] ? null : 'на этом месте Доски ничего нет';
}

export function takeMoves(g: Game): Move[] {
  const out = g.board.map((_, place): Move => ({ kind: 'take', place }));
  return canDraw(g) ? [...out, { kind: 'take', place: null }] : out;
}

export function takeOrder(g: Game, seat: number, place: number | null): void {
  const { hand } = district(g, seat);
  if (place === null) {
    const order = draw(g)!;
    hand.push({ order, open: false });
    note(g, { kind: 'tookBlind', seat });
    return note(g, { kind: 'inbox', seat, order });
  }
  const order = g.board[place]!, next = isDuel(g) ? null : draw(g);
  g.board.splice(place, 1, ...(next ? [next] : []));
  hand.push({ order, open: true });
  note(g, { kind: 'took', seat, order });
}

// ── Сыграть ──

// С «Задним числом» в одном ходу не уживаются — ни до него, ни после.
export const isPaper = (kind: Special): boolean => kind === 'folder' || kind === 'door';

export const ownerOf =(g: Game, id: number): number => g.districts.findIndex(({ open }) => open.some((c) => c.id === id));
const openCase = (g: Game, seat: number, id: number): Case | undefined => district(g, seat).open.find((c) => c.id === id);
const vetoes = (g: Game, seat: number): VetoKind[] =>
  (Object.keys(district(g, seat).veto) as VetoKind[]).filter((kind) => isVetoed(g, seat, kind));

function whyNotCertificate(g: Game, seat: number, id: number): string | null {
  const owner = ownerOf(g, id);
  if (owner < 0) return '«Справку» пишут на открытое дело участка, а такого нет';
  const c = openCase(g, owner, id)!;
  if (owner === seat) return isThick(g, c) || c.thickness >= g.rules.numbers.maxThickness ? 'дело и так толстое' : null;
  if (isSmezhnik(g, owner)) return '«Смежник» — не соперник: справок он не читает';
  if (isLast(g)) return 'в последнем квартале чужому делу «Справок» не пишут';
  return c.extra ? 'на этом деле одна чужая «Справка» уже есть' : null;
}

// Что снять, выбирает игрок: вето — все сразу, лишнюю подпись — с дела, которое назвал.
function whyNotVoid(g: Game, seat: number, id: number | null): string | null {
  if (id !== null) return openCase(g, seat, id)?.extra ? null : 'лишней подписи на таком деле вашего участка нет';
  return !vetoes(g, seat).length && district(g, seat).open.some((c) => c.extra) ? 'вето на вас нет, а лишняя подпись есть: назовите дело' : null;
}

// Закрытые приказы участка: только их и изымают.
const closedOf = (g: Game, seat: number): HeldOrder[] => district(g, seat).hand.filter(({ open }) => !open);

function whyNotSeize(g: Game, seat: number, target: number): string | null {
  if (!Number.isInteger(target) || !g.districts[target] || target === seat) return 'изымают у другого начальника';
  if (isSmezhnik(g, target)) return 'у «Смежника» изымать нечего: приказов он не держит';
  if (isLast(g)) return 'в последнем квартале приказов не изымают';
  return closedOf(g, target).length ? null : 'закрытых приказов у соперника нет';
}

const PLAYED = 'приказ в этом ходу уже был';

export function whyNotPlay(g: Game, turn: Turn, move: Play): string | null {
  const { seat } = turn;
  if (!district(g, seat).hand.some(({ order }) => order === move.order)) return 'такого приказа на руке нет';
  if (turn.played) return PLAYED;
  switch (move.order) {
    case 'backdate':
      return turn.specials.some(isPaper) ? 'с припиской и дверью в одном ходу «Задним числом» не уживается' : null;
    case 'certificate':
      return whyNotCertificate(g, seat, move.case);
    case 'void':
      return whyNotVoid(g, seat, move.from);
    case 'seize':
      return whyNotSeize(g, seat, move.target);
    case 'trip':
    case 'candy':
      return null;                          // остальное — о соседе: whyNotFavour в moves.ts
  }
}

// Все, кроме просьб к соседу.
export function playMoves(g: Game, turn: Turn): Move[] {
  const own = district(g, turn.seat), held = new Set(own.hand.map(({ order }) => order));
  const all: Play[] = [];
  if (held.has('backdate')) all.push({ kind: 'play', order: 'backdate' });
  if (held.has('certificate')) for (const { open } of g.districts) for (const c of open) all.push({ kind: 'play', order: 'certificate', case: c.id });
  if (held.has('void')) all.push({ kind: 'play', order: 'void', from: null }, ...own.open.map((c): Play => ({ kind: 'play', order: 'void', from: c.id })));
  if (held.has('seize')) all.push(...g.districts.map((_, target): Play => ({ kind: 'play', order: 'seize', target })));
  return all.filter((move) => whyNotPlay(g, turn, move) === null);
}

// Почему приказ с руки сейчас не сыграть ни на кого и ни на что; null — есть на что.
export function whyNotOrder(g: Game, turn: Turn, order: Exclude<OrderKind, Favour>): string | null {
  if (playMoves(g, turn).some((move) => move.kind === 'play' && move.order === order)) return null;
  if (turn.played) return PLAYED;
  switch (order) {
    case 'backdate':
      return whyNotPlay(g, turn, { kind: 'play', order });
    case 'certificate':
      return isLast(g) ? 'свои дела и так толстые, а чужим в последнем квартале «Справок» не пишут'
        : 'некуда: свои дела и так толстые, а на чужих «Справка» уже есть';
    case 'void':
      return whyNotPlay(g, turn, { kind: 'play', order, from: null });
    case 'seize':
      return isLast(g) ? 'в последнем квартале приказов не изымают' : 'ни у кого из соперников нет закрытых приказов';
  }
}

// Карта ушла с руки в сброс, приказ этого хода сыгран.
export function spendOrder(g: Game, seat: number, order: OrderKind): void {
  const { hand } = district(g, seat);
  // Из двух одинаковых уходит закрытый: открытый все и так видели.
  const shut = hand.findIndex((held) => held.order === order && !held.open);
  hand.splice(shut < 0 ? hand.findIndex((held) => held.order === order) : shut, 1);
  g.discard.push(order);
  g.turn!.played = order;
}

// Ответ — дело, на котором все подписи уже собраны, если приказ снял лишнюю: его закрывает game.ts.
export function playOrder(g: Game, seat: number, move: Exclude<Play, FavourPlay>): Case | null {
  const { order } = move;
  spendOrder(g, seat, order);
  switch (move.order) {
    case 'seize':
      seize(g, seat, move.target);
      return null;
    case 'certificate':
      certify(g, seat, move.case);
      return null;
    case 'void':
      return annul(g, seat, move.from);
    default:
      note(g, { kind: 'played', seat, order });
      return null;
  }
}

// Какой из закрытых — решает случай партии; на новой руке приказ тоже закрыт.
function seize(g: Game, seat: number, target: number): void {
  const closed = closedOf(g, target), held = closed[below(g.random, closed.length)]!, { hand } = district(g, target);
  hand.splice(hand.indexOf(held), 1);
  district(g, seat).hand.push(held);
  note(g, { kind: 'played', seat, order: 'seize', to: target });
  note(g, { kind: 'seized', seat, from: target, order: held.order });
  changeSeals(g, target, g.rules.numbers.seizeSeals, 'order');
}

// Каким станет дело со «Справкой»: своё — толще, чужое — с лишней подписью.
export function certified({ certificateSigns, maxThickness }: Numbers, c: Case, own: boolean): Case {
  return own ? { ...c, thickness: Math.min(maxThickness, c.thickness + certificateSigns) } : { ...c, extra: certificateSigns };
}

function certify(g: Game, seat: number, id: number): void {
  const to = ownerOf(g, id);
  note(g, { kind: 'played', seat, order: 'certificate', to, case: id });
  replaceCase(g, to, certified(g.rules.numbers, openCase(g, to, id)!, to === seat));
}

function annul(g: Game, seat: number, id: number | null): Case | null {
  if (id !== null) {
    const c = withoutExtra(openCase(g, seat, id)!);
    note(g, { kind: 'played', seat, order: 'void', to: seat, case: id });
    replaceCase(g, seat, c);
    return signsToGo(c) ? null : takeCase(g, seat, id);
  }
  const veto = vetoes(g, seat);
  note(g, { kind: 'played', seat, order: 'void', ...(veto.length ? { veto } : {}) });
  if (veto.length) district(g, seat).veto = {};
  else changeSeals(g, seat, g.rules.numbers.voidSeals, 'order');
  return null;
}

// ── Конец года ──

// Что не сыграли, сгорает без штрафа.
export function burnHands(g: Game): void {
  g.districts.forEach((d, seat) => {
    if (!d.hand.length) return;
    const orders = d.hand.map(({ order }) => order);
    note(g, { kind: 'burnt', seat, orders });
    g.discard.push(...orders);
    d.hand = [];
  });
}
