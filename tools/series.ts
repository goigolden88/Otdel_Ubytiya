// Серия партий одних ботов и её сверка с tools/etalon.json: общее для
// npm run bots и короткой сверки в npm test. Случай здесь другой, чем в Python,
// поэтому сверяются доли, а не партии.
import fs from 'node:fs';
import type { BotStyle } from '../src/data/bots.ts';
import type { Players } from '../src/data/tables.ts';
import { botMove } from '../src/rules/bots.ts';
import { act, newGame } from '../src/rules/game.ts';
import { below, createRandom, shuffle } from '../src/rules/random.ts';
import type { Game } from '../src/rules/types.ts';

export interface EtalonTable {
  bots: BotStyle[];
  wins: Partial<Record<BotStyle, number>>;
  points: Partial<Record<BotStyle, number>>;
  perGame: Record<string, number>;
}

export const ETALON: { games: number; tables: EtalonTable[] } =
  JSON.parse(fs.readFileSync(new URL('./etalon.json', import.meta.url), 'utf8'));

export const SEED = 7;

// Что сверяется за партию; названия — как в эталоне.
export const COUNTED = [
  'выслано', 'выезды', 'собрания', 'самовывозы', 'самовывозы удачные', 'переселением',
  'приписки', 'двери', 'в сейф', 'вскрыто сейфов', 'кляузы', 'жалобы на сейф', 'вымпелы',
] as const;
export type Counted = (typeof COUNTED)[number];

export interface Series {
  games: number;
  wins: Partial<Record<BotStyle, number>>;    // доля побед на одного бота стиля
  points: Partial<Record<BotStyle, number>>;  // средний счёт
  perGame: Record<Counted, number>;
}

export function playBots(styles: readonly BotStyle[], seed: number): Game {
  let g = newGame({ players: styles.length as Players, seed });
  while (g.ask) g = act(g, botMove(g, styles[g.ask.seat]!));
  return g;
}

export function playSeries(table: readonly BotStyle[], games: number, seed = SEED): Series {
  const random = createRandom(seed);
  const wins: Partial<Record<BotStyle, number>> = {}, points: Partial<Record<BotStyle, number>> = {};
  const seats: Partial<Record<BotStyle, number>> = {};
  const total = Object.fromEntries(COUNTED.map((what) => [what, 0])) as Record<Counted, number>;
  for (const s of table) {
    seats[s] = (seats[s] ?? 0) + 1;
    wins[s] = points[s] = 0;
  }
  for (let i = 0; i < games; i++) {
    const styles = shuffle(random, table);
    const g = playBots(styles, below(random, 2 ** 32));
    wins[styles[g.result!.winner]!]!++;
    styles.forEach((s, seat) => { points[s]! += g.districts[seat]!.points; });
    for (const e of g.log) {
      if (e.kind === 'closed') {
        total.выслано++;
        if (e.by === 'move') total.переселением++;
      } else if (e.kind === 'roll') {
        if (e.what === 'force') total.выезды++;
        else if (e.what === 'meeting') total.собрания++;
        else if (e.what === 'raid') total.самовывозы++;
      } else if (e.kind === 'rollResult') {
        if (e.what === 'raid' && e.success) total['самовывозы удачные']++;
      } else if (e.kind === 'folder') total.приписки++;
      else if (e.kind === 'door') total.двери++;
      else if (e.kind === 'safe') total['в сейф'] += Number(e.folder);
      else if (e.kind === 'safeOpened') total['вскрыто сейфов']++;
      else if (e.kind === 'complaint') total[e.safe ? 'жалобы на сейф' : 'кляузы']++;
      else if (e.kind === 'pennant') total.вымпелы++;
    }
  }
  for (const s of Object.keys(seats) as BotStyle[]) {
    wins[s] = wins[s]! / games / seats[s]!;
    points[s] = points[s]! / games / seats[s]!;
  }
  for (const key of COUNTED) total[key] /= games;
  return { games, wins, points, perGame: total };
}

export const isFourWays = (t: EtalonTable): boolean => t.bots.join() === 'paper,risk,trade,faker';

export interface Row { what: string; ours: number; etalon: number; diff: number; ok: boolean }

// Разница долей — в пунктах; допуск — тоже.
export function compareWins(series: Series, table: EtalonTable, tolerance: number): Row[] {
  return (Object.keys(table.wins) as BotStyle[]).map((what) => {
    const ours = series.wins[what]! * 100, etalon = table.wins[what]! * 100;
    return { what, ours, etalon, diff: ours - etalon, ok: Math.abs(ours - etalon) <= tolerance };
  });
}

// Счётчики за партию: разница — в процентах от эталона.
export function compareCounts(series: Series, table: EtalonTable, tolerance: number): Row[] {
  return COUNTED.map((what) => {
    const ours = series.perGame[what], etalon = table.perGame[what]!;
    const diff = (ours / etalon - 1) * 100;
    return { what, ours, etalon, diff, ok: Math.abs(diff) <= tolerance };
  });
}
