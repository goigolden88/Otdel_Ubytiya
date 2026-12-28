// Наблюдение (У-19): за участок игрока ходит советчик, а игрок смотрит. Здесь — полоса с
// кнопками и часы: когда пора делать следующий шаг. Какой это шаг, знает поле (game.ts), и
// берёт его из того же совета, что на экране. Счётчик один: пока он стоит, стоит и партия.

import type { AdviceMemory } from '../advice.ts';
import type { Party } from '../party.ts';
import { screenLock } from './awake.ts';
import { button, el } from './dom.ts';

// Сколько ждать перед шагом: на взгляд, на каждый знак текста и самое большее. На первой
// скорости фраза успевает прочитаться, на третьей — видно только карту.
export const PACES = [
  { look: 1200, letter: 45, most: 12_000, haste: 1 },
  { look: 900, letter: 14, most: 4500, haste: 1.7 },
  { look: 700, letter: 0, most: 700, haste: 3 },
] as const;
// Раньше этого «Один ход» не слушает: второе нажатие подряд — о ходе, которого ещё не видели.
export const STEP_GUARD_MS = 500;

export interface WatchDoes {
  step(): void;                             // сделать следующий шаг
  look(): void;                             // «Дальше»: вернуть на лист совет, если смотрели другое
  changed(): void;                          // пауза или продолжение: строка о них говорит
  self(): void;                             // играть самому
}

export interface Watch {
  readonly node: HTMLElement;
  on(): boolean;                            // за меня ходит советчик
  haste(): number;                          // во сколько раз быстрее ехать по карте
  pause(): void;
  start(): void;
  follow(letters: number | null): void;     // показали новое, и столько в нём знаков; null — следующее покажут без нас
  stop(): void;                             // с поля ушли
}

export function watchBar(screen: HTMLElement, party: Party, view: { paused: boolean }, memory: AdviceMemory | null, does: WatchDoes): Watch {
  const awake = screenLock();
  let timer = 0, shownAt = -Infinity, letters: number | null = null, listening = false, left = false;
  const on = (): boolean => party.watch === true && memory !== null && party.game.result === null;
  const running = (): boolean => on() && !view.paused && !document.hidden;

  const pause = button('watchPause', '', 'main', () => {
    if (view.paused) go();
    else rest();
  });
  const step = button('watchStep', 'Один ход', 'plain', () => {
    if (!view.paused) rest();
    if (Date.now() - shownAt >= STEP_GUARD_MS) does.step();
  });
  const pace = button('watchPace', '', 'plain', () => {
    memory!.hurry((memory!.pace() + 1) % PACES.length);
    follow(letters);
  });
  const self = button('watchSelf', 'Играть самому', 'plain', does.self);
  const node = el('div', 'watch-bar', pause, step, pace, self);
  node.id = 'watchBar';
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', 'Наблюдение');

  function draw(): void {
    node.hidden = !on();
    listen(on());
    pause.textContent = view.paused ? 'Дальше' : 'Пауза';
    const at = (memory?.pace() ?? 0) + 1;
    pace.textContent = `Скорость ${at}`;
    pace.setAttribute('aria-label', `Скорость ${at} из ${PACES.length}, сменить`);
    awake(running());
  }

  function follow(next: number | null): void {
    window.clearTimeout(timer);
    if (left) return;                       // движение доиграло уже после ухода с поля
    letters = next;
    shownAt = Date.now();
    draw();
    if (next === null || !running()) return;
    const { look, letter, most } = PACES[memory!.pace()]!;
    timer = window.setTimeout(() => { if (screen.isConnected && running()) does.step(); }, Math.min(most, look + letter * next));
  }

  function rest(): void {
    if (!on() || view.paused) return;
    window.clearTimeout(timer);
    view.paused = true;
    draw();
    does.changed();
  }
  function go(): void {
    view.paused = false;
    follow(letters);
    does.changed();
    does.look();
  }

  // Страницу скрыли — часы стоят; вернулись — время на чтение даётся заново.
  const seen = (): void => {
    if (document.hidden) {
      window.clearTimeout(timer);
      awake(false);
    } else follow(letters);
  };
  // Документ переживает поле: слушаем его, только пока смотрят, иначе он держал бы каждое.
  function listen(wanted: boolean): void {
    if (wanted === listening) return;
    listening = wanted;
    if (wanted) document.addEventListener('visibilitychange', seen);
    else document.removeEventListener('visibilitychange', seen);
  }

  return {
    node, on, follow, pause: rest,
    haste: () => (on() ? PACES[memory!.pace()]!.haste : 1),
    start() {
      party.watch = true;
      view.paused = false;
    },
    stop() {
      left = true;
      window.clearTimeout(timer);
      awake(false);
      listen(false);
    },
  };
}
