// Наблюдение (У-19): за участок игрока ходит советчик, а игрок смотрит. Здесь — полоса с
// кнопками и часы: когда пора делать следующий шаг. Какой это шаг, знает поле (game.ts), и
// берёт его из того же совета, что на экране. Счётчик один: пока он стоит, стоит и партия.

import type { Party } from '../party.ts';
import { screenLock } from './awake.ts';
import { button, el } from './dom.ts';

// Сколько ждать перед шагом: на взгляд и на каждый знак текста, сколько бы его ни было (У-20).
// В обычном режиме успевают пробежать глазами — вчитаться можно на паузе; в быстром видно только карту.
export const PACES = [
  { name: 'обычный', look: 900, letter: 22, haste: 1.5 },
  { name: 'быстрый', look: 450, letter: 0, haste: 3 },
] as const;
export const FRESH_MS = 2500;               // стали смотреть — сперва осмотреться
// Второе нажатие подряд — не о том, что появилось под пальцем только что.
export const STEP_GUARD_MS = 500;
const SAY_MS = 100;                         // читалка замечает перемену, а не то, что уже стояло

// Живёт дольше поля: ушли в «Правила» и вернулись — та же пауза и тот же режим.
export interface WatchView {
  paused: boolean;
  pace: number;                             // режим из PACES
  fresh: boolean;                           // советчик ещё не ходил
}

export interface WatchDoes {
  step(): void;                             // сделать следующий шаг
  look(): void;                             // «Продолжить»: вернуть на лист совет, если смотрели другое
  changed(): void;                          // пауза или продолжение: строка о них говорит
  self(): void;                             // играть самому
}

export interface Watch {
  readonly node: HTMLElement;
  on(): boolean;                            // за меня ходит советчик
  haste(): number;                          // во сколько раз быстрее ехать по карте
  pause(): void;
  start(): void;
  end(): void;                              // дальше — сам игрок
  // Показали новое: сколько в нём знаков (null — следующее покажут без нас), что сказать
  // читалке и показали ли на самом поле.
  follow(letters: number | null, speech: string, onField: boolean): void;
  stop(): void;                             // с поля ушли
}

// can — есть ли кому ходить: без памяти о советчике поле обычное.
export function watchBar(screen: HTMLElement, party: Party, view: WatchView, can: boolean, does: WatchDoes): Watch {
  const awake = screenLock();
  let timer = 0, saying = 0, shownAt = -Infinity, bornAt = -Infinity, toggledAt = -Infinity, listening = false, left = false;
  let letters: number | null = null, extra = 0, said = '';
  const on = (): boolean => party.watch === true && can && party.game.result === null;
  const running = (): boolean => on() && !view.paused && !document.hidden;
  const since = (at: number): number => Date.now() - at;

  // Полоса встала под палец, который нажимал «Принять участок», — это нажатие не ей.
  const press = (id: string, label: string, name: string, run: () => void): HTMLButtonElement =>
    button(id, label, name, () => { if (since(bornAt) >= STEP_GUARD_MS) run(); });
  const pause = press('watchPause', '', 'main', () => {
    if (since(toggledAt) < STEP_GUARD_MS) return;
    toggledAt = Date.now();
    if (view.paused) go();
    else rest();
  });
  const step = press('watchStep', 'Один ход', 'plain', () => {
    if (!view.paused) rest();
    if (since(shownAt) >= STEP_GUARD_MS) does.step();
  });
  const pace = press('watchPace', '', 'plain', () => {
    view.pace = (view.pace + 1) % PACES.length;
    count();
  });
  const self = press('watchSelf', 'Играть самому', 'plain', does.self);
  const speech = el('div', 'heard');
  speech.id = 'watchSaid';
  speech.setAttribute('role', 'status');
  // Крупный шрифт — пары встают одна под другой.
  const node = el('div', 'watch-bar', el('div', 'watch-pair', pause, step), el('div', 'watch-pair', pace, self), speech);
  node.id = 'watchBar';
  node.hidden = true;
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', 'Наблюдение');

  function draw(): void {
    if (node.hidden && on()) bornAt = Date.now();
    node.hidden = !on();
    listen(on());
    pause.textContent = view.paused ? 'Продолжить' : 'Пауза';
    pace.textContent = `Режим: ${PACES[view.pace]!.name}`;
    awake(running());
  }

  // Совет вслух — один раз: пауза и касания карты его не повторяют.
  function say(words: string): void {
    if (!words || words === said || !on()) return;
    said = words;
    window.clearTimeout(saying);
    saying = window.setTimeout(() => { speech.textContent = words; }, SAY_MS);
  }

  function count(): void {
    window.clearTimeout(timer);
    draw();
    if (letters === null || !running()) return;
    const { look, letter } = PACES[view.pace]!;
    timer = window.setTimeout(() => { if (screen.isConnected && running()) does.step(); }, look + letter * letters + extra);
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
    count();
    does.changed();
    does.look();
  }

  // Страницу скрыли — часы стоят; вернулись — время на чтение даётся заново.
  const seen = (): void => {
    if (document.hidden) {
      window.clearTimeout(timer);
      awake(false);
    } else count();
  };
  // Документ переживает поле: слушаем его, только пока смотрят, иначе он держал бы каждое.
  function listen(wanted: boolean): void {
    if (wanted === listening) return;
    listening = wanted;
    if (wanted) document.addEventListener('visibilitychange', seen);
    else document.removeEventListener('visibilitychange', seen);
  }

  return {
    node, on, pause: rest,
    haste: () => (on() ? PACES[view.pace]!.haste : 1),
    follow(next, words, onField) {
      if (left) return;                     // движение доиграло уже после ухода с поля
      letters = next;
      extra = onField && view.fresh ? FRESH_MS : 0;
      shownAt = Date.now();
      count();
      say(words);
    },
    // Каждый раз — с обычного режима: прошлый выбирали в другой партии и для другого.
    start() {
      party.watch = true;
      Object.assign(view, { paused: false, pace: 0, fresh: true });
      said = '';
      draw();
    },
    end() {
      party.watch = false;
      window.clearTimeout(timer);
      draw();
    },
    stop() {
      left = true;
      window.clearTimeout(timer);
      window.clearTimeout(saying);
      awake(false);
      listen(false);
    },
  };
}
