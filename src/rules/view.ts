// Что знает игрок о чужих сейфах: свет в окне и сколько кварталов он горит, но не
// сколько там папок. Экран и боты берут чужой сейф только отсюда, а не из District.

import { district } from './state.ts';
import type { Game, LogEntry } from './types.ts';

export interface SafeView {
  lit: boolean;
  quarters: number;                       // который квартал горит свет; 0 — темно
  folders: number | null;                 // null — чужая тайна
}

export function safeView(g: Game, me: number, seat: number): SafeView {
  const { safe, safeSince } = district(g, seat);
  return {
    lit: safeSince !== null,
    quarters: safeSince === null ? 0 : g.quarter - safeSince + 1,
    folders: seat === me || g.result ? safe : null,
  };
}

// Журнал глазами игрока: чужая папка в сейф не показана, пока партия не кончена.
export function visibleLog(g: Game, me: number): LogEntry[] {
  return g.result ? g.log : g.log.filter((e) => e.kind !== 'safe' || e.seat === me);
}
