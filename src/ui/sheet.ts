// Окно поверх поля — одно на бросок, договор и просьбу соседа. Пока открыто, поле под
// ним не нажимается.

import type { Case, Game } from '../rules/types.ts';
import { THICKNESS } from './case.ts';
import { el, fill, within } from './dom.ts';
import type { WindowHint } from './hints.ts';
import { caseText, signed, signsWords } from './words.ts';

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
  redrawn(): void;                          // в окне сменилась часть: знак советчика — на новую кнопку
  step(): string | null;                    // какое окно открыто
  press(): void;                            // за игрока: ответ из совета, а если не спрашивают — закрыть
  hint(...ids: WindowHint[]): HTMLElement[]; // подсказка первой партии, в панели окна: одна, первая из непоказанных
}

// Советчик в окне: его слова — сразу под заголовком, его знак — на кнопке ответа.
export interface SheetAdvice { inWindow(step: string): HTMLElement[]; markWindow(sheet: HTMLElement): HTMLElement | null }

// Полоса наблюдения: она над окном и нажимается, даже когда окно открыто.
export interface SheetWatch { node: HTMLElement; on(): boolean; shown(): void }

// Окна-вопросы, на которые отвечает советчик, когда игрок смотрит.
export const ANSWERS: readonly string[] = ['gamble', 'seal', 'safeSeal', 'defence', 'consent', 'take'];
// …а это — лист снизу: поле над ним видно, по нему и выбирают.
const LOW: readonly string[] = ['take'];

export function sheetWindow(screen: HTMLElement, does: SheetDoes, hint: Sheet['hint'], advice: SheetAdvice, watch: SheetWatch): Sheet {
  const sheet = el('div', 'sheet');
  sheet.id = 'window';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-labelledby', 'windowTitle');
  const shade = el('div', 'shade', sheet);

  let held = false;
  let onBack: () => void = () => {};
  let advised: HTMLElement | null = null;   // кнопка из совета, к которой ещё не прокрутили
  let answer: HTMLElement | null = null;    // она же — ответ, пока окно открыто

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
    // …или экран сменил размер, а окно открыто: ответ из совета снова на виду.
    placed() {
      if (shade.parentNode) advised = answer;
      reveal();
    },
    hold() {
      if (held) return;
      held = true;
      does.ask(() => { held = false; onBack(); });
    },
    show(step, title, back, ...children) {
      if (!shade.parentNode) {
        for (const node of screen.children) if (node !== watch.node) node.setAttribute('inert', '');
        screen.append(shade);
      }
      sheet.dataset.step = step;
      shade.className = LOW.includes(step) ? 'shade low' : 'shade';
      sheet.setAttribute('aria-modal', String(!watch.on()));
      onBack = back;
      const heading = el('h2', '', title);
      heading.id = 'windowTitle';
      heading.tabIndex = -1;
      fill(sheet, heading, ...advice.inWindow(step), ...children);
      advised = answer = advice.markWindow(sheet);
      // Смотрят — отвечает советчик: чужих кнопок здесь не нажать.
      if (watch.on() && ANSWERS.includes(step)) sheet.querySelector('.bar')?.setAttribute('inert', '');
      sheet.scrollTop = 0;
      reveal();
      window.setTimeout(() => { if (!watch.node.contains(document.activeElement)) heading.focus({ preventScroll: true }); });
      watch.shown();
    },
    redrawn() {
      advised = answer = advice.markWindow(sheet);
      reveal();
      watch.shown();
    },
    step: () => (shade.parentNode ? sheet.dataset.step! : null),
    press() {
      const node = (answer ?? ['closeWindow', 'closeCard', 'hurry'].map((id) => within(sheet, id)).find(Boolean)) as HTMLButtonElement | undefined;
      if (!node) return;
      node.disabled = false;                // защита от второго нажатия — для пальца
      node.click();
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
  [el('b', '', caseText(g, c).name), el('span', 'small', `№ ${c.id}, ${THICKNESS[c.thickness] ?? ''}${c.extra ? `, подписей ${signsWords(c)}` : ''}`)];
