// Общее для тестов партии: разложить стол руками и подобрать нужный случай.
import assert from 'node:assert/strict';
import type { BotStyle } from '../src/data/bots.ts';
import type { Habit } from '../src/data/habits.ts';
import { OPTIONS } from '../src/data/options.ts';
import type { Players } from '../src/data/tables.ts';
import { createParty, isMyTurn, ME, myAuditAsk, myConsentAsk, myRiskAsk, playToMe, type Party } from '../src/party.ts';
import { act, newGame, type Setup } from '../src/rules/game.ts';
import type { Case, Game, Move } from '../src/rules/types.ts';

// Проверки прежних этапов идут без приказов (У-27), что бы ни стояло в ключе: каждый файл тестов —
// свой процесс, а партии заводят уже после этой строки. Проверки приказов называют ключ сами.
OPTIONS.cards = false;

// «Лишний» у всех / законен там, где запреты LOOSE.
export const BANNED: [Habit, Habit] = ['tail', 'moult'];
export const STRICT: Habit[] = ['tail', 'sleep'];
export const LOOSE: Habit[] = ['whistle', 'burrow'];

export function paper(id: number, thickness: number, signs = 0, habits: [Habit, Habit] = BANNED): Case {
  return { id, habits, thickness, signs };
}

// Первый квартал, ход участка 0, событий нет (если их не дали); участки и зоны
// пусты, по две печати, запреты у всех одинаковые, личных планов нет.
export function lay(players: Players, change: (g: Game) => void = () => {}, setup: Partial<Setup> = {}): Game {
  let g = structuredClone(newGame({ players, seed: 1, events: [], ...setup }));
  while (g.ask!.kind === 'risk') g = act(g, { kind: 'risk', take: false });
  g.districts.forEach((d, seat) => {
    Object.assign(d, { open: [], residents: [], bans: [...STRICT], plan: null, seals: seat < players ? 2 : 0 });
  });
  g.zones = g.zones.map(() => []);
  change(g);
  return g;
}

// Тот же ход при разном случае — пока не выпадет нужное.
export function until(g: Game, move: Move, wanted: (after: Game) => boolean): Game {
  for (let state = 1; state <= 20_000; state++) {
    const after = act({ ...g, random: { state } }, move);
    if (wanted(after)) return after;
  }
  return assert.fail(`не выпало за 20000 попыток: ${JSON.stringify(move)}`);
}

// Ход, после которого на кубике — это число.
export function withDie(g: Game, move: Move, die: number, wanted: (after: Game) => boolean = () => true): Game {
  return until(g, move, (after) =>
    after.log.slice(g.log.length).some((e) => (e.kind === 'roll' || e.kind === 'audit') && e.die === die) && wanted(after));
}

// Партия без расписок и приказов: такие доигрывают те, кто начал до них (У-21, У-27).
export const PLAIN = { options: { notes: false, cards: false } };
function withKey<T>(key: 'notes' | 'cards', value: boolean, run: () => T): T {
  const was = OPTIONS[key];
  OPTIONS[key] = value;
  try {
    return run();
  } finally {
    OPTIONS[key] = was;
  }
}
// Партии, созданные внутри, — без расписок; с приказами.
export const withoutNotes = <T>(run: () => T): T => withKey('notes', false, run);
export const withCards = <T>(run: () => T): T => withKey('cards', true, run);
// Партия с приказами — какой её заводит сама игра.
export const partyWithOrders = (players: Players, seed: number): Party => createParty(players, seed, null, { cards: true });

export const play = (g: Game, ...moves: Move[]): Game => moves.reduce(act, g);
export const END: Move = { kind: 'end' };

// Ответ человека не в свой ход: соседям не отказывает, в риск не ввязывается, от проверки
// отбивается, приказ берёт с Доски, а пуста она — вслепую.
export const reply = (g: Game): Move | null =>
  (g.ask?.kind === 'take' && g.ask.seat === ME ? { kind: 'take', place: g.board.length ? 0 : null } : myConsentAsk(g) ? { kind: 'consent', answer: 'accept' } : myRiskAsk(g) ? { kind: 'risk', take: false }
    : myAuditAsk(g) ? { kind: 'seal', use: true } : null);

// До своего хода или конца партии.
export function playToTurn(game: Game, styles: readonly BotStyle[]): Game {
  let g = game;
  while (g.ask && !isMyTurn(g)) {
    const move = reply(g), next = move ? act(g, move) : playToMe(g, styles);
    if (next === g) break;                  // печать после своего броска — дело теста
    g = next;
  }
  return g;
}

export const allCases =(g: Game): Case[] => [...g.districts.flatMap((d) => [...d.open, ...d.residents]), ...g.zones.flat()];
export const added = (before: Game, after: Game) => after.log.slice(before.log.length);
