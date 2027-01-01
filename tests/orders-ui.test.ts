// Приказы на экране: окно «взять», своя и чужая рука, протокол, наблюдение. Партии — какие заводит
// игра (partyWithOrders); правила приказов проверяет orders.test.ts, просьбы к соседу и долг за
// них — ещё и deals.test.ts и debt.test.ts.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { adviceMemory } from '../src/advice.ts';
import { ORDERS, type OrderKind } from '../src/data/orders.ts';
import type { Players } from '../src/data/tables.ts';
import { hintMemory } from '../src/hints.ts';
import { answerNeighbour, cardWaits, createParty, isMyTurn, ME, mySealAsk, myTakeAsk, playOn, playToMe, restoreParty, waitsForMe, type Party } from '../src/party.ts';
import { advise } from '../src/rules/advice.ts';
import { botMove } from '../src/rules/bots.ts';
import { act } from '../src/rules/game.ts';
import { extraFee, legalMoves } from '../src/rules/moves.ts';
import { whyNotOrder } from '../src/rules/orders.ts';
import { caseValue, findCase } from '../src/rules/state.ts';
import type { Case, Game, HeldOrder, Move } from '../src/rules/types.ts';
import { betOf } from '../src/ui/advice-words.ts';
import { aims, type AimDoes } from '../src/ui/aims.ts';
import { beastOf } from '../src/ui/beasts.ts';
import { complaintRules, verdict } from '../src/ui/checks.ts';
import { gameScreen, newView } from '../src/ui/game.ts';
import { HINT_TEXTS } from '../src/ui/hints.ts';
import { parts } from '../src/ui/log.ts';
import { LAYER, orderPicture, token, tokenHeight } from '../src/ui/map/pictures.ts';
import { story } from '../src/ui/map/story.ts';
import { moveOffers, sendOffers } from '../src/ui/offers.ts';
import { certificate, seizeOffers, voidOffers } from '../src/ui/order-words.ts';
import { outcome, stakes, total } from '../src/ui/outcome.ts';
import { blockRows, protocol } from '../src/ui/protocol.ts';
import { byGender, signed } from '../src/ui/words.ts';
import { installClock, installDom, show } from './dom.ts';
import { END, lay, paper, partyWithOrders, play, playToTurn } from './table.ts';

installDom();
let clock: ReturnType<typeof installClock>;
beforeEach(() => {
  clock = installClock();
  const kept = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } } });
});
afterEach(() => { clock.stop(); });

const TABLES: Players[] = [2, 3, 4, 5, 6];
const ON = { options: { cards: true, notes: true } };
const take = (place: number | null): Move => ({ kind: 'take', place });
const title = (kind: OrderKind): string => ORDERS.find((card) => card.kind === kind)!.title;
const shut = (order: OrderKind): HeldOrder => ({ order, open: false });

function open(party: Party, advice = adviceMemory()) {
  const calls: string[] = [];
  const does = { moved() {}, title() { calls.push('title'); }, protocol() {}, rules() {}, report() {}, ask() { calls.push('ask'); }, answered() {} };
  const page = show(gameScreen(party, does, null, { ...newView(), paused: false }, advice));
  clock.pass(1000);
  return { page, calls };
}

// Партия на моём вопросе «какой приказ взять».
function asked(seed = 1, players: Players = 4): Party {
  const party = partyWithOrders(players, seed);
  let g = party.game;
  while (!myTakeAsk(g)) g = isMyTurn(g) ? act(g, END) : g.ask!.seat === ME ? act(g, botMove(g, 'mixed')) : playOn(g, party.styles);
  return { ...party, game: g, read: g.quarter };
}

test('1. колода — полная: шесть видов по три карты, вдвоём без «Командировки»; партия без ключа — без приказов и та же', () => {
  for (const players of TABLES) {
    const { game } = partyWithOrders(players, 3), all = [...game.inbox, ...game.board];
    assert.deepEqual(ORDERS.map(({ kind }) => [kind, all.filter((one) => one === kind).length]), ORDERS.map(({ kind, count, duel }) => [kind, duel || players > 2 ? count : 0]));
    assert.equal(all.length, players === 2 ? 15 : 18);
    const plain = createParty(players, 3).game;
    assert.deepEqual([plain.rules.options.cards, plain.inbox, plain.board], [false, [], []]);
    const dealt = (g: Game) => g.log.filter((e) => e.kind === 'dealt');
    assert.deepEqual(dealt(plain), dealt(game), 'раздача от приказов не зависит');
  }
});

test('2, 3. окно: карта — правило и «Взять», ниже «Входящие»; ни «не брать», ни закрыть; «Назад» — как в других вопросах', () => {
  const party = asked(), was = party.game, { page, calls } = open(party), { board } = was;
  assert.equal(page.text('windowTitle'), 'Возьмите приказ');
  assert.deepEqual([0, 1, 2].map((i) => page.text(`take-${i}`)), board.map(title));
  assert.ok(!page.has('takeIt-1') && !page.has('closeWindow') && !page.has('notNow') && !page.has('endTurn'));
  assert.ok(!calls.includes('ask'), 'окно не закрывает и «Назад»: он уводит на титул, вопрос ждёт');
  page.press('take-1');
  assert.ok(page.text('window').includes(ORDERS.find(({ kind }) => kind === board[1])!.rule(was.rules.numbers)));
  assert.ok(!page.can('takeIt-1'), 'второе касание подряд приказа не берёт');
  clock.pass(500);
  assert.ok(page.can('takeIt-1') && !page.has('takeIt-0'));
  page.press('takeIt-1');
  assert.deepEqual(party.game, act(was, take(1)));
  assert.ok(!page.has('window') && page.text('turnLine').includes(`«${title(board[1]!)}»`));
});

