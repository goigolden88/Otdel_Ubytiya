// Приказы на экране: окно «взять», своя и чужая рука, протокол, наблюдение. Партии — с тем
// набором, который экран умеет (partyWithOrders); правила приказов проверяет orders.test.ts.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { adviceMemory } from '../src/advice.ts';
import { ORDERS, type OrderKind } from '../src/data/orders.ts';
import type { Players } from '../src/data/tables.ts';
import { answerNeighbour, cardWaits, createParty, isMyTurn, ME, myTakeAsk, playOn, playToMe, restoreParty, waitsForMe, type Party } from '../src/party.ts';
import { advise } from '../src/rules/advice.ts';
import { botMove } from '../src/rules/bots.ts';
import { act } from '../src/rules/game.ts';
import type { Game, HeldOrder, Move } from '../src/rules/types.ts';
import { gameScreen, newView } from '../src/ui/game.ts';
import { parts } from '../src/ui/log.ts';
import { orderPicture } from '../src/ui/map/pictures.ts';
import { story } from '../src/ui/map/story.ts';
import { partyWithOrders } from '../src/ui/orders.ts';
import { blockRows, protocol } from '../src/ui/protocol.ts';
import { byGender } from '../src/ui/words.ts';
import { installClock, installDom, show } from './dom.ts';
import { END, lay, paper, play, playToTurn } from './table.ts';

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

test('1. пробная колода: три вида по шесть карт за любым столом; обычная партия — без приказов и та же', () => {
  for (const players of TABLES) {
    const { game } = partyWithOrders(players, 3), all = [...game.inbox, ...game.board];
    assert.deepEqual((['backdate', 'void', 'seize'] as const).map((kind) => all.filter((one) => one === kind).length), [6, 6, 6]);
    assert.equal(all.length, 18);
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
  assert.equal(page.text('orderAbout'), seize.rule(g.rules.numbers) + seize.text);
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
  const named = rows.match(/«(Задним числом|Утратило силу|Выемка)»/g)!.length, drawn = rows.match(/<svg/g)!.length;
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

test('8. наблюдение с приказами доходит до отчёта тем же, чем ходы по совету; берут, как взял бы бот', () => {
  let taken = 0;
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
    open(party);
    for (let steps = 0; !party.game.result; steps++) {
      clock.pass(400);
      assert.ok(steps < 50_000, `партия стоит: ${JSON.stringify(party.game.ask)}`);
    }
    assert.deepEqual(party.game, g, `за столом ${players}`);
  }
  assert.ok(taken >= 8, String(taken));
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
    const own = asked(seed), before = own.game, memory = adviceMemory(), { move } = advise(before, new Set())!;
    memory.choose(true);
    const helped = open(own, memory).page, marked = () => [...helped.html().matchAll(/<button [^{]*?advised (take\S+)/g)].map(([, id]) => id);
    const place = (move as Extract<Move, { kind: 'take' }>).place;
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

test('партия с приказами доигрывается и без адреса: ключ и колода — в записи', () => {
  const party = asked(4), again = restoreParty(JSON.parse(JSON.stringify(party)))!;
  assert.deepEqual(again.game, party.game);
  assert.ok(playToTurn(again.game, again.styles).rules.options.cards);
});
