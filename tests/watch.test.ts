// Наблюдение (У-19): за человека ходит советчик. Проверяется кнопками и часами, как смотрел
// бы человек: партия кончается тем же, чем ходы по совету подряд; забрать ход можно на любом
// вопросе; пауза, скрытая страница, перезагрузка и двойное нажатие лишнего хода не делают.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { adviceMemory, type AdviceMemory } from '../src/advice.ts';
import type { Players } from '../src/data/tables.ts';
import {
  answerNeighbour, cardWaits, createParty, isMyTurn, ME, myAuditAsk, myConsentAsk, myRiskAsk, mySafeAsk, mySealAsk, playOn, playToMe, restoreParty,
  waitsForMe, type Party,
} from '../src/party.ts';
import { advise } from '../src/rules/advice.ts';
import { act } from '../src/rules/game.ts';
import { legalMoves } from '../src/rules/moves.ts';
import type { Game, Move } from '../src/rules/types.ts';
import { adviceText, hisWords } from '../src/ui/advice-words.ts';
import { gameScreen, newView, type View } from '../src/ui/game.ts';
import { protocol } from '../src/ui/protocol.ts';
import { reportScreen } from '../src/ui/report.ts';
import { FRESH_MS, PACES, STEP_GUARD_MS } from '../src/ui/watch.ts';
import { place } from '../src/ui/words.ts';
import { hide, installClock, installDom, listeners, show } from './dom.ts';
import { withNotes } from './table.ts';

installDom();
let clock: ReturnType<typeof installClock>;
beforeEach(() => { clock = installClock(); });
afterEach(() => { clock.stop(); hide(false); });

const TABLE_SIZES: readonly Players[] = [2, 3, 4, 5, 6];
const MINUTE = 60_000;

function memoryStorage(): Map<string, string> {
  const kept = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } } });
  return kept;
}

// Ход по совету, сделанный прямо в правилах, без экрана.
const moveOf = (g: Game): Move => advise(g, new Set())!.move;
function follow(g: Game, styles: Party['styles']): Game {
  if (!waitsForMe(g)) return playToMe(g, styles);
  const move = moveOf(g);
  return move.kind === 'consent' ? answerNeighbour({ game: g, styles }, move.answer as 'accept' | 'fee' | 'refuse') : act(g, move);
}
function toEnd({ game, styles }: Party): Game {
  let g = game;
  while (g.ask) g = follow(g, styles);
  return g;
}

interface Watched { party: Party; memory: AdviceMemory; saves: () => number; view: View; page: ReturnType<typeof show> }
function open(party: Party, view: Partial<View> = {}, memory = adviceMemory()): Watched {
  let saves = 0;
  const does = { moved() { saves++; }, title() {}, protocol() {}, rules() {}, report() {}, ask() {}, answered() {} };
  const own = { ...newView(), paused: false, ...view };
  const page = show(gameScreen(party, does, null, own, memory));
  if (party.watch) clock.pass(STEP_GUARD_MS); // полоса только что встала под палец и ещё не слушает
  return { party, memory, view: own, saves: () => saves, page };
}
// Пока партия не сдвинется — на один ход, не дальше; сколько это заняло.
function step(party: Party): number {
  const was = party.game;
  for (let ms = 0; ms < 3 * MINUTE; ms += 100) {
    if (party.game !== was) return ms;
    clock.pass(100);
  }
  return assert.fail('партия стоит');
}
const watching = (players: Players, seed: number): Party => ({ ...createParty(players, seed), watch: true });

