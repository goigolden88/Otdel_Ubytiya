// Чтение партии и мелкие правки черновика, общие для ходов, хода партии и ботов.
// Функции, которые меняют g, зовёт только act() — над своей копией.

import type { VetoKind } from '../data/court.ts';
import type { CalmEvent } from '../data/events.ts';
import { ladderTotal } from './ladder.ts';
import type { Case, District, Game, LogEntry, PointsFor, SealsFor } from './types.ts';

// ── Чтение ──

export const isLast = (g: Game): boolean => g.quarter === g.rules.quarters;
export const isSmezhnik = (g: Game, seat: number): boolean => seat >= g.players;

export function isEvent(g: Game, event: CalmEvent): boolean {
  const card = g.event === null ? undefined : g.rules.events[g.event];
  return card?.kind === 'calm' && card.event === event;
}

export function district(g: Game, seat: number): District {
  const d = g.districts[seat];
  if (!d) throw new Error(`Участка ${seat} нет`);
  return d;
}

// Соседи по кольцу: слева и справа.
export function neighbours(g: Game, seat: number): number[] {
  const n = g.districts.length;
  return [(seat + 1) % n, (seat + n - 1) % n];
}

export function isLawful(d: District, c: Case): boolean {
  return !d.bans.includes(c.habits[0]) && !d.bans.includes(c.habits[1]);
}

export function isVetoed(g: Game, seat: number, kind: VetoKind): boolean {
  return (district(g, seat).veto[kind] ?? 0) >= g.quarter;
}

export const caseValue = (g: Game, c: Case): number => (g.rules.numbers.caseValue[c.thickness] ?? 0) + (c.dearer ?? 0);
export const isThick = (g: Game, c: Case): boolean => c.thickness >= g.rules.numbers.thickFrom;

// Сколько подписей нужно всего: толщина и лишняя от чужой «Справки».
export const signsNeeded = (c: Case): number => c.thickness + (c.extra ?? 0) - (c.slim ?? 0);
// …и скольких не хватает. Ноль — дело закрыто.
export const signsToGo = (c: Case): number => Math.max(0, signsNeeded(c) - c.signs);

// Дело без чужой «Справки»; не было её — то же самое дело.
export function withoutExtra(c: Case): Case {
  if (c.extra === undefined) return c;
  const { extra: _, ...plain } = c;
  return plain;
}

// «Юбилей архива»: надбавка за закрытое толстое дело в этом квартале.
export const jubileeValue = (g: Game, c: Case): number =>
  (isThick(g, c) && isEvent(g, 'jubilee') ? g.rules.numbers.jubileeGain : 0);

// Вынесенное дело стоит меньше закрытого: описи при самовывозе не ведут.
export const raidValue = (g: Game, c: Case): number =>
  g.rules.numbers.raidCaseGain + (isThick(g, c) ? g.rules.numbers.raidThickGain : 0);

// Переселённое — тоже дешевле: остальное за дело получает договор. Под расписку — целиком.
export const moveValue = (g: Game, c: Case, noted = false): number =>
  valueLess(g, c, noted ? g.rules.numbers.noteCut : g.rules.numbers.moveCut);
// …а с «Конфетами» — по своему числу.
export const candyValue = (g: Game, c: Case): number => valueLess(g, c, g.rules.numbers.candyCut);
const valueLess = (g: Game, c: Case, cut: number): number => Math.max(g.rules.numbers.moveMinimum, caseValue(g, c) - cut);

// Места, где участок работает: свои открытые дела и все зоны.
export function workplaces(g: Game, seat: number): Case[][] {
  return [district(g, seat).open, ...g.zones];
}

// Что участку прибавит годовой отчёт, сдай он его сейчас. Чужой сейф сюда входит: экран
// спрашивает только о своём участке.
export function yearEnd(g: Game, seat: number): readonly (readonly [PointsFor, number])[] {
  const { numbers, ladders } = g.rules, d = district(g, seat);
  return [
    ['openCases', -numbers.openCaseFee * d.open.length],
    ['seals', Math.min(numbers.sealsCounted, d.seals)],
    ['folders', ladderTotal(ladders.folders, d.folders + d.safe)],
    ['contracts', ladderTotal(ladders.contracts, d.contracts)],
  ];
}

export interface Spot { list: Case[]; index: number; case: Case; zone: number | null }

export function findCase(g: Game, seat: number, id: number): Spot | null {
  for (let p = -1; p < g.zones.length; p++) {
    const list = p < 0 ? district(g, seat).open : g.zones[p]!;
    for (let index = 0; index < list.length; index++) {
      const c = list[index]!;
      if (c.id === id) return { list, index, case: c, zone: p < 0 ? null : p };
    }
  }
  return null;
}

// ── Правки черновика ──

export function copyGame(g: Game): Game {
  return {
    ...g,
    random: { ...g.random },
    districts: g.districts.map((d) => ({
      ...d, bans: d.bans.slice(), open: d.open.slice(), residents: d.residents.slice(), veto: { ...d.veto },
      owes: d.owes && { ...d.owes }, hand: d.hand.slice(),
    })),
    inbox: g.inbox.slice(),
    board: g.board.slice(),
    discard: g.discard.slice(),
    zones: g.zones.map((z) => z.slice()),
    queue: g.queue.slice(),
    turn: g.turn && { ...g.turn, specials: g.turn.specials.slice() },
    log: g.log.slice(),
  };
}

export function note(g: Game, entry: LogEntry): void {
  g.log.push(entry);
}

export function gain(g: Game, seat: number, amount: number, why: PointsFor): void {
  if (amount === 0) return;
  district(g, seat).points += amount;
  note(g, { kind: 'points', seat, amount, why });
}

// Печати не копятся сверх предела и не уходят в минус.
export function changeSeals(g: Game, seat: number, amount: number, why: SealsFor): void {
  const d = district(g, seat);
  const seals = Math.max(0, Math.min(g.rules.numbers.maxSeals, d.seals + amount));
  if (seals === d.seals) return;
  note(g, { kind: 'seals', seat, amount: seals - d.seals, why });
  d.seals = seals;
}

export function takeCase(g: Game, seat: number, id: number): Case {
  const spot = findCase(g, seat, id);
  if (!spot) throw new Error(`Дела № ${id} нет`);
  spot.list.splice(spot.index, 1);
  return spot.case;
}

export function replaceCase(g: Game, seat: number, next: Case): void {
  const spot = findCase(g, seat, next.id);
  if (!spot) throw new Error(`Дела № ${next.id} нет`);
  spot.list[spot.index] = next;
}

// Законен — поселился, и «Справка» на нём ни к чему; «лишний» — открытое дело.
export function putCase(d: District, c: Case): boolean {
  const lawful = isLawful(d, c);
  if (lawful) d.residents.push(withoutExtra(c));
  else d.open.push(c);
  return lawful;
}
