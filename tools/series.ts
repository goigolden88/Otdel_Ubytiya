// Серия партий одних ботов и её сверка с расчётом: без приказов — tools/etalon.json, с ними —
// tools/etalon-karty.json. Общее для npm run bots и короткой сверки в npm test. Случай здесь другой,
// чем в Python, поэтому сверяются доли, а не партии.
import fs from 'node:fs';
import type { BotStyle } from '../src/data/bots.ts';
import type { Options } from '../src/data/options.ts';
import type { OrderKind } from '../src/data/orders.ts';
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
  orders?: OrderCounts & { played: Record<string, number> }; // только с приказами; виды — именами расчёта
}

// Приказы за партию: взято, какая доля вслепую и сколько сгорело.
interface OrderCounts { taken: number; blind: number; burnt: number }

export interface Etalon { games: number; tables: EtalonTable[] }
const read = (name: string): Etalon => JSON.parse(fs.readFileSync(new URL(name, import.meta.url), 'utf8'));
export const ETALON = read('./etalon.json'), ETALON_CARDS = read('./etalon-karty.json');

// Как виды приказов зовёт расчёт (ORDERS в sim.py).
export const SIM_ORDERS: Readonly<Record<OrderKind, string>> = {
  backdate: 'back', trip: 'trip', certificate: 'check', void: 'void', candy: 'candy', seize: 'seize',
};
const KINDS = Object.keys(SIM_ORDERS) as OrderKind[];

export const SEED = 7;

// Что сверяется за партию; названия — как в эталоне.
export const COUNTED = [
  'выслано', 'выезды', 'собрания', 'самовывозы', 'самовывозы удачные', 'переселением',
  'приписки', 'двери', 'в сейф', 'вскрыто сейфов', 'кляузы', 'жалобы на сейф', 'вымпелы',
] as const;
// …и расписки: их хватает не за всяким столом, и сверяются они иначе (compareNotes).
export const NOTED = ['расписки', 'расписок исполнено', 'иски'] as const;
export type Counted = (typeof COUNTED | typeof NOTED)[number];

export interface Series {
  games: number;
  wins: Partial<Record<BotStyle, number>>;    // доля побед на одного бота стиля
  points: Partial<Record<BotStyle, number>>;  // средний счёт
  perGame: Record<Counted, number>;
  orders: OrderCounts & { played: Record<OrderKind, number> };
}

export function playBots(styles: readonly BotStyle[], seed: number, options: Partial<Options> = {}): Game {
  let g = newGame({ players: styles.length as Players, seed, options });
  while (g.ask) g = act(g, botMove(g, styles[g.ask.seat]!));
  return g;
}

// С приказами или без — сказано прямо: что стоит в OPTIONS.cards, на сверку не влияет.
export function playSeries(table: readonly BotStyle[], games: number, cards: boolean, seed = SEED): Series {
  const random = createRandom(seed);
  const wins: Partial<Record<BotStyle, number>> = {}, points: Partial<Record<BotStyle, number>> = {};
  const seats: Partial<Record<BotStyle, number>> = {};
  const counted = [...COUNTED, ...NOTED];
  const total = Object.fromEntries(counted.map((what) => [what, 0])) as Record<Counted, number>;
  const orders: Series['orders'] = { taken: 0, blind: 0, burnt: 0, played: { backdate: 0, trip: 0, certificate: 0, void: 0, candy: 0, seize: 0 } };
  for (const s of table) {
    seats[s] = (seats[s] ?? 0) + 1;
    wins[s] = points[s] = 0;
  }
  for (let i = 0; i < games; i++) {
    const styles = shuffle(random, table);
    const g = playBots(styles, below(random, 2 ** 32), { cards });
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
      else if (e.kind === 'moved') total.расписки += Number(e.note === true);
      else if (e.kind === 'repaid') total['расписок исполнено']++;
      else if (e.kind === 'sued') total.иски++;
      else if (e.kind === 'took') orders.taken++;
      else if (e.kind === 'tookBlind') {
        orders.taken++;
        orders.blind++;
      } else if (e.kind === 'burnt') orders.burnt += e.orders.length;
      else if (e.kind === 'played') {
        orders.played[e.order]++;
        if (e.order === 'trip') total.расписки++; // за чужую подпись дают расписку
      }
    }
  }
  if (orders.taken) orders.blind /= orders.taken;
  orders.taken /= games;
  orders.burnt /= games;
  for (const kind of KINDS) orders.played[kind] /= games;
  for (const s of Object.keys(seats) as BotStyle[]) {
    wins[s] = wins[s]! / games / seats[s]!;
    points[s] = points[s]! / games / seats[s]!;
  }
  for (const key of counted) total[key] /= games;
  return { games, wins, points, perGame: total, orders };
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

// Расписки. Где их в расчёте хватает — исполненные и иски сверяются тоже; у исков, которых бывает
// и ноль, разница — числом за партию. Где их почти нет — почти нет и у нас.
const NOTES_ENOUGH = 0.5, NOTES_NONE = 0.1, SUITS_APART = 0.05, SUITS_PERCENT = 15;
export function compareNotes(series: Series, table: EtalonTable, tolerance: number): { shares: Row[]; plain: Row[] } {
  const plain = (what: Counted, limit: number): Row => {
    const ours = series.perGame[what], etalon = table.perGame[what]!;
    return { what, ours, etalon, diff: ours - etalon, ok: Math.abs(ours - etalon) <= limit };
  };
  const { расписки: given, иски: suits } = table.perGame as { расписки: number; иски: number };
  if (given >= NOTES_ENOUGH) {
    return { shares: compareCounts(series, table, tolerance, ['расписки', 'расписок исполнено']), plain: [plain('иски', Math.max(SUITS_APART, suits * SUITS_PERCENT / 100))] };
  }
  return { shares: [], plain: given < NOTES_NONE ? [{ ...plain('расписки', 0), ok: series.perGame.расписки < NOTES_NONE }] : [] };
}

// Приказы: взято, сгорело и сыграно каждого вида. Редкие — меньше 0,3 за партию — сверяются разницей
// за партию, а не в процентах.
const ORDER_RARE = 0.3, ORDERS_APART = 0.05;
export function compareOrders(series: Series, table: EtalonTable, tolerance: number): { shares: Row[]; plain: Row[] } {
  const { orders: ours } = series, theirs = table.orders!;
  const rows = [
    { what: 'взято', ours: ours.taken, etalon: theirs.taken }, { what: 'сгорело', ours: ours.burnt, etalon: theirs.burnt },
    ...KINDS.map((kind) => ({ what: kind, ours: ours.played[kind], etalon: theirs.played[SIM_ORDERS[kind]]! })),
  ];
  return {
    shares: rows.filter(({ etalon }) => etalon >= ORDER_RARE).map((row) => {
      const diff = (row.ours / row.etalon - 1) * 100;
      return { ...row, diff, ok: Math.abs(diff) <= tolerance };
    }),
    plain: rows.filter(({ etalon }) => etalon < ORDER_RARE).map((row) => ({ ...row, diff: row.ours - row.etalon, ok: Math.abs(row.ours - row.etalon) <= ORDERS_APART })),
  };
}

// Счётчики за партию: разница — в процентах от эталона.
export function compareCounts(series: Series, table: EtalonTable, tolerance: number, list: readonly Counted[] = COUNTED): Row[] {
  return list.map((what) => {
    const ours = series.perGame[what], etalon = table.perGame[what]!;
    const diff = (ours / etalon - 1) * 100;
    return { what, ours, etalon, diff, ok: Math.abs(diff) <= tolerance };
  });
}
