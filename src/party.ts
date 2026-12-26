// Партия на этом устройстве: человек — первый участок, остальные — боты. Здесь —
// кто за кого отвечает; сами ходы делают правила (act), экран только показывает.

import { BOTS, type BotStyle } from './data/bots.ts';
import type { Players } from './data/tables.ts';
import { botMove } from './rules/bots.ts';
import { act, newGame } from './rules/game.ts';
import { legalMoves } from './rules/moves.ts';
import { createRandom, sample } from './rules/random.ts';
import type { Ask, Game, Move } from './rules/types.ts';

export const ME = 0;

export interface Party {
  game: Game;
  styles: readonly BotStyle[];              // боты по местам, начиная с первого после человека
}

// Половина ходов наугад — мерка для расчёта, а не сосед по столу.
const STYLES: readonly BotStyle[] = (Object.keys(BOTS) as BotStyle[]).filter((style) => style !== 'novice');

export function createParty(players: Players, seed: number): Party {
  // Свой случай, не партийный: стили не сдвигают кубика.
  const styles = sample(createRandom(~seed), STYLES, players - 1);
  return { styles, game: playToMe(newGame({ players, seed }), styles) };
}

// ── Партия из записи ──

const MAY_BE_NULL = ['event', 'plan', 'turn', 'ask', 'result'];

// Те же поля того же рода, что у образца; содержимое списков не сверяется.
function alike(value: object, pattern: object): boolean {
  const given = value as Record<string, unknown>;
  return Object.entries(pattern).every(([key, sample]) => {
    const v = given[key];
    if (MAY_BE_NULL.includes(key)) return v === null || typeof v === 'object' || typeof v === typeof sample;
    return typeof v === typeof sample && Array.isArray(v) === Array.isArray(sample) && (v === null) === (sample === null);
  });
}

// null — продолжить это нельзя: запись битая или от другой сборки правил.
export function restoreParty(value: unknown): Party | null {
  try {
    const { game, styles } = value as Party;
    const sample = createParty(game.players, 0).game;
    const good = styles.length === game.players - 1 && styles.every((style) => STYLES.includes(style))
      && alike(game, sample) && alike(game.random, sample.random)
      && alike(game.rules, sample.rules) && alike(game.rules.numbers, sample.rules.numbers)
      && game.quarter >= 1 && game.quarter <= game.rules.quarters
      && game.zones.length === sample.zones.length && game.districts.length === sample.districts.length
      && game.districts.every((d) => alike(d, sample.districts[0]!))
      && (game.result !== null || legalMoves(game).length > 0);
    return good ? { game, styles } : null;
  } catch {
    return null;
  }
}

// ── Ходы ──

export const isMyTurn =(g: Game): boolean => g.ask?.kind === 'turn' && g.ask.seat === ME;

// Вопросы, для которых экрана ещё нет, решаются за человека; протокол об этом пишет.
function answerForMe(ask: Ask): Move {
  switch (ask.kind) {
    case 'consent':
      return { kind: 'consent', answer: 'accept' };
    case 'risk':
      return { kind: 'risk', take: false };
    case 'auditSeal':
    case 'rollSeal':
      return { kind: 'seal', use: true };
    case 'turn':
      throw new Error('Ход человека никто за него не делает');
  }
}

// Чужие ходы: до конца одного хода бота, до хода человека или до конца партии.
export function playOn(game: Game, styles: readonly BotStyle[]): Game {
  let g = game;
  while (g.ask && !isMyTurn(g)) {
    const { ask } = g;
    const move = ask.seat === ME ? answerForMe(ask) : botMove(g, styles[ask.seat - 1]!);
    g = act(g, move);
    if (move.kind === 'end') break;
  }
  return g;
}

export function playToMe(game: Game, styles: readonly BotStyle[]): Game {
  let g = game;
  while (g.ask && !isMyTurn(g)) g = playOn(g, styles);
  return g;
}