test('партия сама доходит до отчёта, и она — та же, что ходы по совету подряд; всё сделанное было показано', () => {
  for (const players of TABLE_SIZES) {
    for (const seed of [1, 2, 3]) {
      memoryStorage();
      const party = watching(players, seed), expected = toEnd(party);
      const { page, memory } = open(party, { pace: seed % PACES.length });
      let steps = 0;
      while (!party.game.result) {
        const g = party.game;
        if (waitsForMe(g) && !cardWaits(party) || myRiskAsk(g)) {
          if (isMyTurn(g) && !page.has('window') && page.has('advice')) assert.ok(page.text('advice').includes(hisWords(adviceText(g, advise(g, memory.tried())!).what)), 'на листе — не тот ход');
          else if (!isMyTurn(g) && page.has('window')) assert.ok(page.text('windowAdvice').includes(hisWords(adviceText(g, advise(g, memory.tried())!).what)), 'в окне — не тот ответ');
        }
        clock.pass(200);
        assert.ok(++steps < 100_000, `партия стоит: ${JSON.stringify(g.ask)}`);
      }
      assert.deepEqual(party.game, expected, `за столом ${players}, зерно ${seed}`);
      assert.ok(party.decisions!.own === 0 && party.decisions!.adviser > expected.quarter, 'решал один советчик');
      assert.equal(memory.tried().size, 0, 'сделанное советчиком игрок ещё не пробовал');
      assert.ok(page.can('report') && !page.can('watchPause'), 'год закончен: дальше — отчёт, полосы нет');
      const end = page.html();
      clock.pass(MINUTE);
      assert.equal(page.html(), end);
    }
  }
});

test('с расписками — тоже до отчёта и тем же счётом: советчик предлагает расписку, отвечает на неё и платит', () => {
  const met = new Set<string>();
  withNotes(() => {
    for (const players of TABLE_SIZES) {
      for (const seed of [1, 2, 3]) {
        memoryStorage();
        const party = watching(players, seed), expected = toEnd(party);
        open(party, { pace: 1 });
        for (let steps = 0; !party.game.result; steps++) {
          clock.pass(400);
          assert.ok(steps < 50_000, `партия стоит: ${JSON.stringify(party.game.ask)}`);
        }
        assert.deepEqual(party.game, expected, `за столом ${players}, зерно ${seed}`);
        for (const e of expected.log) {
          if (e.kind === 'moved' && e.note) met.add(e.seat === ME ? 'дал' : e.to === ME ? 'взял' : '');
          else if (e.kind === 'repaid' && e.seat === ME) met.add('заплатил');
        }
      }
    }
  });
  for (const what of ['дал', 'взял', 'заплатил']) assert.ok(met.has(what), what);
});

// ── «Играть самому» на каждом вопросе ──

const asks: Readonly<Record<string, { at(p: Party): boolean; other: string; after(was: Game, now: Game): boolean }>> = {
  'ход': { at: ({ game: g }) => isMyTurn(g) && moveOf(g).kind === 'sign', other: 'endTurn', after: (was, now) => was === now },
  'конец хода': { at: ({ game: g }) => isMyTurn(g) && moveOf(g).kind === 'end' && !g.turn!.actions, other: 'endTurn', after: (_, now) => !isMyTurn(now) },
  'риск': { at: ({ game: g }) => myRiskAsk(g), other: 'refuseRisk', after: (was, now) => now.districts[ME]!.points === was.districts[ME]!.points && !myRiskAsk(now) },
  'печать после броска': { at: ({ game: g }) => mySealAsk(g) !== null, other: 'skipSeal', after: (was, now) => now.districts[ME]!.seals === was.districts[ME]!.seals && !mySealAsk(now) },
  'печать на сейф': { at: ({ game: g }) => mySafeAsk(g) !== null, other: 'skipSeal', after: (_, now) => !mySafeAsk(now) },
  'проверка': { at: ({ game: g }) => myAuditAsk(g) !== null, other: 'takeAudit', after: (was, now) => now.districts[ME]!.folders < was.districts[ME]!.folders },
  'просьба соседа': { at: ({ game: g }) => myConsentAsk(g) !== null, other: 'refuseIt', after: (was, now) => now.districts[ME]!.residents.length === was.districts[ME]!.residents.length && !myConsentAsk(now) },
  'карта квартала': { at: (p) => cardWaits(p) && !myRiskAsk(p.game) && !myAuditAsk(p.game), other: 'closeCard', after: (was, now) => was === now },
};
// Советчик жалуется на сейф редко, поэтому ищем и среди других ходов.
type Spots = Readonly<Record<string, { at(p: Party): boolean }>>;
function spots(more: Spots = {}): Map<string, Party> {
  const found = new Map<string, Party>(), wanted: Spots = { ...asks, ...more };
  for (let seed = 1; found.size < Object.keys(wanted).length; seed++) {
    assert.ok(seed < 3000, `не нашлось: ${Object.keys(wanted).filter((one) => !found.has(one))}`);
    const { game, styles } = createParty(TABLE_SIZES[seed % 5]!, seed);
    for (let g = game, read = 0; g.ask;) {
      const p: Party = { game: g, styles, read };
      for (const [name, { at }] of Object.entries(wanted)) if (!found.has(name) && at(p)) found.set(name, p);
      if (cardWaits(p)) read = g.quarter;
      const target = isMyTurn(g) && !found.has('печать на сейф') && g.turn!.actions === 3
        ? g.districts.findIndex((d, seat) => seat !== ME && d.doors > 0 && canComplain(g, seat)) : -1;
      g = target > 0 ? act(g, { kind: 'complaint', target, safe: true }) : follow(g, styles);
    }
  }
  return found;
}
function canComplain(g: Game, target: number): boolean {
  try {
    return act(g, { kind: 'complaint', target, safe: true }) !== g;
  } catch {
    return false;
  }
}

