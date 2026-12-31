// Память о подсказках под мышью (У-33): одна запись `ou_tips` — отключены ли. Записи нет или
// хранилище закрыто — включены; выбор помним до закрытия страницы.

const KEY = 'ou_tips';

export interface TipsMemory {
  on(): boolean;
  choose(on: boolean): void;
}

function load(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function tipsMemory(): TipsMemory {
  let on = load();
  return {
    on: () => on,
    choose(next) {
      on = next;
      try {
        localStorage.setItem(KEY, on ? 'on' : 'off');
      } catch { /* не записалось: помним, пока открыта страница */ }
    },
  };
}
