// Партия комнаты: кого посадили, чей ответ принят, что делают боты. Ходы — той же act(), что и в
// партии на одном телефоне; здесь только кто за кого отвечает. Ни соединений, ни хранилища.

import { LIARS, type BotStyle, type Word } from '../../src/data/bots.ts';
import { HABIT_IDS } from '../../src/data/habits.ts';
import { DISTRICTS, type Players } from '../../src/data/tables.ts';
import { STYLES } from '../../src/party.ts';
import type { RoomMove } from '../../src/room/protocol.ts';
import { askedSeat } from '../../src/room/view.ts';
import { botMove, paysFee } from '../../src/rules/bots.ts';
import { act, newGame } from '../../src/rules/game.ts';
import { whyNot } from '../../src/rules/moves.ts';
import { below, next, sample, shuffle, type Random } from '../../src/rules/random.ts';
import type { Game, Move } from '../../src/rules/types.ts';

export interface Person {
  id: number;
  key: string;                              // секрет его телефона
  name: string;
  wish: number | null;                      // участок, который просил
  seat: number | null;
  online: boolean;
  since: number;                            // когда пропала связь
  gone: 'away' | 'left' | null;             // за него ходит бот; left — ушёл сам
}

export interface Party {
  game: Game;
  styles: readonly BotStyle[];              // по местам; человеку — кто ходит за него, пока его нет
  pay: boolean;                             // сосед просит печать, и ждут того, кто просил его
  n: number;                                // номер вопроса: растёт с каждым ответом
  askedAt: number;
}

// Случай сервера: число [0, 1), каждое — заново от системы. Зерна у комнаты нет нигде, где от него
// зависит закрытое: по видимым броскам и картам 32-битное зерно находится перебором за полминуты.
export type Dice = () => number;

// За ушедшего ходит он: берётся за всё понемногу, а слово держит всегда, как советчик.
const STAND_IN: BotStyle = 'mixed';

// ── Начало ──

// Места — по жребию: боты садятся вперемешку с людьми, и начинает не всегда хозяин.
export function newParty(people: readonly Person[], players: Players, dice: Dice, now: number, n: number): { party: Party; seats: number[] } {
  const random = drawnFrom(dice);
  const seats = shuffle(random, Array.from({ length: players }, (_, seat) => seat)).slice(0, people.length);
  const wishes = people.map(({ wish }) => wish);
  const free = shuffle(random, DISTRICTS.map((_, face) => face).filter((face) => !wishes.includes(face)));
  const faces = Array.from({ length: players }, (_, seat) => wishes[seats.indexOf(seat)] ?? free.pop()!);
  const bots = sample(random, STYLES, players);
  const isPerson = (seat: number): boolean => seats.includes(seat);
  const styles = bots.map((style, seat) => (isPerson(seat) ? STAND_IN : style));
  const words = bots.map((_, seat): Word => (!isPerson(seat) && next(random) < LIARS ? 'never' : 'honest'));
  const game = { ...hide(newGame({ players, seed: wholeOf(dice) }), random), faces, words };
  return { party: { game, styles, pay: false, n, askedAt: now }, seats };
}

// Опоздавший сел на место бота: партия та же, а ходит за него, если уйдёт, и слово держит — как за всякого
// человека. Вопрос, который ждал этого места, начинается заново.
export const seated = (party: Party, seat: number, now: number): Party => ({
  ...party, askedAt: asked(party) === seat ? now : party.askedAt,
  styles: party.styles.map((style, at) => (at === seat ? STAND_IN : style)),
  game: { ...party.game, words: party.game.words!.map((word, at) => (at === seat ? 'honest' : word)) },
});

const drawnFrom = (dice: Dice): Random => ({ state: 0, draw: dice });
const wholeOf = (dice: Dice): number => Math.floor(dice() * 2 ** 32);

// Раздача сделана из зерна и видна всем, поэтому всё закрытое в ней — заново и не из зерна: порядок
// «Входящих», будущие события, личные планы.
function hide(g: Game, random: Random): Game {
  return {
    ...g, seed: 0, random: { state: 0 },
    deck: [...g.deck.slice(0, g.quarter), ...shuffle(random, g.deck.slice(g.quarter))],
    inbox: shuffle(random, g.inbox),
    districts: g.districts.map((d) => (d.plan ? { ...d, plan: HABIT_IDS[below(random, HABIT_IDS.length)]! } : d)),
  };
}

// Ход правил, где каждое число случая — от сервера: кубик и карта на виду, а новый личный план и
// перемешанный сброс из того же хода по ним не узнать. Источник — функция, в записи ей не место.
const play = (g: Game, move: Move, dice: Dice): Game => ({ ...act({ ...g, random: drawnFrom(dice) }, move), random: { state: 0 } });

// ── Ответы ──

export const asked = ({ game, pay }: Party): number | null => askedSeat({ ask: game.ask, pay });

const answered = (party: Party, game: Game, pay: boolean, now: number): Party => ({ ...party, game, pay, n: party.n + 1, askedAt: now });

// Ответ места, которое спрашивают; isPerson — место человека, даже если сейчас за него бот. Строка —
// почему так нельзя.
export function answer(party: Party, move: RoomMove, isPerson: (seat: number) => boolean, dice: Dice, now: number): Party | string {
  const { game } = party, { ask } = game;
  if (party.pay) {
    if (move.kind !== 'pay' || typeof move.pay !== 'boolean') return 'сначала ответ о печати';
    return answered(party, play(game, { kind: 'consent', answer: move.pay ? 'fee' : 'noDeal' }, dice), false, now);
  }
  if (move.kind === 'pay' || (move.kind === 'consent' && move.answer === 'noDeal')) return 'печати сейчас не просят';
  const why = whyNot(game, move);
  if (why) return why;
  if (move.kind === 'consent' && move.answer === 'fee' && ask?.kind === 'consent') {
    // Чего попросит бот, видно до просьбы; чего попросит человек — нет, поэтому о печати спрашивают.
    if (isPerson(ask.seat)) return answered(party, game, true, now);
  }
  return answered(party, play(game, move, dice), false, now);
}

export function botAnswer({ game, styles, pay }: Party, dice: Dice): RoomMove {
  // Свой жребий бот берёт от состояния случая: видно из него — один выбранный ход.
  const g: Game = { ...game, random: { state: wholeOf(dice) } }, seat = askedSeat({ ask: g.ask, pay })!, style = styles[seat]!;
  return pay ? { kind: 'pay', pay: paysFee(g, style) } : botMove(g, style);
}
