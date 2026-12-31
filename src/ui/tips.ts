// Подсказка под мышью: что это за предмет и что с ним делают (У-33). Одно место на всю карту:
// рисунок несёт только ключ (data-tip), слова — в map-words.ts. Мышь ловим сами: поверх рисунков
// лежат прямоугольники нажатий, и до <title> под ними она не доходит. Палец подсказок не
// вызывает. С клавиатуры — у того, на чём стоят, а стрелки перебирают предметы вокруг.

import type { TipsMemory } from '../tips.ts';
import { el } from './dom.ts';
import type { Tip } from './map-words.ts';

const REST_MS = 350;                        // мышь остановилась — значит, спрашивает
const AGAIN_MS = 300;                       // только что читали другую — следующая сразу
const AWAY = Array.from({ length: 40 }, (_, i) => 8 + i * 10); // насколько отойти от предмета
const EDGE = 6;                             // от края экрана
// Во что встаёт закрыть: сам предмет и кнопки — нельзя, зверя — жаль, и отходить далеко — тоже.
const SELF = 1e5, FAR = 30;
const SPARE: readonly (readonly [string, number])[] = [['.pill, button, #hint', 2e4], ['.token.can, .owed-token', 0]];

export interface Tips { drop(): void }

type Box = { left: number; top: number; right: number; bottom: number };
const area = (r: Box): number => (r.right - r.left) * (r.bottom - r.top);
const overlap = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

