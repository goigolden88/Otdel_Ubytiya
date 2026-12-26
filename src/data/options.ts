// Развилки, которые ждут ответа человека (docs/05-Решения.md, У-01…У-05). Действует
// рекомендация концепта; другой ответ меняет одну строку здесь. Четвёртая — удача —
// живёт в events.ts: это число рисковых карт.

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
  foldersVisible: boolean;                  // У-03: false — стопка приписок соперника скрыта
  courtHero: { name: string; role: string } | null; // У-05: null — безликий суд
}

export const OPTIONS: Options = {
  instantWin: null,
  specialsPerTurn: 1,
  foldersVisible: true,
  courtHero: { name: 'гр. Зайцева', role: 'активистка и юрист, дел не проигрывает' },
};
