// Память о подсказках первой партии (У-15): одна запись `ou_hints` — какие уже показаны
// и отключены ли они. Хранилище закрыто или запись не читается — подсказки считаются
// непоказанными, а помним их только до закрытия страницы.

const KEY = 'ou_hints';

interface Memory { seen: string[]; off: boolean }

export interface Hints {
  wants(id: string): boolean;               // эту ещё показывать
  fresh(): boolean;                         // не закрывали ни одной
  restorable(): boolean;                    // есть что вернуть
  close(id: string): void;                  // показана и закрыта
  mute(): void;                             // «Без подсказок»
  restore(): void;                          // вернуть все
  newParty(): void;                         // вторая партия идёт без подсказок
}

function load(): Memory {
  try {
    const record = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (Array.isArray(record?.seen) && typeof record.off === 'boolean') return { seen: record.seen, off: record.off };
  } catch { /* битая запись — всё равно что нет */ }
  return { seen: [], off: false };
}

export function hintMemory(): Hints {
  let memory = load();
  const write = (): void => {
    try {
      localStorage.setItem(KEY, JSON.stringify(memory));
    } catch { /* не записалось: помним, пока открыта страница */ }
  };
  const mute = (): void => {
    memory.off = true;
    write();
  };
  return {
    wants: (id) => !memory.off && !memory.seen.includes(id),
    fresh: () => memory.seen.length === 0,
    restorable: () => memory.off || memory.seen.length > 0,
    close(id) {
      if (memory.seen.includes(id)) return;
      memory.seen.push(id);
      write();
    },
    mute,
    restore() {
      memory = { seen: [], off: false };
      write();
    },
    newParty() {
      // Хоть одну уже видели — значит, первая партия была.
      if (memory.seen.length) mute();
    },
  };
}