test('3. партия, закрытая на вопросе, открывается на нём; карта квартала — раньше', () => {
  const party = asked(2), again = restoreParty(JSON.parse(JSON.stringify({ ...party, read: party.game.quarter - 1 })))!;
  assert.ok(cardWaits(again));
  const { page } = open(again);
  assert.ok(page.has('closeCard') && !page.has('takeBlind'));
  page.press('closeCard');
  assert.ok(page.has('takeBlind') && !page.has('closeCard'));
  clock.pass(500);
  page.press('takeBlind');
  assert.deepEqual(again.game, act(party.game, take(null)));
  const [held] = again.game.districts[ME]!.hand;
  assert.ok(!held!.open && page.text('turnLine').includes(`Вслепую взят приказ «${title(held!.order)}»`), 'сразу сказано, что досталось');
});

test('3. сосед обманул прямо перед моим ходом: строка — об иске, а взятый приказ назван первым на листе, пока я не сходил', () => {
  let found: Party | null = null;
  for (let seed = 1; !found; seed++) {
    assert.ok(seed < 50, 'обмана перед моим вопросом о приказе не вышло');
    const party = partyWithOrders(4, seed);
    let g = party.game;
    // Второй квартал, ход третьего соседа: за ним — мой.
    while (!(g.quarter === 2 && g.turn?.seat === 3)) g = isMyTurn(g) ? act(g, END) : g.ask!.seat === ME ? act(g, botMove(g, 'mixed')) : act(g, botMove(g, party.styles[g.ask!.seat - 1]!));
    g = structuredClone(g);
    Object.assign(g, { words: ['honest', 'honest', 'honest', 'never'], zones: g.zones.map(() => []) });
    Object.assign(g.districts[3]!, { owes: { to: ME, quarter: 2 }, open: [] });
    g.districts[ME]!.open = [paper(900, 1)];
    const next = playOn(g, party.styles);
    if (myTakeAsk(next) && next.log.slice(g.log.length).some((e) => e.kind === 'sued' && e.to === ME)) found = { ...party, game: g, read: 2 };
  }
  const { page } = open(found);
  while (!page.has('takeBlind')) clock.pass(500);
  assert.ok(!page.has('takenOrder'));
  clock.pass(500);
  page.press('takeBlind');
  const { order } = found.game.districts[ME]!.hand.at(-1)!;
  assert.match(page.text('turnLine'), /^[^:]+: подписи нет — (ей|ему) −\d, вам \+\d\. /);
  assert.equal(page.text('takenOrder'), `Вслепую взят приказ «${title(order)}».`);
  // Посмотрел участок и вернулся — ещё сказано; сделал ход — уже нет.
  page.press('place-d0');
  assert.ok(!page.has('takenOrder'));
  page.press('piece-900');
  page.press('piece-900');
  assert.equal(found.game.districts[ME]!.open.some(({ id }) => id === 900), false);
  assert.ok(!page.has('takenOrder'));
});

test('4. свой участок: рисунок и имя, у закрытого — «видите только вы»; касание — правило и шутка; без приказов — ничего', () => {
  const party = asked(), g = act(party.game, take(0));
  const hold = (hand: HeldOrder[]) => {
    const { page } = open({ ...party, game: { ...g, districts: g.districts.map((d, seat) => (seat === ME ? { ...d, hand } : d)) } });
    page.press('place-d0');
    return page;
  };
  const page = hold([shut('seize'), { order: 'void', open: true }]);
  assert.deepEqual([page.text('order-0'), page.text('order-1')], ['Утратило силу', 'Выемкавидите только вы']);
  assert.equal(page.text('orderAbout'), '');
  page.press('order-1');
  const seize = ORDERS.find(({ kind }) => kind === 'seize')!;
  assert.ok(page.text('orderAbout').startsWith(seize.play!(g.rules.numbers)) && page.text('orderAbout').endsWith(seize.text), 'играют — правило целиком');
  assert.ok(!hold([]).has('hand'));
});

test('5. чужой участок: открытые — по имени, закрытые — числом; подмена закрытого не меняет на экране ничего', () => {
  const party = asked(), g = act(party.game, take(0));
  const seen = (hand: HeldOrder[]) => {
    const { page } = open({ ...party, game: { ...g, districts: g.districts.map((d, seat) => (seat === 1 ? { ...d, hand } : d)) } });
    page.press('place-d1');
    return { line: page.text('rivalHand'), html: page.html() };
  };
  assert.equal(seen([]).line, '');
  assert.equal(seen([{ order: 'void', open: true }]).line, 'Приказы: «Утратило силу»');
  assert.equal(seen([shut('seize'), shut('void')]).line, 'Приказы: два закрытых');
  const [one, other] = (['seize', 'backdate'] as const).map((kind) => seen([{ order: 'void', open: true }, shut(kind)]));
  assert.equal(one!.line, 'Приказы: «Утратило силу» и один закрытый');
  assert.equal(one!.html, other!.html);
});

// ── Протокол ──

// Кончить первый квартал: второй открывает участок 1, и первым делом — приказ.
const second = (change: (g: Game) => void = () => {}) => act(lay(4, change, ON), END);
const toQuarter2 = (g: Game): Game => { while (g.quarter < 2) g = act(g, END); return g; };
const said = (g: Game, seat: number) => protocol(g).filter((b) => b.kind === 'turn' && b.seat === seat).at(-1)!.lines.join(' | ');

