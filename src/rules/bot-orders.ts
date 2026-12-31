// Во что бот ценит приказ, который берёт или держит: средняя выгода для своего стиля, как в
// tools/sim.py. Что даст сыгранный сейчас — рядом с прочими ходами, в bots.ts. Чужие закрытые бот
// знает только числом, порядка «Входящих» — никак.

import { ORDER_KEEP, type Bot } from '../data/bots.ts';
import type { VetoKind } from '../data/court.ts';
import type { OrderKind } from '../data/orders.ts';
import { district, isLast, isVetoed } from './state.ts';
import type { Game, Move } from './types.ts';
import { handView, type HandView } from './view.ts';

const VETOES: readonly VetoKind[] = ['force', 'meeting', 'move', 'sign'];

const rivalHands = (g: Game, seat: number): HandView[] =>
  Array.from({ length: g.players }, (_, i) => i).filter((i) => i !== seat).map((i) => handView(g, seat, i));

export const vetoesOn = (g: Game, seat: number): VetoKind[] => VETOES.filter((kind) => isVetoed(g, seat, kind));
// Мешает ли боту вето: чего он не делает, того и не жаль.
export const vetoesFelt = (g: Game, seat: number, bot: Bot): VetoKind[] => vetoesOn(g, seat).filter((kind) => bot.does.includes(kind));

function orderWorth(g: Game, seat: number, bot: Bot, order: OrderKind): number {
  const me = district(g, seat), last = isLast(g);
  let worth = bot.orders[order];
  switch (order) {
    case 'trip':
      if (last || me.branded) return 0;     // расписки в эти сроки не возьмут
      break;
    case 'seize':
      if (last) return 0;
      if (!rivalHands(g, seat).some(({ closed }) => closed)) worth *= 0.6;
      break;
    case 'void':
      worth += 0.8 * Number(vetoesFelt(g, seat, bot).length > 0) + 0.8 * Number(me.open.some((c) => c.extra));
      break;
    case 'certificate':
      if (last) worth *= 0.7;               // чужому уже не напишешь
      break;
  }
  return worth * (me.hand.some((held) => held.order === order) ? 0.7 : 1); // второй такой же нужен меньше
}

// Чего ждать от карты вслепую: весь набор партии без Доски, сброса, своей руки и чужих открытых.
export function blindWorth(g: Game, seat: number, bot: Bot): number {
  const seen = [...g.board, ...g.discard, ...district(g, seat).hand.map(({ order }) => order), ...rivalHands(g, seat).flatMap(({ open }) => open)];
  let cards = 0, sum = 0;
  for (const { kind, count } of g.rules.orders) {
    const left = Math.max(0, count - seen.filter((order) => order === kind).length);
    cards += left;
    sum += left * orderWorth(g, seat, bot, kind);
  }
  return cards ? sum / cards : 0;
}

// Взять лучший с Доски, а вслепую — когда ожидание стопки выше любого на Доске. Поровну — первый по
// месту: жребия здесь нет, и совет человеку от него не зависит.
export function takeMove(g: Game, seat: number, bot: Bot): Move {
  const worths = g.board.map((order) => orderWorth(g, seat, bot, order)), best = Math.max(...worths);
  const blind = g.inbox.length + g.discard.length > 0 && blindWorth(g, seat, bot) > best;
  return { kind: 'take', place: blind || !worths.length ? null : worths.indexOf(best) };
}

// Насколько выгоднее обычного должен быть случай, чтобы сыграть приказ сейчас: чем больше года
// впереди, тем выше. Рука полна — придерживать незачем: следующего не возьмёшь.
export const holdPrice = (g: Game, seat: number): number =>
  (district(g, seat).hand.length < g.rules.numbers.handLimit ? ORDER_KEEP * (g.rules.quarters - g.quarter) : 0);
