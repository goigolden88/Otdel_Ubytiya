// Память о советчике (У-17): одна запись `ou_advice` — включён ли он и какие действия игрок
// уже пробовал. От записи партии отдельно: партию прошлой сборки открывают как была, а выбор
// живёт дольше партии. Хранилище закрыто — помним до закрытия страницы.

const KEY = 'ou_advice';

export interface AdviceMemory {
  on(): boolean;
  chosen(): boolean;                        // человек уже решал, нужен ли он
  choose(on: boolean): void;
  tried(): ReadonlySet<string>;             // действия, которые уже делал, — за все партии
  note(deeds: readonly string[]): void;
}

interface Memory { on: boolean | null; tried: string[] }

function load(): Memory {
  try {
    const record = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (Array.isArray(record?.tried) && (record.on === null || typeof record.on === 'boolean')) return { on: record.on, tried: record.tried.map(String) };
  } catch { /* битая запись — всё равно что нет */ }
  return { on: null, tried: [] };
}

export function adviceMemory(): AdviceMemory {
  const { on: was, tried: done } = load(), tried = new Set(done);
  let on = was;
  const write = (): void => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ on, tried: [...tried] }));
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
  };
}