test('6. сосед взял приказ и сразу закрыл участок: его дела — в его ходе, а не у следующего; и у первого в квартале', () => {
  let g = toQuarter2(second());
  const from = g.log.length;
  while (g.quarter === 2) {
    const before = g, seat = g.ask!.seat, place = seat % 2 ? 0 : null;
    assert.equal(g.ask!.kind, 'take');
    g = act(g, take(place));
    // На карте дела тоже приносит тот, кто взял.
    const came = story(before, g).filter((step) => step.kind === 'arrive');
    assert.deepEqual(came.map((step) => step.actor), [seat, seat]);
    g = act(g, END);
    const word = seat === ME ? 'взяли' : byGender(seat, g, 'взял', 'взяла');
    assert.ok(said(g, seat).startsWith(place === null ? `${word} приказ вслепую` : `${word} с Доски «`), said(g, seat));
  }
  assert.ok(from > 0);
  for (const part of parts(g.log)) {
    const drawn = part.entries.filter((e) => e.kind === 'drawn');
    if (part.kind === 'turn' && !(g.turn && part.quarter === g.quarter)) assert.deepEqual(drawn.map((e) => e.seat), [part.seat, part.seat], `квартал ${part.quarter}`);
    if (part.kind === 'quarter') assert.equal(drawn.length, 0);
  }
});

test('6. в целых партиях у каждого хода — свои дела, как бы ни ходили', () => {
  for (const players of TABLES) {
    for (let seed = 1; seed <= 12; seed++) {
      const { game, styles } = partyWithOrders(players, seed);
      let g = game;
      // Половина соседей закрывает участок сразу.
      while (g.ask) g = act(g, g.ask.kind === 'turn' && (g.ask.seat + seed) % 2 ? END : botMove(g, styles[Math.max(0, g.ask.seat - 1)]!));
      for (const { kind, seat, entries } of parts(g.log)) {
        const drawn = entries.filter((e) => e.kind === 'drawn');
        if (kind === 'turn') assert.ok(drawn.length === 2 && drawn.every((e) => e.seat === seat), `за столом ${players}, зерно ${seed}`);
      }
      const text = protocol(g).flatMap(({ lines }) => lines).join('\n');
      assert.doesNotMatch(text, /undefined|NaN/);
      for (const b of protocol(g)) if (b.kind === 'turn') assert.ok(b.lines.length <= 2);
    }
  }
});

test('6. взятое вслепую: сосед — без имени, свой — с именем; рисунок — у каждого имени', () => {
  const party = asked(), kept = act(act(party.game, take(null)), END), { order } = party.game.districts[ME]!.hand[0] ?? kept.districts[ME]!.hand[0]!;
  assert.ok(said(kept, ME).startsWith(`взяли приказ вслепую — «${title(order)}»`));
  let g = toQuarter2(second((t) => { t.inbox = ['seize', 'void', 'backdate']; }));
  const rival = g.ask!.seat;
  g = act(act(g, take(null)), END);
  assert.ok(rival !== ME && !/Выемка/.test(said(g, rival)), said(g, rival));

  const rows = blockRows(protocol(kept)).map((row) => (row as unknown as { html(): string }).html()).join('');
  const named = rows.match(new RegExp(`«(${ORDERS.map((card) => card.title).join('|')})»`, 'g'))!.length, drawn = rows.match(/<svg/g)!.length;
  assert.equal(drawn, named);
});

test('6. сыгранное — строкой с тем, что случилось; у меня изъяли — сказано, какой именно, а у другого — нет', () => {
  const rival = (hand: OrderKind[], change: (g: Game) => void = () => {}) => act(lay(4, (g) => {
    g.districts[1]!.hand = hand.map(shut);
    change(g);
  }, ON), END);
  const ends = (g: Game, ...moves: Move[]) => said(play(g, ...moves, END), 1);

  assert.match(ends(rival(['void']), { kind: 'play', order: 'void', from: null }), /приказ «Утратило силу»: снимать нечего, печать из запаса/);
  assert.match(ends(rival(['void'], (g) => { g.districts[1]!.veto = { force: 3 }; }), { kind: 'play', order: 'void', from: null }), /«Утратило силу»: снято — «Вето на выезды»/);
  assert.match(ends(rival(['backdate'], (g) => { g.districts[1]!.open = [paper(1, 1)]; g.zones[0] = [paper(2, 1), paper(3, 1)]; }), { kind: 'play', order: 'backdate' }), /«Задним числом»: ещё одно особое действие/);

  const seize = (from: number, kind: OrderKind) => ends(rival(['seize'], (g) => { g.districts[from]!.hand = [shut(kind)]; }), { kind: 'play', order: 'seize', target: from });
  assert.match(seize(ME, 'void'), /«Выемка»: изъят ваш закрытый приказ «Утратило силу», взамен — печать/);
  assert.match(seize(2, 'void'), /«Выемка»: изъят закрытый приказ — участок «[^»]+», взамен — печать/);
  assert.equal(seize(2, 'void'), seize(2, 'backdate'));
});

test('7. рисунков шесть, все разные, и у «Входящих» и у пометки — свои', () => {
  const html = [...ORDERS.map(({ kind }) => kind), 'inbox' as const, 'lock' as const].map((kind) => (orderPicture(kind) as unknown as { html(): string }).html());
  assert.equal(new Set(html).size, 8);
  assert.ok(html.every((one) => (one.match(/<path/g) ?? []).length >= 2));
});