test('«Играть самому» — на любом вопросе: он остаётся мой, и ответить можно не по совету', () => {
  memoryStorage();
  for (const [name, found] of spots()) {
    const { other, after } = asks[name]!;
    for (const paused of [false, true]) {
      const party: Party = { ...structuredClone(found), watch: true }, was = party.game, { page } = open(party, { paused });
      clock.pass(STEP_GUARD_MS);
      if (name !== 'ход' && name !== 'конец хода' && name !== 'карта квартала') {
        assert.ok(!page.can(other), `${name}: пока смотрят, кнопки ответа чужие`);
        page.press(other);
        assert.equal(party.game, was, `${name}: ответил человек, хотя смотрел`);
      }
      page.press('watchSelf');
      assert.ok(!page.can('watchPause') && !party.watch, name);
      clock.pass(MINUTE);
      assert.equal(party.game, was, `${name}: ход забрали, а он сделан`);
      assert.ok(page.can(other), `${name}: ответить нечем`);
      page.press(other);
      assert.ok(after(was, party.game), `${name}: ответ человека не сработал`);
      assert.ok(!party.decisions?.adviser, `${name}: советчик ничего не решал`);
    }
  }
});

test('после «Играть самому» «Закончить ход» полсекунды не слушает: палец ещё там же', () => {
  memoryStorage();
  const party: Party = { ...structuredClone(spots().get('конец хода')!), watch: true }, was = party.game, { page } = open(party);
  clock.pass(100);
  page.press('watchSelf');
  page.press('endTurn');
  assert.equal(party.game, was);
});

// ── Кнопки и часы ──

// Поле на моём ходу; карту квартала уже закрыли.
function atMyTurn(seed = 1): Party {
  const { game, styles } = createParty(4, seed);
  let g = game;
  while (!isMyTurn(g)) g = follow(g, styles);
  return { game: g, styles, read: g.quarter, watch: true };
}

test('ход — не раньше, чем фраза прочитана; в быстром режиме — раньше', () => {
  memoryStorage();
  const waits = PACES.map((_, pace) => {
    const party = atMyTurn(), { page, view } = open(party, { fresh: false }), letters = page.text('advice').length;
    while (view.pace !== pace) page.press('watchPace');
    const ms = step(party);
    if (!pace) assert.ok(ms >= letters * PACES[0].letter, `${letters} знаков за ${ms} мс`);
    return ms;
  });
  assert.ok(waits[0]! > waits[1]! * 3, String(waits));
});

test('длинный текст часы не режут: на просьбу соседа времени — по её длине', () => {
  memoryStorage();
  const party: Party = { ...structuredClone(spots().get('просьба соседа')!), watch: true }, { page } = open(party), letters = page.text('window').length;
  assert.ok(letters > 250, String(letters));
  const ms = step(party);
  assert.ok(ms >= letters * PACES[0].letter, `${letters} знаков за ${ms} мс`);
});

