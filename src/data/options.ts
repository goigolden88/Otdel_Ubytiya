// Развилки, которые решил человек (docs/05-Решения.md, У-01, У-02, У-05): другой ответ
// меняет одну строку здесь. Здесь же ключи расписок (У-21) и приказов (У-27): партии, начатые до
// них, доигрываются с выключенным. Удача (У-04) живёт в events.ts — это число рисковых карт,
// приписки (У-03) — в numbers.ts.

import type { PlaceSet } from './places.ts';

// Победа сразу за выполненный путь. Второй вариант У-01 — например { contracts: 5 }.
export interface InstantWin {
  contracts?: number;
  pennants?: number;
  folders?: number;
  forced?: number;
}

export interface Options {
  instantWin: InstantWin | null;            // У-01: null — побеждает общий годовой отчёт
  specialsPerTurn: number;                  // У-02: Infinity — особых действий без предела
  courtHero: { name: string; role: string } | null; // У-05: null — безликий суд
  notes: boolean;                           // У-21: расписки; false — игра этапа 1
  cards: boolean;                           // У-27: приказы; false — партия, начатая до них
  places?: PlaceSet | null;                 // свойства мест: null — места отличаются только именем; выбирает человек
}

export const OPTIONS: Options = {
  instantWin: null,
  specialsPerTurn: 1,
  courtHero: { name: 'гр. Зайцева', role: 'активистка и юрист, дел не проигрывает' },
  notes: true,
  cards: true,
  places: null,
};