// words — что сказать о ключе; пусто — молчим. busy — карта движется.
export function mapTips(screen: HTMLElement, memory: TipsMemory | null, words: (key: string) => Tip | null, busy: () => boolean): Tips {
  let node: HTMLElement | null = null, key = '', wanted = '', timer = 0, closedAt = -Infinity;
  let keys = false;                         // последней трогали клавиатуру, а не мышь
  let round: { from: Element; at: number } | null = null; // стрелками — вокруг выбранного

  function drop(): void {
    window.clearTimeout(timer);
    if (node) closedAt = Date.now();
    node?.remove();
    node = null;
    key = wanted = '';
  }

  const things = (within: Element = screen): Element[] => [...within.querySelectorAll('[data-tip]')];
  const keyOf = (one: Element): string => (one as HTMLElement).dataset.tip!;

  // Самый мелкий из предметов под мышью. Жетоны — поверх всего, окна — не карта.
  function under(target: Element, x: number, y: number): Element | null {
    if (!target.closest('.map-box, .quarter-card')) return null;
    const top = target.closest('.pill, .quarter-card');
    if (top) return top;
    let best: Element | null = null, least = Infinity;
    for (const one of things()) {
      const r = one.getBoundingClientRect(), size = area(r);
      if (size > 0 && size < least && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) [best, least] = [one, size];
    }
    return best;
  }

  // Рисунок, а не поле для пальца вокруг него: у участка — дом, у зоны — постройка.
  function anchor(target: Element, x: number, y: number): Box {
    const same = things().find((one) => keyOf(one) === keyOf(target)) ?? target, r = same.getBoundingClientRect();
    // Дорожка длинная: показываем там, где мышь.
    return keyOf(target) === 'track' ? { left: x - 4, right: x + 4, top: Math.min(y, r.top + 4), bottom: Math.max(y, r.top + 4) } : r;
  }

  function show(target: Element, x: number, y: number): void {
    const said = words(keyOf(target));
    if (!said || busy()) return;
    drop();
    key = wanted = keyOf(target);
    node = el('div', 'tip', el('b', '', said.name), ...(said.now ? [el('p', 'tip-now', said.now)] : []), el('p', '', said.means));
    node.id = 'tip';
    node.setAttribute('role', 'tooltip');
    if (keys) node.setAttribute('aria-live', 'polite');
    screen.append(node);
    stand(node, anchor(target, x, y));
  }

  // Рядом с предметом, целиком на экране, и так, чтобы меньше закрыть нужного.
  function stand(tip: HTMLElement, at: Box): void {
    const field = screen.getBoundingClientRect(), { width, height } = tip.getBoundingClientRect();
    const spare = SPARE.flatMap(([which, cost]) => [...screen.querySelectorAll(which)].map((one) => ({ r: one.getBoundingClientRect(), cost })));
    // Вокруг предмета, сначала вплотную; тесно — шаг за шагом дальше.
    const sides = AWAY.flatMap((gap) => {
      const above = at.top - gap - height, below = at.bottom + gap, before = at.left - gap - width, after = at.right + gap;
      const across = [(at.left + at.right - width) / 2, at.right - width, at.left], along = [(at.top + at.bottom - height) / 2, at.bottom - height, at.top];
      return [...[above, below].flatMap((y) => [...across, before, after].map((x) => [x, y, gap])), ...[after, before].flatMap((x) => along.map((y) => [x, y, gap]))];
    });
    let best = { left: 0, top: 0 }, least = Infinity;
    for (const [x, y, gap] of sides) {
      const left = Math.max(field.left + EDGE, Math.min(field.right - width - EDGE, x!)), top = Math.max(field.top + EDGE, Math.min(field.bottom - height - EDGE, y!));
      const own = { left, top, right: left + width, bottom: top + height };
      const cost = (overlap(own, at) && SELF) + gap! * FAR + spare.reduce((sum, { r, cost: price }) => {
        const hidden = overlap(own, r);
        return sum + (hidden && hidden + price);
      }, 0);
      if (cost < least) [best, least] = [{ left, top }, cost];
    }
    tip.style.left = `${best.left - field.left}px`;
    tip.style.top = `${best.top - field.top}px`;
  }

  screen.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || e.buttons || !memory?.on()) return drop();
    keys = false;
    const target = under(e.target as Element, e.clientX, e.clientY), next = target ? keyOf(target) : '';
    if (next && next === key) return;       // читают — не дёргаем
    const { clientX: x, clientY: y } = e, soon = node !== null || Date.now() - closedAt < AGAIN_MS;
    if (node && next !== key) drop();
    window.clearTimeout(timer);
    wanted = next;
    if (target) timer = window.setTimeout(() => { if (wanted === next && target.isConnected) show(target, x, y); }, soon ? 60 : REST_MS);
  });
  for (const gone of ['pointerdown', 'pointerleave', 'wheel'] as const) screen.addEventListener(gone, () => { keys = false; drop(); }, { passive: true });

  // ── Клавиатура ──

  const middle = (one: Element): [number, number] => {
    const r = one.getBoundingClientRect();
    return [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
  };
  const held = (target: EventTarget | null): Element | null => (target as Element | null)?.closest?.('.map-box [data-tip], .quarter-card') ?? null;

  screen.addEventListener('focusin', (e) => {
    const target = keys && memory?.on() ? held(e.target) : null;
    if (!target) return drop();
    round = null;
    show(target, ...middle(target));
  });
  screen.addEventListener('keydown', (e) => {
    keys = true;
    // Escape сперва закрывает подсказку, а уже следующий уводит на титул.
    if (e.key === 'Escape') {
      if (node) e.stopPropagation();
      return drop();
    }
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0, from = held(e.target);
    if (!step || !from || !memory?.on()) return;
    // Что лежит на этом месте — по одному; одинаковые (дом и табличка) — один раз.
    const all = things(from.closest('[id^="yard-"], [id^="zone-"]') ?? from.closest('.map-box') ?? screen).filter((one, i, list) =>
      area(one.getBoundingClientRect()) > 0 && list.findIndex((other) => keyOf(other) === keyOf(one)) === i && words(keyOf(one)));
    if (!all.length) return;
    e.preventDefault();
    const was = round?.from === from ? round.at : all.findIndex((one) => keyOf(one) === keyOf(from));
    round = { from, at: (was + step + all.length) % all.length };
    show(all[round.at]!, ...middle(all[round.at]!));
  });
  screen.addEventListener('focusout', drop);

  return { drop };
}