// ── Советчик и наблюдение ──

test('8. наблюдение с приказами доходит до отчёта тем же, чем ходы по совету; берут, как взял бы бот; взятое и сыгранное видно', () => {
  let taken = 0;
  const seen = { took: 0, played: 0 };
  for (const players of TABLES) {
    const party: Party = { ...partyWithOrders(players, players), watch: true };
    let g = party.game;
    while (g.ask) {
      if (!waitsForMe(g)) { g = playToMe(g, party.styles); continue; }
      const { move } = advise(g, new Set())!;
      if (g.ask.kind === 'take') {
        taken++;
        assert.deepEqual(move, botMove(g, 'mixed'));
      }
      g = move.kind === 'consent' ? answerNeighbour({ game: g, styles: party.styles }, move.answer as 'accept' | 'fee' | 'refuse') : act(g, move);
    }
    const { page } = open(party);
    for (let steps = 0; !party.game.result; steps++) {
      const was = party.game;
      clock.pass(100);
      assert.ok(steps < 200_000, `партия стоит: ${JSON.stringify(party.game.ask)}`);
      // Советчик взял или сыграл — строка хода называет приказ или то, что он сделал.
      for (const e of was === party.game || !isMyTurn(was) && !myTakeAsk(was) ? [] : party.game.log.slice(was.log.length)) {
        if (!('seat' in e) || e.seat !== ME) continue;
        if (e.kind === 'took' || e.kind === 'inbox') {
          assert.ok(page.text('turnLine').includes(`«${title(e.order)}»`), page.text('turnLine'));
          seen.took++;
        } else if (e.kind === 'played') {
          assert.match(page.text('turnLine'), /«Задним числом»|Договор №|Дело толще|нужна ещё подпись|снята|Вето снято|вам печать|печать хранить негде|Изъят приказ|Сосед подписал|Подпись соседа/);
          seen.played++;
        }
      }
    }
    assert.deepEqual(party.game, g, `за столом ${players}`);
  }
  assert.ok(taken >= 8 && seen.took >= 8 && seen.played >= 4, `${taken}, ${JSON.stringify(seen)}`);
});

test('8. просьбы приказом — обе: советчик отвечает словами и знаком, наблюдение не держат, «Играть самому» оставляет вопрос мне', () => {
  for (const order of ['trip', 'candy'] as const) {
    let found: Party | null = null;
    for (let seed = 1; !found; seed++) {
      assert.ok(seed < 500, `«${title(order)}» ни разу не просили`);
      const party = partyWithOrders(4, seed);
      for (let g = party.game; g.ask && !found;) {
        if (g.ask.kind === 'consent' && g.ask.seat === ME && g.ask.order === order) found = { ...party, game: g, read: g.quarter };
        g = waitsForMe(g) ? act(g, botMove(g, 'mixed')) : playOn(g, party.styles);
      }
    }
    const memory = adviceMemory(), was = found.game;
    memory.choose(true);
    const helped = open({ ...found }, memory).page;
    assert.match(helped.text('windowAdvice'), order === 'trip' ? /Примите просьбу: подпись на деле соседа.*Слово его не проверено|Обещанных подписей/ : /Примите зверя с «Коробкой конфет».*Вам \+1/);
    assert.match(helped.html(), /advised acceptIt/);
    memory.choose(false);
    const own: Party = { ...found, watch: true }, mine = open(own).page;
    mine.press('refuseIt');
    assert.equal(own.game, was, 'пока смотрят, отвечает советчик');
    assert.match(mine.text('windowAdvice'), /Принимает/);
    mine.press('watchSelf');
    clock.pass(60_000);
    assert.equal(own.game, was, 'вопрос забрали, а на него ответили');
    mine.press('refuseIt');
    const answer = own.game.log[was.log.length]!;
    assert.ok(answer.kind === 'consent' && answer.answer === 'refuse');
    const watched: Party = { ...found, watch: true };
    open(watched);
    clock.pass(60_000);
    assert.ok(watched.game.log.length > was.log.length && watched.game.log[was.log.length]!.kind === 'consent', 'ответил и пошёл дальше');
  }
});