test('каждое «Смотреть» — с обычного режима и с временем осмотреться, даже если пора закончить ход', () => {
  const found = spots().get('конец хода')!;
  for (const party of [atMyTurn(), structuredClone(found)]) {
    memoryStorage();
    party.watch = false;
    const { page, view } = open(party, { pace: 1 });
    page.press('watchOn');
    assert.equal(view.pace, 0);
    const ms = step(party);
    assert.ok(ms >= FRESH_MS + page.text('watchSaid').length * PACES[0].letter, `первый ход через ${ms} мс`);
    assert.equal(view.fresh, false);
  }
});

test('двойное касание: «Пауза» не снимает паузу, «Принять участок» её не ставит, «Смотреть» не трогает лист', () => {
  memoryStorage();
  const { page, view } = open(atMyTurn());
  page.press('watchPause');
  page.press('watchPause');
  assert.ok(view.paused);
  clock.pass(STEP_GUARD_MS);
  page.press('watchPause');
  page.press('watchPause');
  assert.ok(!view.paused);
  const party = atMyTurn(), own = { ...newView(), paused: false }, does = { moved() {}, title() {}, protocol() {}, rules() {}, report() {}, ask() {}, answered() {} };
  const fresh = show(gameScreen(party, does, null, own, adviceMemory()));
  for (const id of ['watchPause', 'watchStep', 'watchPace', 'watchSelf', 'place-d1']) fresh.press(id);
  assert.ok(party.watch && !own.paused && own.pace === 0, 'это нажатие было не полосе');
});

test('сосед сходил — сперва о нём, и времени на это по длине; мой совет — следом, и «Один ход» его показывает', () => {
  memoryStorage();
  const start = atMyTurn(), party: Party = { ...start, game: act(start.game, { kind: 'end' }) }, { page } = open(party, { fresh: false });
  while (!isMyTurn(party.game) || cardWaits(party)) {
    assert.ok(!page.has('advice'), 'совет висит, пока ходит сосед');
    const was = party.game;
    if (page.has('window')) { clock.pass(100); continue; }
    step(party);
    if (isMyTurn(party.game) && !cardWaits(party)) {
      assert.ok(!page.has('advice') && !page.has('window'), 'о соседе ещё не прочли');
      const letters = protocol(party.game).at(-2)!.lines.join('').length;
      let ms = 0;
      for (; !page.has('advice'); ms += 100) clock.pass(100);
      assert.ok(ms >= letters * PACES[0].letter, `${letters} знаков за ${ms} мс`);
      assert.notEqual(party.game, was);
      return;
    }
  }
  assert.fail('ход соседа не привёл к моему');
});

test('карта движется: совета, пока едет сосед, нет; «Играть самому» прячет полосу сразу', () => {
  clock.stop();
  clock = installClock(true);
  memoryStorage();
  const start = atMyTurn(), party: Party = { ...start, game: act(start.game, { kind: 'end' }) }, { page } = open(party, { paused: true });
  for (let i = 0; !waitsForMe(party.game) && i < 40; i++) {
    page.press('watchStep');
    assert.ok(!page.has('advice'));
    clock.pass(STEP_GUARD_MS);
  }
  const mine = atMyTurn(), { page: field } = open(mine);
  step(mine);
  field.press('watchSelf');
  assert.ok(!field.can('watchPause'), 'полоса висит, пока доезжает движение');
});

test('«Играть самому» дважды в ход соседа — «Дальше» под тем же пальцем не нажато', () => {
  memoryStorage();
  const start = atMyTurn(), rival = act(start.game, { kind: 'end' }), party: Party = { ...start, game: rival }, { page } = open(party, { paused: true });
  page.press('watchSelf');
  page.press('next');
  assert.equal(party.game, rival);
  clock.pass(STEP_GUARD_MS);
  page.press('next');
  assert.notEqual(party.game, rival);
});

test('читалке — сам ход, и один раз: пауза и касания карты его не повторяют', () => {
  memoryStorage();
  const { page } = open(atMyTurn()), said = page.text('watchSaid'), what = page.text('advice');
  assert.ok(said.length > 40 && what.startsWith(said.slice(0, 20)), said);
  document.getElementById('watchSaid')!.textContent = ''; // напишут ещё раз — прочтут ещё раз
  page.press('watchPause');
  page.press('place-d1');
  clock.pass(MINUTE);
  page.press('watchPause');                 // «Продолжить» возвращает на лист тот же совет
  clock.pass(STEP_GUARD_MS);
  assert.ok(page.has('advice'));
  assert.equal(page.text('watchSaid'), '');
});

