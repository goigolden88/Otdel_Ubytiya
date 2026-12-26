// Рисунок в коде: сборка SVG без innerHTML и «рука» — дрожь линии и россыпь без случая
// партии. Один и тот же номер даёт один и тот же рисунок.

const SVG = 'http://www.w3.org/2000/svg';
type Attributes = Readonly<Record<string, string | number>>;

export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K, attributes: Attributes = {}, ...children: (Node | string)[]
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
}

// Мазок: класс (заливка и линия — в map.css) и контур.
export type Stroke = readonly [string, string];

export const strokes = (list: readonly Stroke[]): SVGPathElement[] =>
  list.map(([name, d]) => svg('path', { class: name, d }));

export const group = (name: string, ...children: (Node | string)[]): SVGGElement =>
  svg('g', name ? { class: name } : {}, ...children);

export const at = (x: number, y: number, scale: number, ...children: Node[]): SVGGElement =>
  svg('g', { transform: `translate(${n(x)} ${n(y)})${scale === 1 ? '' : ` scale(${n(scale)})`}` }, ...children);

export const n = (x: number): string => String(Math.round(x * 100) / 100);

// Круг и овал контуром: в списке мазков всё — контуры.
export const oval = (x: number, y: number, rx: number, ry = rx): string =>
  `M${n(x - rx)} ${n(y)}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;

export const box = (x: number, y: number, w: number, h: number): string => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`;

export function text(name: string, x: number, y: number, size: number, words: string, anchor = 'start'): SVGTextElement {
  return svg('text', { class: name, x: n(x), y: n(y), 'font-size': n(size), 'text-anchor': anchor }, words);
}

// ── Рука ──

export type Hand = () => number;             // от нуля до единицы, каждый раз следующее

export function hand(seed: number): Hand {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Point { x: number; y: number }

// Плавная линия через точки.
export function curve(points: readonly Point[], closed = false): string {
  const count = points.length;
  const p = (i: number): Point => points[closed ? (i + count) % count : Math.max(0, Math.min(count - 1, i))]!;
  let d = `M${n(p(0).x)} ${n(p(0).y)}`;
  for (let i = 0; i < (closed ? count : count - 1); i++) {
    const [a, b, c, e] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
    d += `C${n(b.x + (c.x - a.x) / 6)} ${n(b.y + (c.y - a.y) / 6)} ${n(c.x - (e.x - b.x) / 6)} ${n(c.y - (e.y - b.y) / 6)} ${n(c.x)} ${n(c.y)}`;
  }
  return closed ? `${d}Z` : d;
}

// Пятно неправильной формы: прямоугольник со скруглением, обведённый живой рукой.
export function patch(cx: number, cy: number, rx: number, ry: number, next: Hand, rough = 0.06): string {
  const points: Point[] = [], steps = 18, square = 3.4;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), k = 1 + (next() - 0.5) * 2 * rough;
    points.push({
      x: cx + Math.sign(c) * Math.abs(c) ** (2 / square) * rx * k,
      y: cy + Math.sign(s) * Math.abs(s) ** (2 / square) * ry * k,
    });
  }
  return curve(points, true);
}
