// node tools/places.ts [партий на стол] [набор] — замер свойств мест (docs/замыслы/Свойства-мест-01.01.md):
// один набор из src/data/places.ts или off — места без свойств. Столы — те же, что в эталоне с приказами,
// и столы игры (createParty), как в tools/intrigue.mjs. Итог — JSON в вывод; код всегда 0: это замер.
import type { BotStyle } from '../src/data/bots.ts';
import type { Options } from '../src/data/options.ts';
import { AIRFIELD, GLADE, MARKET, SANATORIUM, STATION, type PlaceSet } from '../src/data/places.ts';
import type { Players } from '../src/data/tables.ts';
import { createParty } from '../src/party.ts';
import { botMove } from '../src/rules/bots.ts';
import { act, newGame } from '../src/rules/game.ts';
import { signsToGo } from '../src/rules/state.ts';
import { below, createRandom, shuffle } from '../src/rules/random.ts';
import { findCase, isThick, neighbours } from '../src/rules/state.ts';
import type { Game, Move } from '../src/rules/types.ts';
import { ETALON_CARDS, SEED } from './series.ts';

const GAMES = Number(process.argv[2] ?? 6000), SET = (process.argv[3] ?? 'off') as PlaceSet | 'off';
const options: Partial<Options> = { cards: true, places: SET === 'off' ? null : SET };
const LATE = ['openCases', 'seals', 'folders', 'contracts'];
const zeros = (n: number): number[] => Array(n).fill(0);
const round = (n: number, digits = 1): number => Number(n.toFixed(digits));

interface Count {
  closed: number[];                         // закрыто дел в каждом месте, за партию
  own: number;                              // …и на участках
  used: number[];                           // сколько раз свойство места сработало или пригодилось
  answers: number;                          // сколько решений в партии
  actions: number;                          // …и действий
}

// Пригодилось ли свойство этим ходом: «Свои порядки» записей в журнале не оставляют.
function helped(g: Game, seat: number, move: Move): number | null {
  if (SET !== 'customs') return null;
  const at = (id: number) => findCase(g, seat, id)!;
  if (move.kind === 'force' && at(move.case).zone === STATION) return STATION;
  if (move.kind === 'meeting' && at(move.cases[0]!).zone === MARKET && move.cases.some((id) => isThick(g, at(id).case))) return MARKET;
  // Сбережённая подпись: похудевшее дело закрыли.
  if (move.kind === 'sign' && at(move.case).case.slim && signsToGo(at(move.case).case) === 1) return SANATORIUM;
  // С распиской баллы и так целиком.
  if (move.kind === 'move' && !move.note && at(move.case).zone === GLADE) return GLADE;
  if (move.kind === 'move' && at(move.case).zone === AIRFIELD && !neighbours(g, seat).includes(move.to)) return AIRFIELD;
  return null;
}

// avoid — место, в которое участок shy не ходит: дел там он не видит.
function play(start: Game, styles: readonly BotStyle[], count: Count, shy = -1, avoid = -1): Game {
  let g = start;
  while (g.ask) {
    const { seat, kind } = g.ask;
    const seen = seat === shy && kind === 'turn' ? { ...g, zones: g.zones.map((z, i) => (i === avoid ? [] : z)) } : g;
    const move = botMove(seen, styles[seat]!);
    count.answers++;
    if (kind === 'turn') {
      const zone = helped(g, seat, move);
      if (zone !== null) count.used[zone]!++;
    }
    const before = g;
    g = act(g, move);
    for (let i = before.log.length; i < g.log.length; i++) {
      const e = g.log[i]!;
      if (e.kind === 'closed') {
        const zone = before.zones.findIndex((z) => z.some(({ id }) => id === e.case.id));
        if (zone < 0) count.own++;
        else count.closed[zone]!++;
      } else if (e.kind === 'place') count.used[e.zone]!++;
    }
  }
  return g;
}
const counter = (zones = 5): Count => ({ closed: zeros(zones), own: 0, used: zeros(zones), answers: 0, actions: 0 });
const perGame = (c: Count, zones: number) => ({
  closed: c.closed.slice(0, zones).map((n) => round(n / GAMES, 2)), own: round(c.own / GAMES, 2), used: c.used.slice(0, zones).map((n) => round(n / GAMES, 2)), answers: round(c.answers / GAMES),
});

// ── Столы эталона: пути, места за столом, счёт победителя ──

const tables = ETALON_CARDS.tables.map(({ bots }) => {
  const random = createRandom(SEED), wins: Record<string, number> = {}, many: Record<string, number> = {}, seats = zeros(bots.length), count = counter();
  for (const b of bots) [wins[b], many[b]] = [0, (many[b] ?? 0) + 1];
  let score = 0;
  for (let i = 0; i < GAMES; i++) {
    const styles = shuffle(random, bots), g = play(newGame({ players: bots.length as Players, seed: below(random, 2 ** 32), options }), styles, count);
    const { winner } = g.result!;
    wins[styles[winner]!]!++;
    seats[winner]!++;
    score += g.districts[winner]!.points;
  }
  return {
    bots: bots.join(' '), wins: Object.fromEntries(Object.entries(wins).map(([b, n]) => [b, round(n / GAMES / many[b]! * 100)])),
    seats: seats.map((n) => round(n / GAMES * 100)), score: round(score / GAMES), ...perGame(count, [0, 0, 2, 3, 3, 4, 5][bots.length]!),
  };
});

// ── Столы игры: интрига и длина ──

const parties = ([2, 3, 4, 5, 6] as const).map((players) => {
  let upset = 0, score = 0, zones = 0;
  const count = counter();
  for (let seed = 1; seed <= GAMES; seed++) {
    const { game, styles } = createParty(players, seed, null, options);
    const g = play(game, ['mixed', ...styles], count), late = zeros(players);
    zones = g.zones.length;
    for (let i = g.log.length - 1; i >= 0; i--) {
      const e = g.log[i]!;
      if (e.kind === 'finish' || e.kind === 'burnt') continue;
      if (e.kind !== 'points' || !LATE.includes(e.why)) break;
      late[e.seat]! += e.amount;
    }
    const track = g.districts.slice(0, players).map((d, seat) => d.points - late[seat]!), most = Math.max(...track);
    if (track[g.result!.winner] !== most) upset++;
    score += g.districts[g.result!.winner]!.points;
  }
  return { players, upset: round(upset / GAMES * 100), score: round(score / GAMES), ...perGame(count, zones) };
});

// ── Обязательно ли место: смешанный, который туда не ходит, среди обычных смешанных ──

const shy = ([2, 3, 4, 5, 6] as const).map((players) => {
  const zones = [0, 0, 2, 3, 3, 4, 5][players]!, styles = Array<BotStyle>(players).fill('mixed');
  return {
    players, fair: round(100 / players),
    wins: Array.from({ length: zones }, (_, avoid) => {
      let won = 0;
      for (let i = 0; i < GAMES; i++) {
        const seat = i % players;
        won += Number(play(newGame({ players, seed: i + 1, options }), styles, counter(), seat, avoid).result!.winner === seat);
      }
      return round(won / GAMES * 100);
    }),
  };
});

console.log(JSON.stringify({ set: SET, games: GAMES, tables, parties, shy }));
