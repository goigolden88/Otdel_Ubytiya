// Случай партии: только из переданного зерна. Состояние — одно целое число, его
// можно положить в сохранение и продолжить с того же места.

// draw — другой источник вместо зерна, число [0, 1): им пользуется сервер комнаты. В запись он не идёт.
export interface Random { state: number; draw?: () => number }

export function createRandom(seed: number): Random {
  return { state: seed >>> 0 };
}

// mulberry32: число [0, 1). Меняет r.state.
export function next(r: Random): number {
  if (r.draw) return r.draw();
  r.state = (r.state + 0x6d2b79f5) >>> 0;
  let t = r.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function below(r: Random, limit: number): number {
  return Math.floor(next(r) * limit);
}

export const DIE_FACES = 6;

export function rollDie(r: Random): number {
  return below(r, DIE_FACES) + 1;
}

export function shuffle<T>(r: Random, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = below(r, i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function sample<T>(r: Random, items: readonly T[], count: number): T[] {
  return shuffle(r, items).slice(0, count);
}

// Карты с числом копий — в развёрнутую колоду.
export function deck<T extends { count: number }>(cards: readonly T[]): T[] {
  return cards.flatMap((card) => Array.from({ length: card.count }, () => card));
}
