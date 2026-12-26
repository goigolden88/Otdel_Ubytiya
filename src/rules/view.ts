// Что игрок знает о чужих сейфах: сколько раз хозяин закрывал дверь — и только.
// Экран и боты берут чужой сейф только отсюда, а не из District.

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

// Журнал глазами игрока: что чужие делали за дверью, не показано, пока партия не кончена.
export function visibleLog(g: Game, me: number): LogEntry[] {
  return g.result ? g.log : g.log.filter((e) => e.kind !== 'safe' || e.seat === me);
}
