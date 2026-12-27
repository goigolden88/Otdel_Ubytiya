// Память о советчике (У-17): одна запись `ou_advice` — включён ли он, какие действия игрок
// уже пробовал и как быстро советчик ходит за него сам (У-19). От записи партии отдельно: партию прошлой сборки открывают как была, а выбор
// живёт дольше партии. Хранилище закрыто — помним до закрытия страницы.

const KEY = 'ou_advice';

export interface AdviceMemory {
  on(): boolean;
  chosen(): boolean;                        // человек уже решал, нужен ли он
  choose(on: boolean): void;
  tried(): ReadonlySet<string>;             // действия, которые уже делал, — за все партии
  note(deeds: readonly string[]): void;
  pace(): number;                           // скорость наблюдения, с нуля
  hurry(pace: number): void;
}

interface Memory { on: boolean | null; tried: string[]; pace: number }

function load(): Memory {
  try {
    const record = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (Array.isArray(record?.tried) && (record.on === null || typeof record.on === 'boolean')) return { on: record.on, tried: record.tried.map(String), pace: [0, 1, 2].includes(record.pace) ? record.pace : 0 };
  } catch { /* битая запись — всё равно что нет */ }
  return { on: null, tried: [], pace: 0 };
}

export function adviceMemory(): AdviceMemory {
  const { on: was, tried: done, pace: speed } = load(), tried = new Set(done);
  let on = was, pace = speed;
  const write = (): void => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ on, tried: [...tried], pace }));
    } catch { /* не записалось: помним, пока открыта страница */ }
  };
  return {
    on: () => on === true,
    chosen: () => on !== null,
    choose(next) {
      on = next;
      write();
    },
    tried: () => tried,
    note(deeds) {
      const fresh = deeds.filter((deed) => !tried.has(deed));
      if (!fresh.length) return;
      for (const deed of fresh) tried.add(deed);
      write();
    },
    pace: () => pace,
    hurry(next) {
      pace = next;
      write();
    },
  };
}
