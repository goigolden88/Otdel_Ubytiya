// Память о «Что нового»: одна запись `ou_news` — день последней открытой записи. Памяти
// нет — новой считается только последняя.
import type { News } from './data/news.ts';

const KEY = 'ou_news';

export function unseen(list: readonly News[], seen: string | null): string[] {
  const at = list.findIndex((one) => one.day === seen);
  return list.slice(0, at < 0 ? 1 : at).map((one) => one.day);
}

export function seenNews(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function markNews(list: readonly News[]): void {
  try {
    localStorage.setItem(KEY, list[0]?.day ?? '');
  } catch { /* не записалось: пометка останется */ }
}
