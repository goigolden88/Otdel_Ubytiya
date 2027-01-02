// Что телефон помнит о комнатах: ключи мест — по коду комнаты — и имя, которым человек назвался. Запись
// своя (`ou_rooms`): партии на этом телефоне она не касается. Хранилище закрыто — помним до закрытия
// страницы.

const KEY = 'ou_rooms';
// Сервер держит начатую партию сутки без людей; старше — комнаты уже нет.
const LIFE_MS = 24 * 60 * 60_000, LIMIT = 8;

interface Seat { code: string; key: string; at: number }
interface Memory { name: string; seats: Seat[] }

export interface RoomMemory {
  name(): string;
  call(name: string): void;
  key(code: string): string | null;
  keep(code: string, key: string): void;
  forget(code: string): void;
  last(): string | null;                    // код последней комнаты, где есть место
}

const isSeat = (x: Partial<Seat> | null): x is Seat =>
  typeof x?.code === 'string' && typeof x.key === 'string' && typeof x.at === 'number';

function load(): Memory {
  try {
    const record = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (typeof record?.name === 'string' && Array.isArray(record.seats)) return { name: record.name, seats: record.seats.filter(isSeat) };
  } catch { /* битая запись — всё равно что нет */ }
  return { name: '', seats: [] };
}

export function roomMemory(now: () => number = Date.now): RoomMemory {
  let shut: Memory | null = null;           // хранилище не пишет — держим здесь
  // Читается каждый раз: комнату могла завести другая вкладка.
  const read = (): Memory => {
    const { name, seats } = shut ?? load();
    return { name, seats: seats.filter(({ at }) => now() - at < LIFE_MS) };
  };
  const write = (next: Memory): void => {
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
      shut = null;
    } catch {
      shut = next;
    }
  };
  return {
    name: () => read().name,
    call: (name) => write({ ...read(), name }),
    key: (code) => read().seats.find((one) => one.code === code)?.key ?? null,
    keep(code, key) {
      const { name, seats } = read();
      write({ name, seats: [{ code, key, at: now() }, ...seats.filter((one) => one.code !== code)].slice(0, LIMIT) });
    },
    forget(code) {
      const { name, seats } = read();
      if (seats.some((one) => one.code === code)) write({ name, seats: seats.filter((one) => one.code !== code) });
    },
    last: () => read().seats[0]?.code ?? null,
  };
}
