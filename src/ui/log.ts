// Журнал партии по частям: начало квартала, ходы, подсчёт. Общее для протокола и карты
// квартала; слов здесь нет.

import type { Case, Game, LogEntry, PointsFor } from '../rules/types.ts';

export type Entry<K extends LogEntry['kind']> = Extract<LogEntry, { kind: K }>;

export interface Part {
  kind: 'quarter' | 'turn' | 'final';
  quarter: number;
  seat: number | null;                      // чей ход
  entries: LogEntry[];
}

const AT_THE_END: readonly PointsFor[] = ['openCases', 'seals', 'folders', 'contracts'];

export function parts(log: readonly LogEntry[]): Part[] {
  const out: Part[] = [];
  let now: Part = { kind: 'quarter', quarter: 0, seat: null, entries: [] };
  const start = (kind: Part['kind'], seat: number | null, entries: LogEntry[] = []) => {
    now = { kind, quarter: now.quarter, seat, entries };
    out.push(now);
  };
  let drawn = 0;                            // сколько последних записей — карты начатого хода
  for (const e of log) {
    if (e.kind === 'dealt') continue;
    if (e.kind === 'quarter') {
      start('quarter', null);
      now.quarter = e.quarter;
    } else if (e.kind === 'turn') {
      // Дела хода открываются до записи о самом ходе; в ходу, где берут приказ, — после неё, и
      // тогда последние здесь — дела того, кто ходил раньше.
      const before = now.entries[now.entries.length - 1];
      start('turn', e.seat, drawn && before?.kind === 'drawn' && before.seat === e.seat ? now.entries.splice(-drawn) : []);
    } else if (now.kind !== 'final' && (e.kind === 'finish' || (e.kind === 'points' && AT_THE_END.includes(e.why)))) {
      start('final', null);
    }
    now.entries.push(e);
    const last = now.entries[now.entries.length - 2];
    drawn = e.kind !== 'drawn' ? 0 : last?.kind === 'drawn' && last.seat === e.seat ? drawn + 1 : 1;
  }
  return out;
}

// Начало нынешнего квартала: событие и всё, что оно изменило до первого хода.
export function opening(g: Game): readonly LogEntry[] {
  const from = g.log.map((e) => e.kind).lastIndexOf('quarter');
  return parts(g.log.slice(Math.max(0, from)))[0]?.entries ?? [];
}

// Все дела, которые были в партии: имя зверя нужно и тогда, когда дела уже нет.
export function casesOf(log: readonly LogEntry[]): Map<number, Case> {
  const cases = new Map<number, Case>();
  for (const e of log) if (e.kind === 'dealt' || e.kind === 'drawn' || e.kind === 'closed') cases.set(e.case.id, e.case);
  return cases;
}

export const sum = (entries: readonly LogEntry[], seat: number): number =>
  entries.reduce((total, e) => (e.kind === 'points' && e.seat === seat ? total + e.amount : total), 0);