// Те же вопросы с расписками: ключ пока выключен (У-21), а слова советчика уже есть.
const NOTED: Spots = {
  'под расписку': { at: ({ game: g }) => { const move = isMyTurn(g) && moveOf(g); return move && move.kind === 'move' && move.note === true; } },
  'подпись по расписке': { at: ({ game: g }) => isMyTurn(g) && moveOf(g).kind === 'repay' },
  'просьба под расписку': { at: ({ game: g }) => myConsentAsk(g) !== null && g.ask!.kind === 'consent' && g.ask!.note === true },
};

test('советчик говорит о себе, а «решаете вы» — только человеку и только если есть из чего', () => {
  const asks = /[А-Яа-яё]+(?:йте|ьте|ите|итесь|йтесь|ьтесь)(?![а-яё])/;
  for (const [name, found] of [...spots(), ...withNotes(() => spots(NOTED))]) {
    memoryStorage();
    const party: Party = { ...structuredClone(found), watch: true }, { page } = open(party, { paused: true });
    const said = page.text('advice') + page.text('windowAdvice');
    assert.doesNotMatch(said, asks, name);
    assert.doesNotMatch(said, /решаете вы|успеете|займётесь/, name);
    const own = structuredClone(found), memory = adviceMemory();
    memory.choose(true);
    if (isMyTurn(own.game)) assert.equal(/решаете вы/.test(open(own, {}, memory).page.text('advice')), legalMoves(own.game).length > 1, name);
  }
});

test('в начале партии сказано, кто вы, — и на рисковой карте тоже; дальше не повторяют', () => {
  memoryStorage();
  const kinds = new Set<string>();
  for (let seed = 1; kinds.size < 2; seed++) {
    const party = createParty(4, seed), { page } = open(party);
    kinds.add(myRiskAsk(party.game) ? 'риск' : 'карта');
    assert.match(page.text('window'), new RegExp(`Вы — ${place(ME, party.game)}`));
  }
  const later = structuredClone([...spots().values()].find((p) => p.game.quarter > 1 && cardWaits(p) && !myRiskAsk(p.game) && !waitsForMe(p.game) || p.game.quarter > 1)!);
  assert.doesNotMatch(open(later).page.html(), /Вы — «/);
});

test('пауза стоит сколько угодно, «Продолжить» — дальше', () => {
  memoryStorage();
  const party = atMyTurn(), was = party.game, { page } = open(party);
  page.press('watchPause');
  assert.match(page.text('watchPause') + page.text('turnLine'), /^Продолжить.*Пауза/);
  clock.pass(10 * MINUTE);
  assert.equal(party.game, was);
  page.press('watchPause');
  assert.equal(page.text('watchPause'), 'Пауза');
  step(party);
  assert.notEqual(party.game, was);
});

test('«Один ход» — ровно один шаг и пауза; второе нажатие подряд не считается', () => {
  memoryStorage();
  for (const paused of [true, false]) {
    const party = atMyTurn(), was = party.game, { page, view } = open(party, { paused });
    clock.pass(STEP_GUARD_MS);
    page.press('watchStep');
    page.press('watchStep');
    const now = party.game;
    assert.deepEqual(now, act(was, moveOf(was)));
    assert.ok(view.paused);
    clock.pass(MINUTE);
    assert.equal(party.game, now, 'после одного хода — пауза');
    // Итог броска закрывают отдельным шагом.
    if (page.has('window')) page.press('watchStep');
    clock.pass(STEP_GUARD_MS);
    page.press('watchStep');
    assert.notEqual(party.game, now, 'следующее нажатие — следующий ход');
  }
});

test('«Играть самому» и пауза в тот же миг, что и ход: ход сделан один раз', () => {
  memoryStorage();
  for (const button of ['watchSelf', 'watchPause']) {
    const party = atMyTurn(), was = party.game, { page } = open(party);
    while (party.game === was) clock.pass(10);
    page.press(button);
    clock.pass(MINUTE);
    assert.deepEqual(party.game, act(was, moveOf(was)), button);
  }
});

