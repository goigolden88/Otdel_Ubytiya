// Кубик на экране: грань и бросок. Что выпало, решено и записано раньше: здесь только показ.

import { button, el, fill } from './dom.ts';
import type { Sheet } from './sheet.ts';

const ROLL_MS = 900;
const FACE_MS = 90;

export const calm = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const SVG = 'http://www.w3.org/2000/svg';
const PIPS: readonly (readonly [number, number])[][] = [
  [[24, 24]],
  [[14, 14], [34, 34]],
  [[14, 14], [24, 24], [34, 34]],
  [[14, 14], [34, 14], [14, 34], [34, 34]],
  [[14, 14], [34, 14], [24, 24], [14, 34], [34, 34]],
  [[14, 12], [34, 12], [14, 24], [34, 24], [14, 36], [34, 36]],
];

export function dieFace(n: number): Element {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('class', 'die');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `На кубике ${n}`);
  const add = (tag: string, attributes: Record<string, number>) => {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
    svg.append(node);
  };
  add('rect', { x: 2, y: 2, width: 44, height: 44, rx: 7 });
  for (const [cx, cy] of PIPS[n - 1]!) add('circle', { cx, cy, r: 4.5 });
  return svg;
}

// Бросок в окне: кубик крутится, потом settle. Нажатие в любом месте торопит.
export function dieRoller(screen: HTMLElement, sheet: Sheet): (settle: () => void) => void {
  let hurry: (() => void) | null = null;
  // Раньше кнопок окна: нажатие, открывшее шаг, не ускоряет его же.
  sheet.shade.addEventListener('click', () => hurry?.(), true);
  return (settle) => {
    if (calm()) return settle();
    const face = el('div', 'die-box rolling', dieFace(1));
    face.setAttribute('aria-hidden', 'true');
    let shown = 1;
    const spin = window.setInterval(() => fill(face, dieFace((shown++ % 6) + 1)), FACE_MS);
    const timer = window.setTimeout(() => hurry?.(), ROLL_MS);
    hurry = () => {
      hurry = null;
      window.clearInterval(spin);
      window.clearTimeout(timer);
      if (screen.isConnected) settle();
    };
    // «Назад» до итога не уводит с поля, а только торопит.
    sheet.show('roll', 'Кубик брошен', () => { sheet.hold(); hurry?.(); }, face,
      el('div', 'bar', el('div', 'bar-buttons', button('hurry', 'Не ждать', 'plain', () => {}))));
  };
}
