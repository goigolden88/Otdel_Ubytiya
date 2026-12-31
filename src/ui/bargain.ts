// Условия одной сделки рядом — на листе под картой и в окне «Кому»: на кнопке — сколько
// баллов сразу, под бледной — почему нельзя. Что можно и почём, решает offers.ts.

import { button, el } from './dom.ts';
import type { Condition } from './offers.ts';
import { signed } from './words.ts';

export interface Choice extends Condition { id: string; run(): void }

// ready — последняя правка кнопки, которую можно нажать: в окне она оживает не сразу.
export function bargain(list: readonly Choice[], ready = (node: HTMLButtonElement): HTMLButtonElement => node): HTMLElement {
  const [first] = list, common = first && first.why !== null && list.every(({ why }) => why === first.why);
  const buttons = list.map(({ id, label, gain, why, run }) => {
    const node = button(id, `${label} `, why === null ? 'main' : 'plain', run);
    node.append(el('span', 'sum', `· ${signed(gain)}`));
    if (why === null) return ready(node);
    node.disabled = true;
    node.title = why;
    return node;
  });
  // Три — в ряд или столбцом, по ширине места: причина стоит под своей кнопкой.
  if (list.length > 2) {
    const words = (why: string | null) => (why === null || common ? [] : [el('p', 'small why', why)]);
    return el('div', 'bargain three', ...buttons.map((node, i) => el('div', 'way', node, ...words(list[i]!.why))), ...(common ? [el('p', 'small why both', first.why!)] : []));
  }
  // Мешает одно и то же — сказано один раз.
  const reasons = common ? [el('p', 'small why both', first.why!)]
    : list.flatMap(({ why }, i) => (why === null ? [] : [el('p', `small why ${i ? 'right' : 'left'}`, why)]));
  return el('div', 'bargain', ...buttons, ...reasons);
}