test('страницу скрыли — стоит, вернулись — время на чтение заново', () => {
  memoryStorage();
  const party = atMyTurn(), was = party.game, { page } = open(party);
  clock.pass(1000);
  hide(true);
  clock.pass(10 * MINUTE);
  assert.equal(party.game, was);
  hide(false);
  clock.pass(1000);
  assert.equal(party.game, was);
  step(party);
  assert.notEqual(party.game, was);
  const now = party.game;
  page.press('watchPause');
  hide(true);
  hide(false);
  clock.pass(MINUTE);
  assert.equal(party.game, now, 'пауза пережила скрытую страницу');
});

test('с поля ушли — часы не идут; вернулись — та же пауза или тот же ход', () => {
  memoryStorage();
  const party = atMyTurn(), was = party.game, first = open(party);
  first.view.left!();
  clock.pass(MINUTE);
  hide(true);
  hide(false);
  clock.pass(MINUTE);
  assert.equal(party.game, was);
  open(party, first.view);
  step(party);
  assert.notEqual(party.game, was);
});

test('документ держит только то поле, где смотрят: обычных полей за ним не копится', () => {
  memoryStorage();
  const before = listeners('visibilitychange'), { watch: _, ...plain } = atMyTurn();
  for (let i = 0; i < 5; i++) open({ ...plain });
  assert.ok(listeners('visibilitychange') <= before, 'обычное поле слушает документ');
  const { page, view } = open(atMyTurn());
  assert.equal(listeners('visibilitychange'), 1);
  page.press('watchSelf');
  assert.equal(listeners('visibilitychange'), 0, 'забрал ход — слушать незачем');
  view.left!();
});

test('ушли, пока карта движется: ни часов, ни замка экрана, ни окна вдогонку', async () => {
  clock.stop();
  clock = installClock(true);
  memoryStorage();
  let held = 0;
  const lock = { configurable: true, value: { request: async () => { held++; return { addEventListener() {}, release: async () => { held--; } }; } } };
  Object.defineProperty(navigator, 'wakeLock', lock);
  try {
    const party = atMyTurn(), was = party.game, { view } = open(party);
    while (party.game === was) clock.pass(100);
    await null;
    const now = party.game;
    view.left!();
    clock.pass(MINUTE);
    for (let i = 0; i < 5; i++) await null;
    assert.equal(held, 0, 'экран держат, хотя поля нет');
    assert.equal(party.game, now);
  } finally {
    Reflect.deleteProperty(navigator, 'wakeLock');
  }
});

test('перезагрузка посреди показа: тот же совет, на паузе, ход не потерян и не сделан дважды', () => {
  memoryStorage();
  const party = atMyTurn(), first = open(party), said = first.page.text('advice');
  clock.pass(700);
  first.view.left!();
  const again = restoreParty(JSON.parse(JSON.stringify(party)))!;
  assert.deepEqual(again, party);
  const { page } = open(again, { paused: newView().paused });
  assert.equal(page.text('advice'), said);
  assert.equal(page.text('watchPause'), 'Продолжить');
  clock.pass(MINUTE);
  assert.deepEqual(again.game, party.game);
  page.press('watchPause');
  step(again);
  assert.deepEqual(again.game, act(party.game, moveOf(party.game)));
});

// Середина партии: ходит сосед, а протокол уже длинный.
function lateRival(players: Players): Party {
  for (let seed = 1; ; seed++) {
    const party = watching(players, seed);
    while (party.game.ask && (party.game.quarter < 5 || waitsForMe(party.game) || !party.game.turn)) party.game = waitsForMe(party.game) ? follow(party.game, party.styles) : playOn(party.game, party.styles);
    if (party.game.ask) return { ...party, read: party.game.quarter };
  }
}

