// Где на карте встать жетонам ходов: у своего места, не на выбранном звере, не на чужом
// участке и не друг на друге. Чистая геометрия: рисует и нажимает board.ts.

import type { Point } from './svg.ts';

export interface Rect { x: number; y: number; w: number; h: number }

// Жетон: размер, куда хочется встать и место, у которого он обязан остаться.
export interface Want { width: number; height: number; anchor: Point; home: Rect; of: string }

// Что лежит на карте: cost — во сколько обойдётся закрыть единицу площади; of — чьё место:
// своим жетонам оно не помеха.
export interface Block { rect: Rect; cost: number; of?: string }

export interface Seat extends Point { touch: Rect }

const STEP = 4, REACH = 26;                  // шаг примерки; на сколько можно выйти за своё место
const NEVER = 1e5, AWAY = 0.6, OUTSIDE = 0.25; // закрыть нельзя; единица в сторону от желаемого и вне своего места

export const around = (p: Point, width: number, height: number): Rect => ({ x: p.x - width / 2, y: p.y - height / 2, w: width, h: height });
export function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

// finger — высота места для пальца: она больше самого жетона. beast — выбранный зверь.
export function arrange(wants: readonly Want[], blocks: readonly Block[], beast: Rect | null, size: { width: number; height: number }, finger: number, k: number): Seat[] {
  const step = STEP * k, reach = REACH * k;
  const placed: { body: Rect; touch: Rect }[] = [];
  const touchOf = (p: Point, one: Want): Rect => around(p, Math.max(one.width, finger), Math.max(one.height, finger));

  const seats = wants.map((one): Point => {
    const edge = { x: one.width / 2 + 3, y: one.height / 2 + 2 };
    let best: Point = one.anchor, least = Infinity;
    const cost = (p: Point): number => {
      const body = around(p, one.width, one.height), touch = touchOf(p, one);
      let sum = Math.hypot(p.x - one.anchor.x, p.y - one.anchor.y) * AWAY + (one.width * one.height - overlap(body, one.home)) * OUTSIDE;
      for (const other of placed) {
        const over = overlap(body, other.touch) + overlap(touch, other.body);
        if (over) sum += NEVER + over;
      }
      if (beast) {
        const over = overlap(body, beast);
        sum += (over ? NEVER + over : 0) + overlap(touch, beast);
      }
      for (const { rect, cost: price, of } of blocks) if (of !== one.of) sum += (overlap(body, rect) + overlap(touch, rect) * 0.15) * price;
      return sum;
    };
    const lowX = Math.max(edge.x, one.home.x - reach), highX = Math.min(size.width - edge.x, one.home.x + one.home.w + reach);
    const lowY = Math.max(edge.y, one.home.y - reach), highY = Math.min(size.height - edge.y, one.home.y + one.home.h + reach);
    const start = { x: Math.min(highX, Math.max(lowX, one.anchor.x)), y: Math.min(highY, Math.max(lowY, one.anchor.y)) };
    for (let x = start.x - Math.floor((start.x - lowX) / step) * step; x <= highX; x += step) {
      for (let y = start.y - Math.floor((start.y - lowY) / step) * step; y <= highY; y += step) {
        const now = cost({ x, y });
        if (now < least) [best, least] = [{ x, y }, now];
      }
    }
    placed.push({ body: around(best, one.width, one.height), touch: touchOf(best, one) });
    return best;
  });

  // Тесно — место для пальца уступает соседнему жетону: на чужой рисунок оно не заходит.
  return seats.map((p, i) => {
    const { body, touch } = placed[i]!;
    let top = touch.y, bottom = touch.y + touch.h;
    placed.forEach((other, j) => {
      if (i === j || !overlap(touch, other.body)) return;
      if (other.body.y + other.body.h / 2 < p.y) top = Math.min(body.y, Math.max(top, other.body.y + other.body.h));
      else bottom = Math.max(body.y + body.h, Math.min(bottom, other.body.y));
    });
    return { ...p, touch: { x: touch.x, y: top, w: touch.w, h: bottom - top } };
  });
}
