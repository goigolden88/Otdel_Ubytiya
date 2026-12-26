// Общее для тестов партии: разложить стол руками и подобрать нужный случай.
import assert from 'node:assert/strict';
import type { BotStyle } from '../src/data/bots.ts';
import type { Habit } from '../src/data/habits.ts';
import type { Players } from '../src/data/tables.ts';
import { myConsentAsk, playToMe } from '../src/party.ts';
import { act, newGame, type Setup } from '../src/rules/game.ts';
import type { Case, Game, Move } from '../src/rules/types.ts';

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

export const play = (g: Game, ...moves: Move[]): Game => moves.reduce(act, g);
export const END: Move = { kind: 'end' };

// До своего хода или конца партии; соседям человек не отказывает.
export function playToTurn(game: Game, styles: readonly BotStyle[]): Game {
  let g = playToMe(game, styles);
  while (myConsentAsk(g)) g = playToMe(act(g, { kind: 'consent', answer: 'accept' }), styles);
  return g;
}

export const allCases =(g: Game): Case[] => [...g.districts.flatMap((d) => [...d.open, ...d.residents]), ...g.zones.flat()];
export const added = (before: Game, after: Game) => after.log.slice(before.log.length);