test('вернулись на поле в ход соседа — следующий шаг через несколько секунд, а не после чтения всего протокола', () => {
  for (const players of [4, 6] as const) {
    memoryStorage();
    const party = restoreParty(JSON.parse(JSON.stringify(lateRival(players))))!, was = party.game, first = open(party, { paused: newView().paused });
    assert.ok(!waitsForMe(was) && was.quarter === 5);
    first.page.press('watchPause');
    const reload = step(party);
    assert.ok(reload < 15_000, `за столом ${players} после перезагрузки: ${reload} мс`);
    // «Правила» и назад: поле новое, вид прежний.
    first.view.left!();
    party.game = was;
    open(party, { ...first.view, paused: false });
    const back = step(party);
    assert.ok(back < 15_000, `за столом ${players} после «Правил»: ${back} мс`);
  }
});

test('наблюдение нигде не стоит дольше, чем читается всё, что на экране, — всю партию, с перезагрузками и своими ходами', () => {
  let longest = 0;
  for (const [players, seed] of [[2, 4], [4, 5], [6, 6]] as const) {
    memoryStorage();
    let party = watching(players, seed), field = open(party), shown = '', since = 0, limit = 0, stops = 0, taken = 0;
    while (!party.game.result) {
      const { page } = field, seen = page.text('window') + page.text('panel'), now = `${party.game.log.length} ${seen}`;
      if (now !== shown) {
        [shown, since] = [now, 0];
        limit = PACES[0].look + FRESH_MS + PACES[0].letter * Math.max(seen.length, page.text('turnLine').length) + 200;
        // То перезагрузка, то «Правила» и назад, то ход забрали и отдали обратно.
        if (++stops % 7 === 0) {
          field.view.left!();
          if (stops % 2) party = restoreParty(JSON.parse(JSON.stringify(party)))!;
          field = open(party, stops % 2 ? { paused: newView().paused } : { ...field.view });
          if (field.view.paused) field.page.press('watchPause');
          continue;
        }
        if (stops % 11 === 0 && page.has('advice') && !page.has('window')) {
          page.press('watchSelf');
          clock.pass(STEP_GUARD_MS);
          page.press('watchOn');
          clock.pass(STEP_GUARD_MS);
          [shown, taken] = ['', taken + 1];
          continue;
        }
      }
      clock.pass(100);
      since += 100;
      longest = Math.max(longest, since);
      assert.ok(since <= limit && since < MINUTE, `за столом ${players}, квартал ${party.game.quarter}: стоит ${since} мс, на экране знаков — ${seen.length}`);
    }
    assert.ok(stops > 50 && taken > 1, `${stops}, ${taken}`);
  }
  assert.ok(longest > PACES[0].look + PACES[0].letter * 300, `длинные тексты в партии были: ${longest} мс`);
});

test('ход соседа: наблюдение ведёт и его, на паузе он ждёт, а забрали — соседи ходят сами', () => {
  memoryStorage();
  const start = atMyTurn(), rival = act(start.game, { kind: 'end' });
  assert.ok(!waitsForMe(rival));
  const make = (): Party => ({ ...start, game: rival });
  const [stood, went, own] = [make(), make(), make()];
  open(stood, { paused: true });
  clock.pass(MINUTE);
  assert.equal(stood.game, rival);
  const w = open(went);
  clock.pass(STEP_GUARD_MS);
  w.page.press('watchStep');
  assert.deepEqual(went.game, playOn(rival, start.styles));
  const { page } = open(own, { paused: true });
  page.press('watchSelf');
  clock.pass(MINUTE);
  assert.ok(waitsForMe(own.game) || cardWaits(own), 'соседи встали');
});

test('касание карты в наблюдении — посмотреть: ходов и жетонов нет, часы стоят, «Продолжить» возвращает к совету', () => {
  memoryStorage();
  const party = atMyTurn(), was = party.game, { page, view } = open(party), id = party.game.districts[ME]!.open[0]!.id;
  page.press(`piece-${id}`);
  page.press(`piece-${id}`);
  page.press('place-d1');
  assert.equal(party.game, was);
  assert.ok(view.paused);
  for (const button of [`sign-${id}`, `go-sign-${id}`, 'endTurn', 'complaint', 'go-complaint', 'next']) assert.ok(!page.has(button), button);
  clock.pass(STEP_GUARD_MS);
  page.press('watchStep');
  assert.equal(party.game, was, 'сперва показан ход, потом он сделан');
  assert.ok(page.has('advice'));
  clock.pass(STEP_GUARD_MS);
  page.press('watchStep');
  assert.notEqual(party.game, was);
});

