// Память устройства: одна запись — номер вида и то, что дали сохранить (У-08). Что
// внутри, здесь не знают. Хранилище закрыто или переполнено — игра идёт без него.

const KEY = 'ou_game';
// Меняется вместе с видом партии так, что старую запись уже не продолжить.
const KIND = 1;

export function save(value: unknown): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ kind: KIND, value }));
  } catch { /* не записалось: партия живёт до закрытия страницы */ }
}

// null — записи нет, она битая или незнакомого вида.
export function load(): unknown {
  try {
    const record = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return record?.kind === KIND ? record.value ?? null : null;
  } catch {
    return null;
  }
}

export function erase(): void {
  try {
    localStorage.removeItem(KEY);
  } catch { /* стирать нечего */ }
}
