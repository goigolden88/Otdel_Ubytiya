// Партия глазами одного места: что из неё сервер шлёт телефону и как телефон собирает её обратно.
// Сюда попадает только названное по имени: новое поле партии не уйдёт никому, пока его не отнесут к
// открытым или к тайнам, — иначе не сойдутся типы.

import { handView, safeView, visibleLog } from '../rules/view.ts';
import type { District, Game, HeldOrder, LogEntry, Rules } from '../rules/types.ts';

const OPEN = ['players', 'faces', 'quarter', 'event', 'board', 'discard', 'zones', 'queue', 'turn', 'ask', 'answers', 'result'] as const;
// Зерно и случай, колода событий, порядок «Входящих», кто держит слово. Номер следующего дела — не
// тайна, но телефону он не нужен.
type Hidden = 'seed' | 'random' | 'deck' | 'inbox' | 'words' | 'nextCase';
type Apart = 'rules' | 'districts' | 'log'; // идут своей дорогой
const DISTRICT_OPEN = [
  'bans', 'open', 'residents', 'seals', 'points', 'departed', 'streak', 'contracts', 'folders', 'doors', 'forced', 'veto',
  'fewerActions', 'hosted', 'owes', 'branded',
] as const;
type DistrictHidden = 'plan' | 'planDone' | 'safe' | 'hand';

// Поле партии или участка, которое никуда не отнесли, — ошибка типов здесь.
type Sorted<Key> = [Key] extends [never] ? true : Key;
export const ALL_SORTED: [
  Sorted<Exclude<keyof Game, (typeof OPEN)[number] | Hidden | Apart>>,
  Sorted<Exclude<keyof District, (typeof DISTRICT_OPEN)[number] | DistrictHidden>>,
] = [true, true];

export type DistrictView = Pick<District, (typeof DISTRICT_OPEN)[number]> & {
  plan: District['plan'];                   // чужой — null
  planDone: number;                         // чужой — 0
  safe: number | null;                      // null — чужая тайна
  hand: (HeldOrder | null)[];               // null — закрытый приказ соперника; такие — в конце
};

export type TableView = Pick<Game, (typeof OPEN)[number]> & {
  inbox: number;                            // сколько карт во «Входящих»
  districts: DistrictView[];
  // Сосед просит печать: отвечает не он (ask.seat), а тот, кто просил (ask.from).
  pay: boolean;
};

function pick<T extends object, K extends keyof T>(from: T, keys: readonly K[]): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of keys) out[key] = from[key];
  return out;
}

function districtView(g: Game, me: number, seat: number): DistrictView {
  const d = g.districts[seat]!, own = seat === me, hand = handView(g, me, seat);
  return {
    ...pick(d, DISTRICT_OPEN),
    plan: own ? d.plan : null, planDone: own ? d.planDone : 0, safe: safeView(g, me, seat).folders,
    // Чужие закрытые — одним числом: по месту на руке было бы видно, какой изъяли.
    hand: own ? d.hand : [...hand.open.map((order) => ({ order, open: true })), ...Array.from({ length: hand.closed }, () => null)],
  };
}

export function tableView(g: Game, me: number, pay: boolean): TableView {
  return { ...pick(g, OPEN), inbox: g.inbox.length, districts: g.districts.map((_, seat) => districtView(g, me, seat)), pay };
}

// Своя часть журнала, начиная с записи, на которой остановился before; null — весь. Партия кончилась —
// тайны открылись посреди журнала, и он идёт заново.
export function logSince(before: Game | null, g: Game, me: number): { from: number; entries: LogEntry[] } {
  const log = visibleLog(g, me), from = before && !before.result && !g.result ? visibleLog(before, me).length : 0;
  return { from, entries: log.slice(from) };
}

// ── На телефоне ──

export interface StateMessage { table: TableView; log: { from: number; entries: LogEntry[] }; rules?: Rules | undefined }

// Сколько карт в колоде событий, видно по правилам; какие — нет.
const eventCards = (rules: Rules): number => rules.events.reduce((sum, { count }) => sum + count, 0);

// Партия, с которой работают экран, советчик и «что сейчас можно» (legalMoves, whyNot). На месте тайн —
// пустышки, поэтому чужое читать только через rules/view.ts, как и везде, а ходить (act) — только на
// сервере. prev — что телефон собрал в прошлый раз; null — посреди партии без начала: просить заново.
export function gameOf(prev: Game | null, { table, log, rules = prev?.rules }: StateMessage): Game | null {
  if (!rules || (log.from > 0 && (!prev || prev.log.length < log.from))) return null;
  const { pay: _, inbox, districts, ...open } = table;
  return {
    ...open, rules, seed: 0, random: { state: 0 }, nextCase: 0,
    deck: Array.from({ length: eventCards(rules) }, () => 0),
    inbox: Array.from({ length: inbox }, () => 'backdate' as const),
    districts: districts.map(({ hand, safe, ...d }) => ({
      ...d, safe: safe ?? 0, hand: hand.map((held) => held ?? { order: 'backdate' as const, open: false }),
    })),
    log: [...(prev?.log ?? []).slice(0, log.from), ...log.entries],
  };
}

// Кого сейчас спрашивают; null — партия кончена.
export const askedSeat = ({ ask, pay }: Pick<TableView, 'ask' | 'pay'>): number | null =>
  (!ask ? null : pay && ask.kind === 'consent' ? ask.from : ask.seat);
