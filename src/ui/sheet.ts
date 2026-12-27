// Окно поверх поля — одно на бросок, договор и просьбу соседа. Пока открыто, поле под
// ним не нажимается.

import type { Case, Game } from '../rules/types.ts';
import { THICKNESS } from './case.ts';
import { el, fill } from './dom.ts';
import { caseText, signed } from './words.ts';

// Кнопка следующего окна встаёт под палец: второе быстрое нажатие её не нажмёт.
export const GUARD_MS = 400;

export interface SheetDoes {
  ask(close: () => void): void;             // окно закрывает и «Назад»
  answered(): void;
}

export interface Sheet {
  readonly shade: HTMLElement;
  show(step: string, title: string, back: () => void, ...children: (Node | string)[]): void;
  placed(): void;                           // экран встал на страницу: окно могло открыться раньше
  hold(): void;                             // «Назад» закрывает окно, а не поле
  close(): void;
  hint(id: 'seal' | 'consent'): HTMLElement[]; // подсказка первой партии, в панели окна
}

// Советчик в окне: его слова — сразу под заголовком, его знак — на кнопке ответа.
export interface SheetAdvice { inWindow(step: string): HTMLElement[]; markWindow(sheet: HTMLElement): HTMLElement | null }

export function sheetWindow(screen: HTMLElement, does: SheetDoes, hint: Sheet['hint'], advice: SheetAdvice): Sheet {
  const sheet = el('div', 'sheet');
  sheet.id = 'window';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-labelledby', 'windowTitle');
  const shade = el('div', 'shade', sheet);

  let held = false;
  let onBack: () => void = () => {};
  let advised: HTMLElement | null = null;   // кнопка из совета, к которой ещё не прокрутили

  // Кнопка из совета ниже края — окно сразу встаёт так, чтобы её было видно.
  function reveal(): void {
    const button = advised, bar = sheet.querySelector('.bar');
    if (!button || !sheet.clientHeight) return; // окна ещё нет на странице
    advised = null;
    if (bar?.contains(button)) return;
    const end = (bar ?? sheet).getBoundingClientRect(), under = button.getBoundingClientRect().bottom + 8 - (bar ? end.top : end.bottom);
    if (under > 0) sheet.scrollTop += under;
  }

  return {
    shade,
    hint,
    placed: reveal,
    hold() {
      if (held) return;
      held = true;
      does.ask(() => { held = false; onBack(); });
    },
    show(step, title, back, ...children) {
      if (!shade.parentNode) {
        for (const node of screen.children) node.setAttribute('inert', '');
        screen.append(shade);
      }
      sheet.dataset.step = step;
      onBack = back;
      const heading = el('h2', '', title);
      heading.id = 'windowTitle';
      heading.tabIndex = -1;
      fill(sheet, heading, ...advice.inWindow(step), ...children);
      advised = advice.markWindow(sheet);
      sheet.scrollTop = 0;
      reveal();
      window.setTimeout(() => heading.focus({ preventScroll: true }));
    },
    close() {
      shade.remove();
      for (const node of screen.children) node.removeAttribute('inert');
      if (!held) return;
      held = false;
      does.answered();
    },
  };
}

// ── Части окон ──

export function late(node: HTMLButtonElement): HTMLButtonElement {
  node.disabled = true;
  window.setTimeout(() => { node.disabled = false; }, GUARD_MS);
  return node;
}

export const term = (label: string, amount: number): HTMLElement =>
  el('li', 'term', el('span', '', label), el('b', 'worth', signed(amount)));

export const caseFacts = (g: Game, c: Case): HTMLElement[] =>
  [el('b', '', caseText(g, c).name), el('span', 'small', `№ ${c.id}, ${THICKNESS[c.thickness] ?? ''}`)];