test('8. «Играть самому» на вопросе о приказе: вопрос остаётся мой; с советчиком знак — на одном, и ведёт до «Взять»', () => {
  const party: Party = { ...asked(3), watch: true }, was = party.game, { page } = open(party);
  page.press('takeBlind');
  assert.equal(party.game, was, 'пока смотрят, отвечает советчик');
  page.press('watchSelf');
  clock.pass(60_000);
  assert.equal(party.game, was);
  page.press('takeBlind');
  assert.deepEqual(party.game, act(was, take(null)));

  for (let seed = 1; seed <= 8; seed++) {
    const own = asked(seed), before = own.game, memory = adviceMemory(), { move } = advise(before, new Set())!, { place } = move as Extract<Move, { kind: 'take' }>;
    memory.choose(true);
    const helped = open(own, memory).page, said = helped.text('windowAdvice');
    assert.ok(said.includes(place === null ? 'из «Входящих»' : `«${title(before.board[place]!)}»`), said);
    const marked = () => [...helped.html().matchAll(/<button [^{]*?advised (take\S+)/g)].map(([, id]) => id);
    if (place !== null) {
      assert.deepEqual(marked(), [`take-${place}`]);
      helped.press(`take-${place}`);
    }
    const last = place === null ? 'takeBlind' : `takeIt-${place}`;
    assert.deepEqual(marked(), [last]);
    clock.pass(500);
    helped.press(last);
    assert.deepEqual(own.game, act(before, move));
  }
});

// ── Сыграть ──

const { styles: STYLES } = partyWithOrders(4, 1);
const partyOf = (game: Game): Party => ({ styles: STYLES, game, read: game.quarter });
// Мой ход за столом на четверых: рука — эта, остальное кладёт change.
const holding = (hand: OrderKind[], change: (g: Game) => void = () => {}): Party => partyOf(lay(4, (g) => {
  g.districts[ME]!.hand = hand.map(shut);
  g.districts[ME]!.open = [paper(1, 1), paper(2, 2, 1), paper(3, 3)];
  change(g);
}, ON));
const extra = (id: number, thickness: number, signs = 0): Case => ({ ...paper(id, thickness, signs), extra: 1 });
type Page = ReturnType<typeof open>['page'];
// Раскрыть карту на своём участке и сыграть.
function playCard(page: Page, i = 0): void {
  page.press('place-d0');
  page.press(`order-${i}`);
  page.press(`playOrder-${i}`);
}
const classOf = (page: Page, id: number): string => page.html().match(new RegExp(`<g ((?:[\\w-]+ )*?)\\{[^{}]*\\} \\{"case":"${id}"`))![1]!;

test('8.1 «Сыграть» — в свой ход, действий не тратит; нельзя — бледная, причина рядом; в наблюдении её нет', () => {
  const party = holding(['backdate', 'certificate']), { page } = open(party);
  page.press('place-d0');
  assert.ok(!page.has('playOrder-0'), 'кнопка — на раскрытой карте');
  page.press('order-0');
  assert.ok(page.can('playOrder-0'));
  page.press('playOrder-0');
  assert.equal(party.game.turn!.actions, 3);
  assert.match(page.text('turnLine'), /Действий: 3$/);
  page.press('order-0');
  assert.ok(!page.can('playOrder-0') && page.text('orderAbout').includes('приказ в этом ходу уже был'));

  const none = open(holding(['seize'])).page;
  none.press('place-d0');
  none.press('order-0');
  assert.ok(!none.can('playOrder-0') && /закрытых приказов/.test(none.text('orderAbout')));

  const rival = asked(), waiting = open({ ...rival, game: { ...rival.game, districts: rival.game.districts.map((d, i) => (i === ME ? { ...d, hand: [shut('void')] } : d)) }, watch: true }).page;
  waiting.press('place-d0');
  assert.ok(!waiting.has('playOrder-0'));
});

test('8.2 «Задним числом»: до второго особого — «ещё одно особое, −2 балла»; прошедшее, приписка и дверь закрыты; цена — в обещанном', () => {
  const party = holding(['backdate'], (g) => { g.zones[0] = [paper(9, 1)]; }), { page } = open(party);
  playCard(page);
  assert.match(page.text('turnLine'), /«Задним числом»: ещё одно особое, −2 балла за второе/);
  assert.match(page.text('panel'), /«Задним числом»: ещё одно особое, −2 балла за второе/);
  assert.ok(!page.can('folder') && /ни приписки, ни двери/.test(page.text('panel')));
  let g = act(party.game, { kind: 'send', case: 9, to: 1 });
  const after = partyOf(g), second = open(after).page;
  second.press('piece-1');
  assert.match(second.text('panel'), /ещё одно особое, −2 балла(?! за)/);
  second.press('force-1');
  const now = stakes(g, { for: 'force', case: 1 });
  assert.equal(now.total, caseValue(g, paper(1, 1)) + g.rules.numbers.forceBonus - 2);
  assert.equal(second.text('windowGain'), signed(now.total));
  assert.match(second.text('windowTerms') + second.text('window'), /Приказ «Задним числом»−2/);
  assert.match(second.text('window'), /Второе особое по приказу «Задним числом»: −2 балла, уже вычтены/);
  second.press('notNow');
  second.press('place-z1');
  assert.ok(!g.turn!.specials.includes('force'));
  g = act(party.game, { kind: 'end' });
  assert.equal(extraFee(g), 0);
});

test('8.3 «Справка»: себе — было и станет до согласия; чужому — «нужна ещё подпись, баллы прежние»; занятое не светится, а коснулись — причина', () => {
  const lie = (g: Game): void => { g.districts[1]!.open = [paper(11, 2), extra(12, 1)]; };
  const party = holding(['certificate'], lie), { page } = open(party);
  playCard(page);
  assert.ok(page.text('asked').includes('на какое дело') && !page.can('certifyGo'));
  assert.ok(/owed-token/.test(classOf(page, 1)) && !/owed-token/.test(classOf(page, 3)), 'толстое не светится');
  assert.ok(/owed-token/.test(classOf(page, 11)) && !/owed-token/.test(classOf(page, 12)), 'занятое не светится');
  page.press('piece-3');
  assert.ok(/дело и так толстое/.test(page.text('panel')) && !page.can('certifyGo'));
  page.press('piece-2');
  assert.match(page.text('asked'), /Подписей: 1 из 2 → 1 из 3\. За дело: \+3 → \+5/);
  page.press('piece-12');
  assert.match(page.text('panel'), /одна чужая «Справка» уже есть/);
  page.press('piece-11');
  assert.match(page.text('asked'), /Нужна ещё подпись: 0 из 2 → 0 из 3\. Баллы прежние: \+3/);
  const was = party.game;
  page.press('certifyGo');
  assert.deepEqual(party.game, act(was, { kind: 'play', order: 'certificate', case: 11 }));
  assert.ok(!page.has('asked') && /нужна ещё подпись/.test(page.text('turnLine')));

  const own = holding(['certificate'], lie), mine = open(own).page;
  playCard(mine);
  mine.press('piece-2');
  mine.press('mapNo');
  assert.ok(!mine.has('asked') && own.game.turn!.played === null, '«Не сейчас» ничего не тратит');
  playCard(mine);
  mine.press('tab-2');
  mine.press('certifyGo');
  assert.equal(own.game.districts[ME]!.open[1]!.thickness, 3);
});

test('8.4 лишняя подпись: отдельная папка, высота стопки, «1 из 3» на листе, в окне и вслух; баллы прежние', () => {
  const plain = paper(1, 2, 1), more = extra(1, 2, 1);
  const kind = beastOf(lay(4), plain), html = (c: Case) => (token(kind, c) as unknown as { html(): string }).html();
  assert.equal(html(plain).includes('extra-folder'), false);
  assert.deepEqual([html(more).match(/<g extra-folder/g)!.length, html(more).match(/<g case-folder/g)!.length], [1, 2]);
  assert.equal(tokenHeight(more), tokenHeight(paper(1, 3)), 'как трёхподписное');
  assert.ok(tokenHeight(more) - tokenHeight(plain) > LAYER * 0.9);
  const { page } = open(holding([], (g) => { g.districts[ME]!.open = [more]; }));
  assert.match(page.html(), /Подписей 1 из 3 — одна лишняя, от «Справки», баллов 3/);
  page.press('piece-1');
  assert.match(page.text('panel'), /подписей 1 из 3.*\+3/);
  assert.ok(!/подпись \+/.test(page.html()), 'подпись ещё не последняя');
  page.press('force-1');
  assert.match(page.text('window'), /подписей 1 из 3/);
});

test('8.5 «Утратило силу»: есть и вето, и «Справка» — что снять; одно — после согласия; ничего — печать; дело закрылось — сказано и сосчитано', () => {
  const both = holding(['void'], (g) => { Object.assign(g.districts[ME]!, { veto: { force: 3 }, open: [extra(1, 2, 1)] }); }), ask = open(both).page;
  playCard(ask);
  assert.ok(ask.text('asked').startsWith('Что снять?') && ask.text('void-veto').includes('«Вето на выезды»') && ask.text('void-1').includes('подписей станет 1 из 2'));
  ask.press('void-1');
  assert.deepEqual(both.game.districts[ME]!.open, [paper(1, 2, 1)]);
  assert.ok(both.game.districts[ME]!.veto.force);

  const one = holding(['void'], (g) => { g.districts[ME]!.veto = { force: 3 }; }), page = open(one).page;
  playCard(page);
  assert.match(page.text('asked'), /Снять вето\?«Вето на выезды»/);
  page.press('voidGo');
  assert.ok(!one.game.districts[ME]!.veto.force && /Вето снято/.test(page.text('turnLine')));

  const none = holding(['void'], (g) => { g.districts[ME]!.seals = 1; }), idle = open(none).page;
  playCard(idle);
  assert.match(idle.text('asked'), /Снимать нечего: будет печатьПечатей было 1, станет 2/);
  idle.press('voidGo');
  assert.equal(none.game.districts[ME]!.seals, 2);

  const ready = holding(['void'], (g) => { g.districts[ME]!.open = [extra(1, 2, 2)]; }), last = open(ready).page;
  playCard(last);
  assert.match(last.text('asked'), /подписи собраны, дело закроется — \+3/);
  last.press('voidGo');
  assert.equal(ready.game.districts[ME]!.points, 3);
  assert.match(last.text('turnLine'), /дело закрыто: .+ \+3/);
  assert.match(said(act(ready.game, END), ME), /«Утратило силу»: лишняя подпись снята — .+, подписи собраны, убыл/);
});

test('8.6 «Выемка»: «Изъять» — на участке с закрытым приказом; нет закрытых или последний квартал — причина; что досталось — в строке, соседям — нет', () => {
  const party = holding(['seize'], (g) => { g.districts[2]!.hand = [shut('void')]; g.districts[1]!.hand = [{ order: 'void', open: true }]; }), { page } = open(party);
  page.press('place-d1');
  assert.ok(!page.can('seize-1') && /закрытых приказов у соперника нет/.test(page.text('panel')));
  page.press('place-d2');
  page.press('seize-2');
  assert.ok(!page.text('asked').includes('Утратило силу'), 'какой — до согласия не сказано');
  page.press('seizeGo');
  assert.match(page.text('turnLine'), /Изъят приказ «Утратило силу»/);
  assert.deepEqual(party.game.districts[ME]!.hand, [shut('void')]);
  assert.doesNotMatch(protocol(act(party.game, END), 3).flatMap(({ lines }) => lines).join(), /Утратило силу/);

  const late = holding(['seize'], (g) => { g.quarter = g.rules.quarters; g.districts[2]!.hand = [shut('void')]; }), end = open(late).page;
  end.press('place-d2');
  assert.ok(!end.can('seize-2') && /в последнем квартале/.test(end.text('panel')));
  assert.ok(!open(holding(['void'], (g) => { g.districts[2]!.hand = [shut('void')]; })).page.has('seize-2'));

  // С карты на своём участке — у кого, если есть из кого выбрать.
  const many = holding(['seize'], (g) => { g.districts[2]!.hand = [shut('void')]; g.districts[3]!.hand = [shut('void'), shut('seize')]; }), choice = open(many).page;
  playCard(choice);
  assert.match(choice.text('seizeAt-3'), /2 закрытых приказа/);
  choice.press('seizeAt-2');
  assert.equal(many.game.districts[2]!.hand.length, 0);
});

test('8.8 рассказ: у каждого приказа — свой шаг; «Справка» движется к моему делу, «Выемка» молчит о том, что изъято', () => {
  const g = lay(4, (t) => { t.districts[ME]!.hand = [shut('certificate')]; t.districts[1]!.open = [paper(11, 2)]; }, ON);
  const [step] = story(g, act(g, { kind: 'play', order: 'certificate', case: 11 }));
  assert.deepEqual(step, { actor: ME, kind: 'order', order: 'certificate', seat: ME, to: 1, spot: { case: extra(11, 2), at: { seat: 1 } } });
  const taken = (kind: OrderKind) => {
    const from = lay(4, (t) => { t.districts[ME]!.hand = [shut('seize')]; t.districts[1]!.hand = [shut(kind)]; }, ON);
    return story(from, act(from, { kind: 'play', order: 'seize', target: 1 }));
  };
  assert.deepEqual(taken('void'), taken('backdate'));
  const closed = lay(4, (t) => { t.districts[ME]!.hand = [shut('void')]; t.districts[ME]!.open = [extra(1, 1, 1)]; }, ON);
  assert.deepEqual(story(closed, act(closed, { kind: 'play', order: 'void', from: 1 })).map(({ kind }) => kind), ['order', 'leave']);
});

test('8.9 метка у участка: сколько приказов и есть ли закрытый; какой — в разметке нет; пустая рука — без метки', () => {
  const seen = (hand: HeldOrder[]) => {
    const { page } = open(holding([], (g) => { g.districts[1]!.hand = hand; }));
    return page.html();
  };
  assert.ok(!seen([]).includes('hand-mark'));
  assert.match(seen([shut('void'), { order: 'seize', open: true }]), /"tip":"hand-1"/);
  assert.match(seen([shut('void')]), /На руке — 1 приказ, закрытый/);
  assert.equal(seen([shut('void')]), seen([shut('backdate')]));
});

test('10. советчик ведёт к «Сыграть»: своя земля, приказ, кнопка; открыли вопрос о другом приказе — молчит', () => {
  const party = holding(['void', 'certificate'], (g) => {
    Object.assign(g.districts[ME]!, { veto: { force: 3, meeting: 3, move: 3 }, open: [paper(1, 1)] });
    Object.assign(g.turn!, { actions: 0, specials: ['folder'], clean: false });
  });
  const memory = adviceMemory();
  memory.choose(true);
  const { page } = open(party, memory), marks = () => [...page.html().matchAll(/advised ([\w-]+)/g)].map(([, id]) => id);
  assert.deepEqual(advise(party.game, new Set())!.move, { kind: 'play', order: 'void', from: null });
  assert.match(page.text('advice'), /Сыграйте «Утратило силу»: снять вето.*Суд запретил выезды, сборы, переселения.*Как: коснитесь своей земли/);
  page.press('place-d0');
  assert.deepEqual(marks(), ['order-0']);
  assert.match(page.text('adviceLine'), /приказа в синей рамке: «Утратило силу»/);
  page.press('order-1');
  assert.deepEqual(marks(), ['order-0'], 'раскрыт другой');
  page.press('playOrder-1');
  assert.ok(page.has('asked') && !marks().length && !page.has('adviceLine'), 'касание сейчас значит другой приказ');
  page.press('mapNo');
  page.press('order-0');
  assert.deepEqual(marks(), ['playOrder-0']);
  assert.match(page.text('adviceLine'), /«Сыграть»/);
  page.press('order-0');
  assert.deepEqual(marks(), ['order-0'], 'свернули — знак вернулся');
  page.press('order-0');
  page.press('playOrder-0');
  assert.deepEqual(marks(), ['voidGo']);
  const was = party.game;
  page.press('voidGo');
  assert.deepEqual(party.game, act(was, { kind: 'play', order: 'void', from: null }));
});

test('10. вопрос «взять» в первой партии: подсказка одна, с любым касанием уходит; с советчиком молчит', () => {
  const show_ = (on: boolean) => {
    const party = asked(), memory = adviceMemory(), hints = hintMemory();
    memory.choose(on);
    const does = { moved() {}, title() {}, protocol() {}, rules() {}, report() {}, ask() {}, answered() {} };
    return show(gameScreen(party, does, { ...hints, wants: (id) => !memory.on() && hints.wants(id) }, undefined, memory));
  };
  assert.ok(!show_(true).has('hint'));
  const page = show_(false);
  assert.ok(page.text('hint').startsWith(HINT_TEXTS.take));
  page.press('take-0');
  assert.ok(!page.has('hint') && page.has('takeIt-0'), 'касание и закрыло её, и раскрыло правило');
  assert.ok(!show_(false).has('hint'), 'второй раз — нет');
  hintMemory().restore();
  assert.ok(show_(false).has('hint'), '«Вернуть подсказки» возвращает и её');
});

test('11. светится то, что можно, а обещанное выходит: 200 партий, каждый мой ход', () => {
  const kinds = ['backdate', 'certificate', 'void', 'seize'] as const, does: AimDoes = { sign() {}, repay() {}, deal() {}, force() {}, meeting() {}, raid() {}, folder() {}, complaint() {} };
  const met: Record<string, number> = {};
  const points = (g: Game): number => g.districts[ME]!.points;
  for (let seed = 1; seed <= 200; seed++) {
    const players = TABLES[seed % TABLES.length]!, { game, styles } = partyWithOrders(players, seed);
    let g = game;
    for (let turns = 0; g.ask;) {
      if (!isMyTurn(g)) { g = act(g, waitsForMe(g) ? botMove(g, 'mixed') : botMove(g, styles[g.ask.seat - 1]!)); continue; }
      const legal = legalMoves(g).flatMap((m) => (m.kind === 'play' ? [m] : [])), of = (kind: OrderKind) => legal.filter(({ order }) => order === kind);
      const lit = aims({ game: g, styles }, { place: null, case: null }, null, does, 'certificate').target!.ids;
      assert.deepEqual([...lit].sort(), of('certificate').map((m) => (m as { case: number }).case).sort());
      for (const kind of kinds) {
        if (!g.districts[ME]!.hand.some(({ order }) => order === kind)) continue;
        assert.equal(whyNotOrder(g, g.turn!, kind) === null, of(kind).length > 0, kind);
        met[kind] = (met[kind] ?? 0) + 1;
      }
      if (of('void').length) assert.deepEqual(voidOffers(g).length ? voidOffers(g).map(({ from }) => from) : [null], of('void').map((m) => (m as { from: number | null }).from));
      if (of('seize').length || !g.districts[ME]!.hand.some(({ order }) => order === 'seize')) assert.deepEqual(seizeOffers(g).map(({ target }) => target), of('seize').map((m) => (m as { target: number }).target));

      for (const move of of('certificate')) {
        const { case: id } = move as { case: number }, promised = certificate(g, id).now;
        assert.deepEqual(act(g, move).districts.flatMap(({ open }) => open).find((c) => c.id === id), promised);
      }
      // «Задним числом» и два особых: сколько обещало окно второго — столько и вышло.
      if (!g.turn!.played && !g.turn!.specials.length && g.turn!.actions > 1 && turns++ < 3) {
        const on = act({ ...g, districts: g.districts.map((d, i) => (i ? d : { ...d, hand: [shut('backdate')] })) }, { kind: 'play', order: 'backdate' });
        const special = legalMoves(on).filter((m) => ['force', 'move', 'send', 'complaint'].includes(m.kind));
        const first = special[seed % Math.max(1, special.length)];
        let two = first ? playOn(act(on, first), styles) : on;
        while (two.ask?.kind === 'rollSeal') two = playOn(act(two, { kind: 'seal', use: false }), styles);
        const seconds = first && isMyTurn(two) && two.turn!.specials.length === 1 ? legalMoves(two).filter((m) => ['force', 'meeting', 'raid', 'move', 'send', 'complaint'].includes(m.kind)) : [];
        for (const kind of new Set(seconds.map((m) => m.kind))) {
          const all = seconds.filter((m) => m.kind === kind), move = all[(seed * 7) % all.length]!, was = points(two);
          let after = playOn(act(two, move), styles);
          assert.equal(extraFee(two), 2);
          if (move.kind === 'move') {
            const offer = moveOffers({ game: two, styles }, findCase(two, ME, move.case)!.case).find(({ to }) => to === move.to)!, terms = move.note ? offer.note! : offer.usual;
            if (terms.why === null) assert.equal(points(after) - was, terms.gain, 'переселение');
            else continue;
          } else if (move.kind === 'send') {
            assert.equal(points(after) - was, sendOffers(two, findCase(two, ME, move.case)!.case).find(({ to }) => to === move.to)!.usual.gain);
          } else if (move.kind === 'complaint') {
            if (after.ask?.kind === 'rollSeal') after = playOn(act(after, { kind: 'seal', use: true }), styles);
            const got = points(after) - was;
            assert.equal(verdict(after).total, got, 'кляуза');
            if (!move.safe && !after.log.slice(two.log.length).some((e) => e.kind === 'safeOpened')) assert.ok(complaintRules(two)[0].includes(` ${signed(got)}`), `${complaintRules(two)[0]} — ${got}`);
          } else if (move.kind === 'force' || move.kind === 'meeting' || move.kind === 'raid') {
            const bet = betOf(move), { total: promised } = stakes(two, bet), ask = mySealAsk(after);
            if (ask) {
              assert.equal(stakes(after, bet).total, promised, 'и на вопросе о печати');
              after = act(after, { kind: 'seal', use: true });
            }
            const o = outcome(two, after, bet), plan = o.terms.filter((t) => t.plan).reduce((sum, t) => sum + t.amount, 0);
            if (o.success) {
              assert.equal(points(after) - was, promised + plan, kind);
              assert.equal(total(o.terms), promised + plan);
            } else assert.ok(o.changes.some((line) => line.includes('«Задним числом»: −2 балла')));
          }
          met[kind] = (met[kind] ?? 0) + 1;
        }
      }
      g = act(g, botMove(g, 'mixed'));
    }
  }
  for (const kind of [...kinds, 'force', 'meeting', 'raid', 'move', 'send', 'complaint']) assert.ok((met[kind] ?? 0) >= 10, `${kind}: ${met[kind]}`);
});

test('партия с приказами доигрывается и без адреса: ключ и колода — в записи', () => {
  const party = asked(4), again = restoreParty(JSON.parse(JSON.stringify(party)))!;
  assert.deepEqual(again.game, party.game);
  assert.ok(playToTurn(again.game, again.styles).rules.options.cards);
});
