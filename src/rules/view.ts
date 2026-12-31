// Что игрок знает о чужих тайнах. О сейфе: сколько раз хозяин закрывал дверь — и только. О
// приказах: какие взяты с Доски и сколько закрытых. Экран и боты берут чужой сейф и чужую руку
// только отсюда, а не из District; порядка «Входящих» не знает никто.

import type { OrderKind } from '../data/orders.ts';
import { district } from './state.ts';
import type { Game, LogEntry } from './types.ts';

export interface SafeView {
  doors: number;                          // закрытых дверей с последнего вскрытия; 0 — сейф точно пуст
  folders: number | null;                 // null — чужая тайна
}

export function safeView(g: Game, me: number, seat: number): SafeView {
  const { safe, doors } = district(g, seat);
  return { doors, folders: seat === me || g.result ? safe : null };
}

export interface HandView {
  open: OrderKind[];                      // взяты с Доски
  closed: number;                         // сколько взято вслепую
  secret: OrderKind[] | null;             // какие это; null — чужая тайна
}

export function handView(g: Game, me: number, seat: number): HandView {
  const { hand } = district(g, seat), kinds = (open: boolean) => hand.filter((held) => held.open === open).map(({ order }) => order);
  const secret = kinds(false);
  return { open: kinds(true), closed: secret.length, secret: seat === me || g.result ? secret : null };
}

// Журнал глазами игрока: что чужие делали за дверью, что взяли вслепую и что изъяли друг у друга, не
// показано, пока партия не кончена. Об изъятом у меня самого я знаю.
export function visibleLog(g: Game, me: number): LogEntry[] {
  return g.result ? g.log : g.log.filter((e) => (e.kind === 'safe' || e.kind === 'inbox' ? e.seat === me
    : e.kind !== 'seized' || e.seat === me || e.from === me));
}