test('посреди партии: «Смотреть» — и без советчика, и с ним; его выбор от этого не меняется', () => {
  for (const on of [true, false]) {
    memoryStorage();
    const memory = adviceMemory(), { watch: _, ...party } = atMyTurn(), was = party.game;
    memory.choose(on);
    const { page, saves } = open(party, { paused: true }, memory);
    assert.ok(!page.can('watchPause'));
    page.press('watchOn');
    assert.ok(saves() > 0 && (party as Party).watch, 'о наблюдении записано');
    assert.ok(page.can('watchPause') && page.has('advice'));
    for (const id of ['adviserOff', 'untried', 'adviceMore', 'endTurn']) assert.ok(!page.has(id), `${id} в наблюдении ни к чему`);
    step(party as Party);
    assert.notEqual(party.game, was);
    page.press('watchSelf');
    assert.equal(memory.on(), on);
    assert.equal(page.has('adviceLine') || page.has('adviserOff'), on, 'советчик остался, каким был');
  }
});

test('запись без наблюдения открывается как была; негодные поля не мешают; проба наблюдения — тоже', () => {
  const { decisions: _, ...plain } = createParty(4, 5), record = (extra: object) => restoreParty(JSON.parse(JSON.stringify({ ...plain, ...extra })));
  assert.deepEqual(record({}), plain);
  assert.deepEqual(record({ watch: true, decisions: { own: 2, adviser: 5 } }), { ...plain, watch: true, decisions: { own: 2, adviser: 5 } });
  assert.deepEqual(record({ watch: 'да', watched: 'все', decisions: { own: -1 } }), plain);
  assert.deepEqual(record({ watched: [1, 2] }), { ...plain, decisions: { own: 0, adviser: 2, partial: true } });
});

test('решения считаются порознь: свои — мои, пока смотрел — советчика; в старой записи — счёт неполный', () => {
  memoryStorage();
  const party = { ...atMyTurn(), decisions: { own: 0, adviser: 0 } }, { page } = open(party);
  step(party);
  assert.deepEqual(party.decisions, { own: 0, adviser: 1 });
  const { watch: _, decisions: __, ...old } = structuredClone(spots().get('конец хода')!) as Party, field = open(old);
  field.page.press('endTurn');
  assert.deepEqual((old as Party).decisions, { own: 1, adviser: 0, partial: true });
  assert.ok(page);
});

test('без памяти о советчике смотреть некому: поле обычное', () => {
  const party = atMyTurn(), was = party.game;
  const page = show(gameScreen(party, { moved() {}, title() {}, protocol() {}, rules() {}, report() {}, ask() {}, answered() {} }));
  assert.ok(page.can('endTurn') && !page.can('watchPause'));
  clock.pass(MINUTE);
  assert.equal(party.game, was);
});

test('отчёт честный: победа по советам так и названа, своя — без оговорок', () => {
  let g: Game;
  for (let seed = 1; ; seed++) {
    g = toEnd(createParty(3, seed));
    if (g.result!.winner === ME) break;
  }
  const said = (decisions?: Party['decisions']) => show(reportScreen(g, () => {}, () => {}, decisions)).html();
  for (const own of [undefined, { own: 40, adviser: 0 }]) {
    assert.match(said(own), /Лучший отдел года — ваш</);
    assert.doesNotMatch(said(own), /совет/);
  }
  assert.match(said({ own: 0, adviser: 40 }), /ваш, по советам<.*всю партию ходил советчик/s);
  assert.match(said({ own: 1, adviser: 40 }), /ваш, по советам<.*советчик, пока вы смотрели, — 40, вы сами — 1/s);
  assert.match(said({ own: 40, adviser: 1 }), /ваш<.*— 1, вы сами — 40/s);
  assert.match(said({ own: 0, adviser: 40, partial: true }), /ваш<.*Часть решений за вас/s);
  assert.doesNotMatch(said({ own: 0, adviser: 40, partial: true }), /всю партию/);
});
