// Приказы (У-27…У-30) по строкам задачи: колода и Доска, взять, тайна, сыграть — и все шесть
// карт. Ключ options.cards здесь назван прямо: от умолчания проверки не зависят.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOTS, type BotStyle } from '../src/data/bots.ts';
import type { Habit } from '../src/data/habits.ts';
import { NUMBERS } from '../src/data/numbers.ts';
import { ORDERS, type OrderKind } from '../src/data/orders.ts';
import type { Players } from '../src/data/tables.ts';
import { createParty, ME, myConsentAsk, openQuarter, restoreParty } from '../src/party.ts';
import { advise } from '../src/rules/advice.ts';
import { botMove } from '../src/rules/bots.ts';
import { act, newGame, type Setup } from '../src/rules/game.ts';
import { legalMoves, whyNot } from '../src/rules/moves.ts';
import { below, createRandom, next } from '../src/rules/random.ts';
import { caseValue, isThick, signsToGo } from '../src/rules/state.ts';
import type { ConsentAnswer, Favour, Game, HeldOrder, LogEntry, Move } from '../src/rules/types.ts';
import { handView, visibleLog } from '../src/rules/view.ts';
import { account } from '../src/ui/accounts.ts';
import { adviceText } from '../src/ui/advice-words.ts';
import { story } from '../src/ui/map/story.ts';
import { outcome } from '../src/ui/outcome.ts';
import { added, allCases, END, lay, LOOSE, paper, play, STRICT, until, withCards, withDie } from './table.ts';

type Change = (g: Game) => void;
const NONE: Change = () => {};
const RIVAL = 1, TABLES: Players[] = [2, 3, 4, 5, 6];
// «Лишний» там, где запреты LOOSE, — и только там.
const NOISY: [Habit, Habit] = ['whistle', 'stock'];

const ON: Partial<Setup> = { options: { cards: true, notes: true } };
const seat = (g: Game, i: number) => g.districts[i]!;
const has = (list: readonly LogEntry[], kind: LogEntry['kind']) => list.some((e) => e.kind === kind);
const shut = (...orders: OrderKind[]): HeldOrder[] => orders.map((order) => ({ order, open: false }));
const listed = (g: Game, move: Move) => legalMoves(g).some((m) => JSON.stringify(m) === JSON.stringify(move));

// Мой ход первого квартала, на руке — эти приказы.
const holding = (orders: OrderKind[], change: Change = NONE, players: Players = 3, setup: Partial<Setup> = {}) => lay(players, (g) => {
  seat(g, ME).hand = shut(...orders);
  change(g);
}, { ...ON, ...setup });

const BACKDATE: Move = { kind: 'play', order: 'backdate' };
const certify = (id: number): Move => ({ kind: 'play', order: 'certificate', case: id });
const annul = (from: number | null): Move => ({ kind: 'play', order: 'void', from });
const take = (place: number | null): Move => ({ kind: 'take', place });
const sign = (id: number): Move => ({ kind: 'sign', case: id });

// Кончить квартал q − 1 и открыть следующий: первым в нём ходит участок (q − 1) % игроков.
const opening = (quarter: number, players: Players = 3, change: Change = NONE, setup: Partial<Setup> = {}) => act(lay(players, (g) => {
  g.quarter = quarter - 1;
  g.queue = [];
  change(g);
}, { ...ON, ...setup }), END);

const refuses = (g: Game, move: Move, why: RegExp) => {
  assert.match(whyNot(g, move)!, why);
  assert.throws(() => act(g, move), why);
  assert.ok(!listed(g, move));
};

// ── Колода ──

test('3. шесть приказов по три карты, у каждого имя, короткое правило и шутка; вдвоём без «Командировки»', () => {
  assert.deepEqual(ORDERS.map(({ kind, count, title }) => [kind, count, title]), [
    ['backdate', 3, 'Задним числом'], ['trip', 3, 'Командировка'], ['certificate', 3, 'Справка о справке'],
    ['void', 3, 'Утратило силу'], ['candy', 3, 'Коробка конфет'], ['seize', 3, 'Выемка'],
  ]);
  for (const { title, rule, text } of ORDERS) {
    const words = rule(NUMBERS);
    assert.ok(words.length > 20 && words.length <= 110, `${title}: ${words.length}`);
    assert.ok(text.length > 10);
  }
  assert.match(ORDERS[0]!.rule(NUMBERS), /−2 к счёту/);
  assert.match(ORDERS[0]!.rule({ backdateFee: 7 }), /−7 к счёту/);

  for (const players of TABLES) {
    const g = newGame({ players, seed: 3, ...ON }), all = [...g.inbox, ...g.board];
    assert.equal(all.length, players === 2 ? 15 : 18);
    assert.equal(all.includes('trip'), players !== 2);
    assert.deepEqual([g.board.length, g.discard.length], [players === 2 ? 0 : 3, 0]);
  }
  assert.deepEqual([NUMBERS.handLimit, NUMBERS.boardSize, [...NUMBERS.orderQuarters], NUMBERS.backdateFee], [2, 3, [2, 4, 6], 2]);
});

test('3. набор карт подменяют при создании партии, как события', () => {
  const g = newGame({ players: 2, seed: 1, ...ON, orders: [{ kind: 'trip', count: 4 }] });
  assert.deepEqual([g.inbox, g.rules.orders], [Array(4).fill('trip'), [{ kind: 'trip', count: 4 }]]);
});

test('1. без ключа — ни колоды, ни вопроса; раздача дел от ключа не зависит', () => {
  for (const players of TABLES) {
    const off = newGame({ players, seed: 5, options: { cards: false } }), on = newGame({ players, seed: 5, ...ON });
    assert.deepEqual([off.inbox, off.board, off.discard], [[], [], []]);
    const dealt = (g: Game) => g.log.filter((e) => e.kind === 'dealt');
    assert.deepEqual(dealt(on), dealt(off));
    let g = off;
    while (g.ask) {
      assert.notEqual(g.ask.kind, 'take');
      g = act(g, botMove(g, 'mixed'));
    }
    assert.ok(!g.log.some(({ kind }) => ['took', 'tookBlind', 'inbox', 'played', 'burnt'].includes(kind)));
  }
});

// ── Взять ──

test('4. приказ — первый вопрос хода во 2, 4 и 6-м квартале, и в последнем тоже; дела — после ответа', () => {
  for (const players of TABLES) {
    let g = newGame({ players, seed: 7, events: [], ...ON });
    const asked = new Map<number, number[]>();
    while (g.ask) {
      if (g.ask.kind !== 'take') {
        g = act(g, g.ask.kind === 'turn' ? END : botMove(g, 'mixed'));
        continue;
      }
      asked.set(g.quarter, [...asked.get(g.quarter) ?? [], g.ask.seat]);
      assert.equal(g.turn!.seat, g.ask.seat, 'ход уже его');
      assert.equal(g.log.at(-1)!.kind, 'turn');
      const after = act(g, take(0)), log = added(g, after);
      assert.deepEqual(after.ask, { kind: 'turn', seat: g.ask.seat });
      assert.deepEqual(log.map((e) => e.kind), ['took', 'drawn', 'drawn']);
      assert.ok(log.every((e) => 'seat' in e && e.seat === g.ask!.seat));
      assert.deepEqual(after.turn, g.turn, 'действий столько же');
      g = after;
    }
    // Рука — два: во второй раз берут последний, дальше она полна.
    const round = (quarter: number) => Array.from({ length: players }, (_, i) => (quarter - 1 + i) % players);
    assert.deepEqual([...asked], [[2, round(2)], [4, round(4)]]);
  }
  const last = opening(6, 5);
  assert.deepEqual([last.quarter, last.rules.quarters, last.ask], [6, 6, { kind: 'take', seat: 0 }]);
});

test('4. отказаться нельзя, и другим ходом не ответить', () => {
  const g = opening(2);
  assert.deepEqual(legalMoves(g), [take(0), take(1), take(2), take(null)]);
  for (const move of [END, sign(1), BACKDATE, { kind: 'risk', take: false }] satisfies Move[]) assert.match(whyNot(g, move)!, /сначала приказ/);
  for (const place of [3, -1, 0.5, undefined]) assert.match(whyNot(g, { kind: 'take', place } as Move)!, /на этом месте Доски/);
  assert.match(whyNot(act(g, take(0)), take(0))!, /сейчас ход/);
});

test('4. на руке два или брать нечего — вопроса нет, ход идёт как обычно', () => {
  const full = opening(2, 3, (g) => { seat(g, RIVAL).hand = shut('void', 'void'); });
  const none = opening(2, 3, (g) => Object.assign(g, { inbox: [], board: [], discard: [] }));
  const early = opening(3);
  for (const g of [full, none, early]) {
    assert.equal(g.ask!.kind, 'turn');
    assert.deepEqual(g.log.slice(-3).map((e) => e.kind), ['drawn', 'drawn', 'turn']);
  }
  const one = opening(2, 3, (g) => { seat(g, RIVAL).hand = shut('void'); });
  assert.equal(one.ask!.kind, 'take');
});

test('4. за бота до карты квартала не отвечают: вопрос — уже в его ход', () => {
  let { game } = createParty(4, 9, null, { cards: true });
  while (game.quarter < 2) game = act(game, legalMoves(game).at(-1)!);
  const styles: BotStyle[] = ['mixed', 'mixed', 'mixed'], g = openQuarter(game, styles);
  assert.ok(g.ask!.kind === 'take' || g.ask!.seat === ME);
  assert.ok(!g.log.some((e) => e.kind === 'took' || e.kind === 'tookBlind'));
});

test('5. место на Доске занимает верхняя карта стопки; кончилась стопка — замешан сброс', () => {
  const set = (inbox: OrderKind[], discard: OrderKind[] = []): Change => (g) => Object.assign(g, { inbox, discard, board: ['backdate', 'trip', 'void'] });
  const g = act(opening(2, 3, set(['seize', 'candy'])), take(1));
  assert.deepEqual([g.board, g.inbox, seat(g, RIVAL).hand], [['backdate', 'seize', 'void'], ['candy'], [{ order: 'trip', open: true }]]);
  const mixed = act(opening(2, 3, set([], ['candy', 'candy'])), take(0));
  assert.deepEqual([mixed.board, mixed.inbox, mixed.discard], [['candy', 'trip', 'void'], ['candy'], []]);
  const blind = act(opening(2, 3, set([], ['candy', 'candy'])), take(null));
  assert.deepEqual([blind.inbox, blind.discard, seat(blind, RIVAL).hand], [['candy'], [], shut('candy')]);

  // Карт больше нет — место пустует, вслепую брать нечего; появились — Доску дополнили.
  const poor = opening(2, 3, set([])), gap = act(poor, take(0));
  assert.match(whyNot(poor, take(null))!, /пусто/);
  assert.deepEqual(legalMoves(poor), [take(0), take(1), take(2)]);
  assert.deepEqual(gap.board, ['trip', 'void']);
  assert.deepEqual(act({ ...gap, discard: ['seize'] }, END).board, ['trip', 'void', 'seize']);
});

test('5. сброс замешивают случаем партии: порядок бывает разным', () => {
  const g = opening(2, 3, (t) => Object.assign(t, { inbox: [], discard: ['candy', 'seize', 'void'] }));
  for (const order of ['candy', 'seize', 'void'] as const) until(g, take(null), (after) => seat(after, RIVAL).hand[0]!.order === order);
});

test('5. вдвоём Доску выкладывают заново во 2, 4 и 6-м квартале, а взятое не пополняют', () => {
  let g = newGame({ players: 2, seed: 4, events: [], ...ON });
  const boards = new Map<number, OrderKind[]>();
  while (g.ask) {
    if (g.ask.kind !== 'take') {
      const before = g;
      g = act(g, g.ask.kind === 'turn' ? END : botMove(g, 'mixed'));
      if (g.quarter > before.quarter && [2, 4, 6].includes(g.quarter)) {
        assert.equal(g.board.length, 3);
        assert.deepEqual(g.discard, [...before.discard, ...before.board], 'прежняя Доска — в сбросе');
        boards.set(g.quarter, g.board);
      } else if (!g.result) assert.deepEqual(g.board, before.board);
      continue;
    }
    const left = g.board.slice(1), stack = g.inbox;
    g = act(g, take(0));
    assert.deepEqual([g.board, g.inbox], [left, stack]);
  }
  assert.deepEqual([...boards.keys()], [2, 4, 6]);
});

// ── Тайна ──

test('6. с Доски — открыто, вслепую — тайна хозяина: ни рука, ни журнал карты не называют', () => {
  const g = opening(2, 3, (t) => { t.inbox = ['seize', 'void']; }), kind = g.board[0]!;
  const open = act(g, take(0)), blind = act(g, take(null));
  assert.deepEqual(handView(open, ME, RIVAL), { open: [kind], closed: 0, secret: null });
  assert.deepEqual(handView(blind, ME, RIVAL), { open: [], closed: 1, secret: null });
  assert.deepEqual(handView(blind, RIVAL, RIVAL), { open: [], closed: 1, secret: ['seize'] });
  assert.deepEqual(added(g, open)[0], { kind: 'took', seat: RIVAL, order: kind });
  assert.deepEqual(added(g, blind).slice(0, 2), [{ kind: 'tookBlind', seat: RIVAL }, { kind: 'inbox', seat: RIVAL, order: 'seize' }]);
  const seen = (me: number) => visibleLog(blind, me).filter((e) => e.kind === 'tookBlind' || e.kind === 'inbox').map((e) => e.kind);
  assert.deepEqual([seen(ME), seen(RIVAL)], [['tookBlind'], ['tookBlind', 'inbox']]);
});

// Партии, где приказы берут и играют наугад, а остальное решают боты.
function* games(players: Players, seed: number): Generator<Game> {
  const styles = Object.keys(BOTS) as BotStyle[], r = createRandom(seed + 77);
  let g = newGame({ players, seed, ...ON });
  while (g.ask) {
    yield g;
    const orders = legalMoves(g).filter(({ kind }) => kind === 'take' || kind === 'play');
    g = act(g, orders.length && (g.ask.kind === 'take' || next(r) < 0.1) ? orders[below(r, orders.length)]! : botMove(g, styles[(g.ask.seat + seed) % styles.length]!));
  }
}

test('6. подмена чужих закрытых карт и порядка «Входящих» не меняет ни ходы ботов, ни совет', () => {
  const kinds = ORDERS.map(({ kind }) => kind), tried: ReadonlySet<string> = new Set();
  let hidden = 0;
  for (const players of TABLES) {
    for (let seed = 0; seed < 6; seed++) {
      for (const g of games(players, seed)) {
        const me = g.ask!.seat;
        const other: Game = { ...g, inbox: g.inbox.slice().reverse(), districts: g.districts.map((d, i) => (i === me ? d : {
          ...d, hand: d.hand.map((held) => (held.open ? held : { ...held, order: kinds[(kinds.indexOf(held.order) + 1) % kinds.length]! })),
        })) };
        if (g.districts.some((d, i) => i !== me && d.hand.some(({ open }) => !open))) hidden++;
        for (const style of Object.keys(BOTS) as BotStyle[]) assert.deepEqual(botMove(other, style), botMove(g, style));
        const advice = advise(g, tried)!;
        assert.deepEqual(advise(other, tried), advice);
        // Слов о приказах у советчика пока нет: сыграть не советует, а на «какой взять» не падает.
        for (const choice of [advice, advice.instead, advice.untried]) assert.notEqual(choice?.move.kind, 'play');
        assert.doesNotMatch(JSON.stringify(adviceText(g, advice)), /undefined|NaN/);
        assert.deepEqual(g.districts.map((_, i) => i === me || handView(other, me, i)), g.districts.map((_, i) => i === me || handView(g, me, i)));
        assert.equal(whyNot(g, botMove(g, 'mixed')), null);
      }
    }
  }
  assert.ok(hidden > 500, `чужая закрытая карта была лишь в ${hidden} вопросах`);
});

// ── Сыграть ──

test('7. приказ — один за ход, действий не стоит, карта — в сброс, журнал пишет какая', () => {
  const g = holding(['void', 'backdate'], (t) => { t.turn!.actions = 0; }), after = act(g, annul(null));
  assert.deepEqual(after.turn, { ...g.turn!, played: 'void' });
  assert.deepEqual([after.discard, seat(after, ME).hand], [['void'], shut('backdate')]);
  assert.deepEqual(added(g, after)[0], { kind: 'played', seat: ME, order: 'void' });
  refuses(after, BACKDATE, /приказ в этом ходу уже был/);
  refuses(holding([]), BACKDATE, /на руке нет/);
  // Следующий ход — новый приказ.
  let later = act(after, END);
  while (later.ask!.seat !== ME) later = act(later, later.ask!.kind === 'take' ? take(0) : END);
  if (later.ask!.kind === 'take') later = act(later, take(0));
  assert.equal(whyNot(later, BACKDATE), null);
});

test('7. из двух одинаковых уходит закрытый; не в свой ход приказов не играют', () => {
  const g = holding([], (t) => { seat(t, ME).hand = [{ order: 'void', open: true }, { order: 'void', open: false }]; });
  assert.deepEqual(seat(act(g, annul(null)), ME).hand, [{ order: 'void', open: true }]);
  assert.match(whyNot(act(holding(['void']), END), annul(null))!, /на руке нет/);
});

test('7. не сыграли до конца года — сгорели без штрафа, карты — в сбросе', () => {
  const end = (hand: HeldOrder[]) => {
    const g = act(lay(3, (t) => {
      t.quarter = t.rules.quarters;
      t.queue = [];
      seat(t, ME).hand = hand;
    }, ON), END);
    assert.ok(g.result);
    return g;
  };
  const burnt = end([...shut('seize'), { order: 'void', open: true }]);
  assert.deepEqual(burnt.log.filter((e) => e.kind === 'burnt'), [{ kind: 'burnt', seat: ME, orders: ['seize', 'void'] }]);
  assert.deepEqual([seat(burnt, ME).hand, burnt.discard, burnt.log.at(-1)!.kind], [[], ['seize', 'void'], 'finish']);
  assert.deepEqual(burnt.districts.map((d) => d.points), end([]).districts.map((d) => d.points));
});

// ── «Командировка» ──

const favour = (order: Favour) => (id: number, to = RIVAL): Move => ({ kind: 'play', order, case: id, to });
const trip = favour('trip'), candy = favour('candy');
const consent = (answer: ConsentAnswer): Move => ({ kind: 'consent', answer });
const YES = consent('accept'), NO = consent('refuse');

// Дела — на моём участке и в зоне, и соседям есть что подписать взамен.
const errand: Change = (g) => {
  seat(g, ME).open = [paper(1, 1), paper(2, 3)];
  g.zones[0] = [paper(3, 1)];
  for (const i of [RIVAL, 2]) seat(g, i).open = [paper(10 * i, 2)];
};
const errandWith = (change: Change): Change => (g) => { errand(g); change(g); };

test('«Командировка»: сосед согласился — подпись на моём деле, а я должен ему свою', () => {
  const g = holding(['trip'], errandWith((t) => { seat(t, ME).veto = { sign: 1, move: 1 }; t.turn!.actions = 0; })), asked = act(g, trip(2));
  assert.deepEqual(asked.ask, { kind: 'consent', seat: RIVAL, from: ME, case: 2, order: 'trip' });
  assert.deepEqual([seat(asked, ME).hand, asked.turn!.played, asked.discard], [shut('trip'), null, []], 'приказ ещё на руке');
  const after = act(asked, YES);
  assert.deepEqual(added(g, after), [
    { kind: 'asked', seat: ME, to: RIVAL, case: 2, order: 'trip' },
    { kind: 'consent', seat: RIVAL, from: ME, case: 2, answer: 'accept', order: 'trip' },
    { kind: 'played', seat: ME, order: 'trip', to: RIVAL, case: 2 },
    { kind: 'signed', seat: ME, case: 2, signs: 1 },
  ]);
  assert.deepEqual(seat(after, ME).open, [paper(1, 1), paper(2, 3, 1)]);
  assert.deepEqual(seat(after, ME).owes, { to: RIVAL, quarter: 2 });
  assert.deepEqual([seat(after, ME).hand, after.discard], [[], ['trip']]);
  // Ни действия, ни особого, ни подписи, ни договора, ни приёма у соседа; вето суда не помеха.
  assert.deepEqual(after.turn, { ...g.turn!, played: 'trip' });
  assert.deepEqual([seat(after, ME).contracts, seat(after, RIVAL).hosted, seat(after, RIVAL).points], [0, 0, 0]);
  assert.deepEqual(act(asked, YES), act(asked, botMove(asked, 'risk')), 'бот согласен');
});

test('«Командировка»: последняя подпись закрывает дело мне — баллы, план и юбилей; из зоны — тоже', () => {
  const events: Setup['events'] = [{ kind: 'calm', event: 'jubilee', count: 8 }];
  const g = holding(['trip'], errandWith((t) => { Object.assign(seat(t, ME), { open: [paper(1, 3, 2)], plan: 'tail', planDone: 1 }); }), 3, { events });
  const after = play(g, trip(1), YES);
  assert.deepEqual([seat(after, ME).points, seat(after, ME).departed, seat(after, ME).open], [5 + 1 + 3, 1, []]);
  assert.deepEqual([seat(after, RIVAL).points, seat(after, RIVAL).departed], [0, 0]);
  assert.ok(has(added(after, act(after, END)), 'pennant'), 'вымпелу не мешает');

  const zone = play(holding(['trip'], errand), trip(3, 2), YES);
  assert.deepEqual([zone.zones[0], seat(zone, ME).points, seat(zone, ME).owes], [[], 2, { to: 2, quarter: 2 }]);
  // Лишняя подпись от «Справки» — тоже подпись: одной мало.
  const more = play(holding(['trip'], errandWith((t) => { seat(t, ME).open = [{ ...paper(1, 1), extra: 1 }]; })), trip(1), YES);
  assert.deepEqual([seat(more, ME).departed, seat(more, ME).open[0]!.signs], [0, 1]);
});

test('«Командировка»: долг гасят подписью, а не погасил — иск и клеймо, как по расписке', () => {
  let g = play(holding(['trip'], errand), trip(2), YES, END);
  assert.ok(!has(g.log, 'sued'), 'срок — следующий ход');
  while (g.ask!.seat !== ME || g.ask!.kind !== 'turn') g = act(g, g.ask!.kind === 'take' ? take(0) : END);
  const paid = act(g, { kind: 'repay', case: 10 });
  assert.deepEqual([seat(paid, ME).owes, seat(paid, RIVAL).open[0]!.signs], [null, 1]);
  const sued = act(g, END), entries = added(g, sued);
  assert.ok(entries.some((e) => e.kind === 'sued' && e.seat === ME && e.to === RIVAL));
  assert.ok(entries.some((e) => e.kind === 'points' && e.seat === ME && e.amount === -NUMBERS.suitFee));
  assert.deepEqual([seat(sued, ME).branded, seat(sued, ME).owes], [true, null]);
});

test('«Командировка»: когда нельзя — причина словами', () => {
  const g = holding(['trip'], errand), no = (change: Change, why: RegExp, move = trip(2)) => refuses(holding(['trip'], errandWith(change)), move, why);
  const duel = holding(['trip'], (t) => { seat(t, ME).open = [paper(1, 1)]; seat(t, RIVAL).open = [paper(10, 1)]; seat(t, 2).open = [paper(20, 1)]; }, 2);
  refuses(duel, trip(1), /вдвоём/);
  refuses(duel, trip(1, 2), /«Смежник»/);
  no((t) => { t.quarter = t.rules.quarters; }, /последнем квартале/);
  no((t) => { seat(t, ME).owes = { to: 2, quarter: 2 }; }, /не погашена/);
  no((t) => { seat(t, ME).branded = true; }, /клеймо/);
  no((t) => { seat(t, RIVAL).open = []; }, /нет открытых дел/);
  no((t) => { seat(t, ME).open = [paper(2, 1, 1)]; }, /уже собраны/);
  refuses(g, trip(999), /такого дела нет/);
  refuses(g, trip(10), /такого дела нет/);
  for (const to of [ME, 7, -1]) refuses(g, trip(2, to), /не сосед/);
  refuses(holding(['trip'], errand, 4), trip(2, 2), /не сосед/);
  refuses(holding(['candy'], errand), trip(2), /на руке нет/);
  // Долг один: после «Командировки» под расписку не переселить, а печать и просто так — можно.
  const owing = play(holding(['trip'], errandWith((t) => { seat(t, RIVAL).bans = [...LOOSE]; })), trip(2), YES);
  refuses(owing, { kind: 'move', case: 1, to: RIVAL, note: true }, /не погашена/);
  assert.equal(whyNot(owing, { kind: 'move', case: 1, to: RIVAL }), null);
});

test('сосед отказал приказу — приказ на руке, а просьб в этом ходу больше нет', () => {
  const g = holding(['trip', 'candy'], errandWith((t) => { for (const i of [RIVAL, 2]) seat(t, i).bans = [...LOOSE]; }));
  const move: Move = { kind: 'move', case: 1, to: 2 };
  for (const asks of [trip(1), candy(1)]) {
    const refused = play(g, asks, NO);
    assert.deepEqual([seat(refused, ME).hand, refused.discard, refused.turn], [shut('trip', 'candy'), [], { ...g.turn!, refused: true }]);
    assert.deepEqual([seat(refused, ME).owes, refused.districts.map((d) => d.points)], [null, [0, 0, 0]]);
    for (const again of [trip(1, 2), candy(1, 2), move]) refuses(refused, again, /уже отказал/);
  }
  const after = play(g, move, NO);
  for (const again of [trip(1), candy(1)]) refuses(after, again, /уже отказал/);
  // Отказ приказа не сыграл: другой, без просьбы, ещё можно.
  const spare = play(holding(['trip', 'backdate'], errand), trip(1), NO);
  assert.equal(whyNot(spare, BACKDATE), null);
});

test('на «Командировку» и «Конфеты» отвечают только «да» или «нет»', () => {
  const g = holding(['trip', 'candy'], errandWith((t) => { seat(t, RIVAL).bans = [...LOOSE]; }));
  for (const asks of [trip(2), candy(2)]) {
    const asked = act(g, asks);
    assert.deepEqual(legalMoves(asked), [YES, NO]);
    for (const answer of ['fee', 'noDeal'] as const) refuses(asked, consent(answer), /«да» или «нет»/);
    assert.match(whyNot(asked, END)!, /сначала ответ соседу/);
    // Толстое дело, а с ним клеймо: за обычное переселение бот взял бы печать.
    const branded = { ...asked, districts: asked.districts.map((d, i) => (i === ME ? { ...d, branded: true } : d)) };
    for (const style of Object.keys(BOTS) as BotStyle[]) assert.deepEqual(botMove(branded, style), YES);
    assert.deepEqual(advise(asked, new Set())!.move, YES);
  }
  // Просьба ко мне: экран узнаёт, каким приказом просят.
  const turn = act(holding([], errand), END);
  const mine = act({ ...turn, districts: turn.districts.map((d, i) => (i === RIVAL ? { ...d, hand: shut('trip') } : d)) }, trip(10, ME));
  assert.deepEqual(myConsentAsk(mine), { from: RIVAL, case: 10, order: 'trip' });
});

test('партия доигрывается из записи посреди обеих просьб', () => {
  const styles: BotStyle[] = ['trade', 'paper'];
  for (const asks of [trip(2), candy(2)]) {
    const game = act(holding(['trip', 'candy'], errandWith((t) => { seat(t, RIVAL).bans = [...LOOSE]; })), asks);
    const saved = restoreParty(JSON.parse(JSON.stringify({ game, styles })))!;
    assert.deepEqual(saved.game.ask, game.ask);
    const finish = (from: Game) => {
      let g = from;
      while (g.ask) g = act(g, botMove(g, 'mixed', 'honest'));
      return g;
    };
    for (const answer of [YES, NO]) {
      const { words: _, ...again } = finish(act(saved.game, answer));
      assert.ok(again.result);
      assert.deepEqual(again, finish(act(game, answer)));
    }
  }
});

// ── «Коробка конфет» ──

const guest: Change = (g) => {
  seat(g, ME).open = [paper(1, 1), paper(2, 2, 1), paper(3, 3)];
  seat(g, RIVAL).bans = [...LOOSE];
};
const guestWith = (change: Change): Change => (g) => { guest(g); change(g); };

test('«Конфеты»: переселение без печати и расписки, мне −2, соседу +1 и печать из запаса', () => {
  const g = holding(['candy'], guestWith((t) => { seat(t, ME).seals = 0; })), after = play(g, candy(3), YES);
  assert.deepEqual([seat(after, ME).points, seat(after, ME).contracts, seat(after, ME).owes, seat(after, ME).seals], [3, 1, null, 0]);
  assert.deepEqual([seat(after, RIVAL).points, seat(after, RIVAL).seals, seat(after, RIVAL).hosted], [1, 3, 1]);
  assert.deepEqual(seat(after, RIVAL).residents, [paper(3, 3)]);
  assert.deepEqual([seat(after, ME).hand, after.discard], [[], ['candy']]);
  assert.deepEqual(after.turn, { ...g.turn!, actions: g.turn!.actions - 1, specials: ['move'], clean: false, played: 'candy' });
  assert.deepEqual(added(g, after), [
    { kind: 'asked', seat: ME, to: RIVAL, case: 3, order: 'candy' },
    { kind: 'consent', seat: RIVAL, from: ME, case: 3, answer: 'accept', order: 'candy' },
    { kind: 'played', seat: ME, order: 'candy', to: RIVAL, case: 3 },
    { kind: 'moved', seat: ME, to: RIVAL, case: 3, fee: false },
    { kind: 'closed', seat: ME, case: paper(3, 3), by: 'move' }, { kind: 'points', seat: ME, amount: 3, why: 'move' },
    { kind: 'points', seat: RIVAL, amount: 1, why: 'host' }, { kind: 'seals', seat: RIVAL, amount: 1, why: 'order' },
  ]);
  assert.equal(seat(play(g, candy(1), YES), ME).points, 1, 'не меньше одного');
  // Число — своё, а не обычного переселения.
  assert.equal(seat(play(holding(['candy'], guest, 3, { numbers: { candyCut: 1 } }), candy(3), YES), ME).points, 4);
  const full = play(holding(['candy'], guestWith((t) => { seat(t, RIVAL).seals = NUMBERS.maxSeals; })), candy(3), YES);
  assert.deepEqual([seat(full, RIVAL).seals, full.discard, has(full.log.slice(-1), 'seals')], [NUMBERS.maxSeals, ['candy'], false]);
});

test('«Конфеты»: условия — как у переселения; клеймо и последний квартал не мешают', () => {
  const no = (change: Change, why: RegExp, move = candy(3)) => refuses(holding(['candy'], guestWith(change)), move, why);
  no((t) => { seat(t, ME).veto = { move: 1 }; }, /вето/);
  no((t) => { seat(t, RIVAL).hosted = 1; }, /уже принимал/);
  no((t) => { seat(t, RIVAL).bans = [...STRICT]; }, /тоже «лишний»/);
  no((t) => { t.turn!.specials = ['folder']; }, /особое действие уже было/);
  no((t) => { t.turn!.actions = 0; }, /действия кончились/);
  no(NONE, /такого дела нет/, candy(999));
  no(NONE, /не сосед/, candy(3, ME));
  const late = holding(['candy'], guestWith((t) => { Object.assign(seat(t, ME), { branded: true, seals: 0 }); t.quarter = t.rules.quarters; }));
  assert.equal(seat(play(late, candy(3), YES), ME).contracts, 1);
});

test('«Конфеты» «Смежнику»: принимает сразу, моей печати не берёт, а подарок пропадает', () => {
  const g = holding(['candy'], guestWith((t) => { seat(t, 2).bans = [...LOOSE]; seat(t, ME).seals = 0; }), 2);
  assert.match(whyNot(g, { kind: 'move', case: 3, to: 2 })!, /только за печать/);
  const after = act(g, candy(3, 2));
  assert.equal(after.ask!.kind, 'turn');
  assert.deepEqual([seat(after, ME).points, seat(after, ME).contracts, seat(after, ME).seals, after.discard], [3, 1, 0, ['candy']]);
  assert.deepEqual([seat(after, 2).seals, seat(after, 2).points, seat(after, 2).hosted], [0, 0, 1]);
  assert.ok(!has(added(g, after), 'seals'));
});

// ── «Выемка» ──

const seizeFrom = (target: number): Move => ({ kind: 'play', order: 'seize', target });

test('«Выемка»: закрытый приказ соперника — мне, закрытым, ему — печать; какой, решает случай', () => {
  const g = holding(['seize', 'trip'], (t) => { seat(t, RIVAL).hand = shut('void', 'candy'); });
  const after = until(g, seizeFrom(RIVAL), (t) => seat(t, ME).hand.some(({ order }) => order === 'candy'));
  assert.deepEqual([seat(after, ME).hand, seat(after, RIVAL).hand, after.discard], [shut('trip', 'candy'), shut('void'), ['seize']]);
  assert.deepEqual([seat(after, RIVAL).seals, after.turn], [3, { ...g.turn!, played: 'seize' }]);
  assert.deepEqual(added(g, after), [
    { kind: 'played', seat: ME, order: 'seize', to: RIVAL }, { kind: 'seized', seat: ME, from: RIVAL, order: 'candy' },
    { kind: 'seals', seat: RIVAL, amount: 1, why: 'order' },
  ]);
  until(g, seizeFrom(RIVAL), (t) => seat(t, ME).hand.some(({ order }) => order === 'void'));
  refuses(after, trip(1), /приказ в этом ходу уже был/);

  // Открытый не трогают, хоть он и рядом; запас печатей полон — печать пропала.
  const mixed = act(holding(['seize'], (t) => {
    Object.assign(seat(t, RIVAL), { hand: [{ order: 'void', open: true }, ...shut('trip')], seals: NUMBERS.maxSeals });
  }), seizeFrom(RIVAL));
  assert.deepEqual([seat(mixed, RIVAL).hand, seat(mixed, ME).hand], [[{ order: 'void', open: true }], shut('trip')]);
  assert.deepEqual([seat(mixed, RIVAL).seals, mixed.discard], [NUMBERS.maxSeals, ['seize']]);
});

test('«Выемка»: соперник любой, не только сосед; нечего или поздно — причина словами', () => {
  const closed: Change = (t) => { for (const d of t.districts.slice(1, t.players)) d.hand = shut('void'); };
  const g = holding(['seize'], closed, 4);
  assert.deepEqual(legalMoves(g).filter(({ kind }) => kind === 'play'), [seizeFrom(1), seizeFrom(2), seizeFrom(3)]);
  for (const target of [ME, -1, 4, 0.5]) refuses(g, seizeFrom(target), /у другого начальника/);
  refuses(holding(['seize'], closed, 2), seizeFrom(2), /«Смежник/);
  refuses(holding(['seize'], (t) => { closed(t); t.quarter = t.rules.quarters; }), seizeFrom(RIVAL), /последнем квартале/);
  refuses(holding(['seize'], (t) => { seat(t, RIVAL).hand = [{ order: 'void', open: true }]; }), seizeFrom(RIVAL), /закрытых приказов/);
  refuses(holding(['seize']), seizeFrom(RIVAL), /закрытых приказов/);
});

test('«Выемка»: что изъято, знают двое; подмена карт третьему не видна ни в руке, ни в журнале', () => {
  const run = (order: OrderKind) => act(holding(['seize'], (t) => { seat(t, RIVAL).hand = shut(order); }), seizeFrom(RIVAL));
  const [a, b] = [run('void'), run('candy')];
  const sees = (me: number) => visibleLog(a, me).filter((e) => e.kind === 'seized').length;
  assert.deepEqual([sees(ME), sees(RIVAL), sees(2)], [1, 1, 0]);
  assert.deepEqual(visibleLog(a, 2), visibleLog(b, 2));
  assert.deepEqual([a.random, a.ask], [b.random, b.ask]);
  for (const i of [ME, RIVAL]) assert.deepEqual(handView(a, 2, i), handView(b, 2, i));
  assert.deepEqual([handView(a, ME, ME).secret, handView(a, RIVAL, ME)], [['void'], { open: [], closed: 1, secret: null }]);
  // Дальше ходы ботов и журнал глазами третьего те же.
  const third = (g: Game) => {
    let now = act(g, END);
    while (now.ask!.seat !== 2) now = act(now, botMove(now, 'mixed'));
    return { move: botMove(now, 'mixed'), legal: legalMoves(now), log: visibleLog(now, 2) };
  };
  assert.deepEqual(third(a), third(b));
});

test('с «Задним числом» в одном ходу ни одного из трёх: приказ один', () => {
  const g = (order: OrderKind) => holding([order, 'backdate'], guestWith((t) => { Object.assign(seat(t, RIVAL), { hand: shut('void'), open: [paper(10, 2)] }); }));
  for (const [order, move] of [['trip', trip(2)], ['candy', candy(2)], ['seize', seizeFrom(RIVAL)]] as const) {
    refuses(act(g(order), BACKDATE), move, /приказ в этом ходу уже был/);
    const played = act(g(order), move);
    refuses(order === 'seize' ? played : act(played, YES), BACKDATE, /приказ в этом ходу уже был/);
  }
});

// ── «Задним числом» ──

// В зоне — два чужих «лишних», у соперника папка: пересылка и кляуза обходятся без моего броска.
const busy: Change = (g) => {
  g.zones[0] = [paper(1, 2), paper(2, 2)];
  seat(g, ME).open = [paper(3, 3)];
};
const send = (id = 1): Move => ({ kind: 'send', case: id, to: RIVAL });
const complain: Move = { kind: 'complaint', target: RIVAL, safe: false };
const orderPoints = (log: readonly LogEntry[]) => log.flatMap((e) => (e.kind === 'points' && e.why === 'order' ? [[e.seat, e.amount]] : []));

test('8. второе особое — другого вида, −2 балла в его момент; стоит столько же действий', () => {
  const g = holding(['backdate'], busy), played = act(g, BACKDATE), first = act(played, send());
  refuses(act(g, send()), complain, /особое действие уже было/);
  assert.deepEqual([orderPoints(added(g, first)), first.turn!.actions], [[], 2]);
  refuses(first, send(2), /уже было/);
  const second = act(first, { kind: 'raid', zone: 0 });
  assert.deepEqual(orderPoints(added(first, second)), [[ME, -2]]);
  assert.equal(second.turn!.actions, 0);
  assert.equal(added(first, second)[0]!.kind, 'points');
  // Третьего нет.
  const third = act({ ...first, turn: { ...first.turn!, actions: 5 } }, complain);
  refuses(third, { kind: 'force', case: 3 }, /особое действие уже было/);
  assert.equal(account(third, ME).failures, -2 + (added(first, third).some((e) => e.kind === 'points' && e.why === 'complaint' && e.amount < 0) ? -1 : 0));
});

test('8. играют и после первого особого; второго не было — и платить не за что', () => {
  const late = play(holding(['backdate'], busy), send(), BACKDATE);
  assert.equal(whyNot(late, complain), null);
  assert.deepEqual(orderPoints(act(late, complain).log), [[ME, -2]]);
  const idle = act(late, END);
  assert.deepEqual([orderPoints(idle.log), idle.discard], [[], ['backdate']]);
});

test('8. переселение дважды — тоже нельзя; отказ соседа особым действием не был', () => {
  const g = act(holding(['backdate'], (t) => {
    busy(t);
    seat(t, RIVAL).bans = [...LOOSE];
    seat(t, 2).bans = [...LOOSE];
  }), BACKDATE);
  const moved = play(g, { kind: 'move', case: 3, to: RIVAL }, { kind: 'consent', answer: 'accept' });
  refuses(moved, { kind: 'move', case: 1, to: 2 }, /уже было/);
  const refused = play(g, { kind: 'move', case: 3, to: RIVAL }, { kind: 'consent', answer: 'refuse' });
  const force = withDie(refused, { kind: 'force', case: 1 }, 6);
  assert.deepEqual(orderPoints(force.log), []);
  assert.deepEqual(orderPoints(act(force, complain).log), [[ME, -2]]);
});

test('8. приписка и дверь — ни первым, ни вторым', () => {
  for (const paperwork of [{ kind: 'folder' }, { kind: 'door', folder: true }, { kind: 'door', folder: false }] satisfies Move[]) {
    const g = holding(['backdate'], busy);
    refuses(act(g, paperwork), BACKDATE, /не уживается/);
    refuses(act(g, BACKDATE), paperwork, /ни приписки, ни двери/);
    refuses(play(g, BACKDATE, send()), paperwork, /ни приписки, ни двери/);
  }
});

test('8. можно и в последнем квартале', () => {
  const g = holding(['backdate'], (t) => {
    busy(t);
    t.quarter = t.rules.quarters;
    seat(t, RIVAL).bans = [...LOOSE];
  });
  const after = play(g, BACKDATE, { kind: 'move', case: 3, to: RIVAL }, { kind: 'consent', answer: 'accept' });
  assert.deepEqual(orderPoints(withDie(after, { kind: 'force', case: 1 }, 6).log), [[ME, -2]]);
});

// ── «Справка о справке» ──

test('9. себе: дело на участке толще на подпись и на ступень дороже, кроме толстого', () => {
  const g = holding(['certificate'], (t) => { seat(t, ME).open = [paper(1, 1), paper(2, 2, 1), paper(3, 3)]; t.zones[0] = [paper(4, 1)]; });
  assert.deepEqual(seat(act(g, certify(1)), ME).open[0], paper(1, 2));
  const after = act(g, certify(2));
  assert.deepEqual(seat(after, ME).open[1], paper(2, 3, 1));
  assert.deepEqual(added(g, after), [{ kind: 'played', seat: ME, order: 'certificate', to: ME, case: 2 }]);
  assert.equal(seat(play(after, sign(2), sign(2)), ME).points, 5);
  refuses(g, certify(3), /и так толстое/);
  refuses(g, certify(4), /открытое дело участка/);
  refuses(g, certify(999), /открытое дело участка/);
  const last = holding(['certificate'], (t) => { seat(t, ME).open = [paper(1, 1)]; t.quarter = t.rules.quarters; });
  assert.equal(whyNot(last, certify(1)), null);
});

test('9. чужому: ещё подпись, баллы прежние, толстому — можно; вторая на то же дело — отказ', () => {
  const g = holding(['certificate'], (t) => {
    seat(t, RIVAL).open = [paper(10, 1), paper(11, 3, 2)];
    seat(t, 2).hand = shut('certificate');
  });
  const after = act(g, certify(10)), [c] = seat(after, RIVAL).open;
  assert.deepEqual(c, { ...paper(10, 1), extra: 1 });
  assert.deepEqual([signsToGo(c!), caseValue(after, c!)], [2, 2]);
  assert.deepEqual(added(g, after), [{ kind: 'played', seat: ME, order: 'certificate', to: RIVAL, case: 10 }]);
  assert.deepEqual(seat(act(g, certify(11)), RIVAL).open[1], { ...paper(11, 3, 2), extra: 1 });

  const mine = act(after, END);             // ход соперника: одной подписи мало
  const one = act(mine, sign(10));
  assert.equal(seat(one, RIVAL).open.find(({ id }) => id === 10)!.signs, 1);
  const two = act(one, sign(10));
  assert.deepEqual([seat(two, RIVAL).points, seat(two, RIVAL).departed], [2, 1]);
  refuses(act(one, END), certify(10), /уже есть/);
  assert.equal(whyNot(act(one, END), certify(11)), null);
});

test('9. чужому в последнем квартале — нельзя, «Смежнику» — тоже', () => {
  refuses(holding(['certificate'], (t) => { seat(t, RIVAL).open = [paper(10, 1)]; t.quarter = t.rules.quarters; }), certify(10), /последнем квартале/);
  refuses(holding(['certificate'], (t) => { seat(t, 2).open = [paper(10, 1)]; }, 2), certify(10), /«Смежник»/);
});

test('9. подпись по расписке тоже видит лишнюю', () => {
  const g = holding(['certificate'], (t) => {
    seat(t, ME).owes = { to: RIVAL, quarter: 1 };
    seat(t, RIVAL).open = [paper(10, 1)];
  });
  assert.equal(seat(act(g, { kind: 'repay', case: 10 }), RIVAL).departed, 1);
  const paid = play(g, certify(10), { kind: 'repay', case: 10 });
  assert.deepEqual([seat(paid, RIVAL).departed, seat(paid, RIVAL).open[0]!.signs], [0, 1]);
});

// ── «Утратило силу» ──

const extra = (id: number, thickness: number, signs = 0) => ({ ...paper(id, thickness, signs), extra: 1 });

test('10. снимает все вето, и от «Взыскания» тоже', () => {
  const g = holding(['void'], (t) => {
    seat(t, ME).open = [paper(1, 2), extra(2, 2)];
    seat(t, ME).veto = { sign: 1, force: 2, meeting: 2 };
  });
  assert.match(whyNot(g, { kind: 'force', case: 1 })!, /вето/);
  const after = act(g, annul(null));
  assert.deepEqual([seat(after, ME).veto, seat(after, ME).seals, seat(after, ME).open], [{}, 2, seat(g, ME).open]);
  assert.deepEqual(added(g, after), [{ kind: 'played', seat: ME, order: 'void', veto: ['sign', 'force', 'meeting'] }]);
  for (const move of [{ kind: 'force', case: 1 }, { kind: 'meeting', cases: [1] }] satisfies Move[]) assert.equal(whyNot(after, move), null);
  assert.equal(whyNot(act(after, sign(1)), sign(1)), null);
});

test('10. или лишнюю подпись с одного дела — выбирает игрок', () => {
  const g = holding(['void'], (t) => {
    seat(t, ME).open = [extra(1, 2, 1), extra(2, 3), paper(3, 1)];
    seat(t, ME).veto = { force: 2 };
    seat(t, RIVAL).open = [extra(10, 1)];
  });
  assert.deepEqual(legalMoves(g).filter((m) => m.kind === 'play'), [annul(null), annul(1), annul(2)]);
  const after = act(g, annul(1));
  assert.deepEqual([seat(after, ME).open, seat(after, ME).veto], [[paper(1, 2, 1), extra(2, 3), paper(3, 1)], { force: 2 }]);
  assert.deepEqual(added(g, after), [{ kind: 'played', seat: ME, order: 'void', to: ME, case: 1 }]);
  for (const id of [3, 10, 999]) refuses(g, annul(id), /лишней подписи/);
  // Вето нет, лишняя подпись есть: печать взамен не дают.
  refuses(holding(['void'], (t) => { seat(t, ME).open = [extra(1, 2)]; }), annul(null), /назовите дело/);
});

test('10. снимать нечего — печать, но не сверх запаса; истёкшее вето — не вето', () => {
  const g = holding(['void'], (t) => { seat(t, ME).veto = { force: 0 }; }), after = act(g, annul(null));
  assert.equal(seat(after, ME).seals, 3);
  assert.deepEqual(added(g, after), [{ kind: 'played', seat: ME, order: 'void' }, { kind: 'seals', seat: ME, amount: 1, why: 'order' }]);
  const full = act(holding(['void'], (t) => { seat(t, ME).seals = 4; }), annul(null));
  assert.deepEqual([seat(full, ME).seals, full.discard], [4, ['void']]);
});

test('10. остальные подписи собраны — дело закрыто тут же, баллы хозяину участка', () => {
  const g = holding(['void'], (t) => { Object.assign(seat(t, ME), { open: [extra(1, 3, 3)], plan: 'tail', planDone: 1 }); });
  const after = act(g, annul(1)), me = seat(after, ME);
  assert.deepEqual([me.open, me.departed, me.points], [[], 1, 5 + 3]);
  assert.deepEqual(added(g, after).slice(0, 3), [
    { kind: 'played', seat: ME, order: 'void', to: ME, case: 1 },
    { kind: 'closed', seat: ME, case: paper(1, 3, 3), by: 'sign' }, { kind: 'points', seat: ME, amount: 5, why: 'sign' },
  ]);
  assert.ok(has(added(after, act(after, END)), 'pennant'));
});

// ── Лишняя подпись ──

test('11. рекорды, собрание, самовывоз и переселение считают дело прежним', () => {
  const both = (move: Move, die: number): [Game, Game] => {
    const run = (c: ReturnType<typeof paper>) => withDie(holding([], (t) => { seat(t, ME).open = [c]; }), move, die);
    return [run(paper(1, 2, 1)), run(extra(1, 2, 1))];
  };
  for (const move of [{ kind: 'force', case: 1 }, { kind: 'meeting', cases: [1] }, { kind: 'raid', zone: 0 }] satisfies Move[]) {
    const [plain, certified] = both(move, 6);
    assert.deepEqual([seat(certified, ME).points, seat(certified, ME).departed], [seat(plain, ME).points, 1], move.kind);
    assert.deepEqual(certified.log.filter((e) => e.kind === 'roll'), plain.log.filter((e) => e.kind === 'roll'));
  }
  const g = holding([], (t) => { seat(t, ME).open = [extra(1, 2)]; });
  assert.ok(!isThick(g, seat(g, ME).open[0]!), 'толщина прежняя, хоть подписей и нужно три');
  // Проигранный выезд стирает подписи, а «Справка» остаётся: дело всё ещё здесь.
  const lost = until(holding([], (t) => { Object.assign(seat(t, ME), { open: [extra(1, 2, 1)], seals: 0 }); }), { kind: 'force', case: 1 },
    (after) => after.log.some((e) => e.kind === 'court' && !e.lost));
  assert.deepEqual(seat(lost, ME).open, [extra(1, 2)]);
});

test('11. уехало к соседу или стало законным — лишней подписи больше нет', () => {
  const g = holding([], (t) => { seat(t, ME).open = [extra(1, 2, 1)]; seat(t, RIVAL).bans = [...LOOSE]; });
  const moved = play(g, { kind: 'move', case: 1, to: RIVAL }, { kind: 'consent', answer: 'accept' });
  assert.deepEqual([seat(moved, RIVAL).residents, seat(moved, ME).points], [[paper(1, 2)], 1]);

  // Новая редакция: зверь стал законным — поля нет, а в журнале он назван.
  const strict = act(act(lay(3, (t) => { seat(t, ME).open = [extra(1, 2, 1), { ...extra(2, 2), habits: NOISY }]; },
    { ...ON, events: [{ kind: 'calm', event: 'redaction', count: 8 }] }), END), END);
  const after = until(strict, END, (t) => seat(t, ME).residents.some(({ id }) => id === 1));
  assert.deepEqual(seat(after, ME).residents.find(({ id }) => id === 1), paper(1, 2, 1));
  const entry = added(strict, after).find((e) => e.kind === 'redaction' && e.seat === ME);
  assert.ok(entry?.kind === 'redaction' && entry.lawful!.includes(1));
  assert.ok(after.districts.every((d) => d.residents.every((c) => !('extra' in c))));
});

test('слова и рассказ: «подписей нужно» — вместе с лишней; подпись соседа по «Командировке» видна', () => {
  const said = (c: ReturnType<typeof paper>) => {
    const g = holding([], (t) => { Object.assign(seat(t, ME), { open: [c], seals: 0 }); }), move: Move = { kind: 'meeting', cases: [1] };
    const after = until(g, move, (t) => added(g, t).some((e) => e.kind === 'consequence' && e.case === 1));
    return outcome(g, after, { for: 'meeting', cases: [1] }).changes.join('; ');
  };
  assert.match(said(paper(1, 1)), /подписей нужно 2/);
  assert.match(said(paper(1, 2, 1)), /подписей нужно 3/, 'всего, а не сколько осталось');
  assert.match(said(extra(1, 1)), /подписей нужно 3/);

  const g = holding(['trip'], errand);
  assert.deepEqual(story(g, play(g, trip(2), YES)), [{ actor: ME, kind: 'sign', case: paper(2, 3, 1), at: { seat: ME }, hand: RIVAL }]);
});

// ── Вымпел ──

test('12. вымпелу мешает второе особое, а не сам приказ', () => {
  const pennant = (g: Game) => has(added(g, act(g, END)), 'pennant');
  const g = (order: OrderKind) => holding([order], (t) => { seat(t, ME).open = [paper(1, 1)]; seat(t, RIVAL).open = [paper(10, 1)]; t.zones[0] = [paper(2, 2)]; });
  assert.ok(pennant(act(g('backdate'), BACKDATE)));
  assert.ok(pennant(act(g('void'), annul(null))));
  assert.ok(pennant(act(g('certificate'), certify(1))));
  assert.ok(pennant(act(g('certificate'), certify(10))));
  // Кляуза вымпелу не мешает — и с приказом тоже; а второе особое за ней его отнимает.
  const complained = play(g('backdate'), BACKDATE, complain);
  assert.ok(pennant(complained));
  assert.ok(!pennant(act(complained, send(2))));
});

// ── Партии целиком ──

// Все приказы, какие вообще можно назвать за этим столом.
const everyOrder = (g: Game): Move[] => {
  const ids = allCases(g).map((c) => c.id);
  return [
    ...[null, 0, 1, 2, 3].map(take), BACKDATE, annul(null), ...ids.flatMap((id) => [certify(id), annul(id)]),
    ...g.districts.flatMap((_, to) => [seizeFrom(to), ...ids.flatMap((id) => [trip(id, to), candy(id, to)])]),
  ];
};

test('13. 200 партий с приказами случайными ходами: карт всегда столько же, рука не больше двух, счёт — по журналу', () => {
  const met: Record<string, number> = { backdate: 0, certificate: 0, void: 0, own: 0, veto: 0, off: 0, closed: 0, second: 0, burnt: 0, shuffled: 0,
    trip: 0, candy: 0, seize: 0, tripClosed: 0, refused: 0, automat: 0 };
  for (let seed = 0; seed < 200; seed++) {
    const players = TABLES[seed % 5]!, r = createRandom(seed + 1);
    let g = withCards(() => newGame({ players, seed })), steps = 0;
    const total = players === 2 ? 15 : 18;
    while (g.ask) {
      assert.ok(++steps < 2000, `партия не кончается, зерно ${seed}`);
      const all = legalMoves(g);
      if (seed < 20) {
        const orders = all.filter(({ kind }) => kind === 'take' || kind === 'play').map((m) => JSON.stringify(m)).sort();
        assert.deepEqual(orders, everyOrder(g).filter((m) => whyNot(g, m) === null).map((m) => JSON.stringify(m)).sort());
      }
      // Во второй сотне сперва выбирают вид хода: так чаще играют приказы.
      const names = [...new Set(all.map(({ kind }) => kind))], name = seed < 100 ? null : names[below(r, names.length)]!;
      const moves = all.filter(({ kind }) => name === null || kind === name), move = moves[below(r, moves.length)]!;
      const before = g, saved = seed < 20 ? structuredClone(g) : null;
      g = act(g, move);
      if (saved) {
        assert.deepEqual(before, saved, 'прежнее состояние цело');
        assert.deepEqual(act(JSON.parse(JSON.stringify(before)), move), g, 'через запись — та же партия');
      }
      if (before.discard.length && !g.discard.length) met.shuffled!++;
      assert.equal(g.inbox.length + g.board.length + g.discard.length + g.districts.reduce((n, d) => n + d.hand.length, 0), total, `зерно ${seed}`);
      assert.ok(g.districts.every((d) => d.hand.length <= 2) && g.board.length <= 3);
      assert.ok(g.zones.flat().every((c) => c.extra === undefined) && g.districts.every((d) => d.residents.every((c) => c.extra === undefined)));
      assert.ok(g.districts.every((d) => d.open.every((c) => signsToGo(c) > 0 && c.thickness <= 3)));
      if (before.ask?.kind === 'consent' && before.ask.order) {
        if (move.kind === 'consent' && move.answer === 'refuse') met.refused!++;
        else if (before.ask.order === 'trip' && has(added(before, g), 'closed')) met.tripClosed!++;
      }
      if (move.kind === 'play') {
        met[move.order]!++;
        if (move.order === 'candy' && move.to === players) met.automat!++;
        if (move.order === 'certificate' && before.districts[before.ask!.seat]!.open.some((c) => c.id === move.case)) met.own!++;
        if (move.order === 'void' && move.from !== null) met[has(added(before, g), 'closed') ? 'closed' : 'off']!++;
        if (added(before, g).some((e) => e.kind === 'played' && e.veto)) met.veto!++;
      }
    }
    assert.ok(g.result);
    const points = g.districts.map(() => 0), seals = g.districts.map((_, i) => (i < players ? 1 : 0));
    for (const e of g.log) {
      if (e.kind === 'points') points[e.seat]! += e.amount;
      else if (e.kind === 'seals') seals[e.seat]! += e.amount;
      else if (e.kind === 'burnt') met.burnt!++;
      if (e.kind === 'points' && e.why === 'order') met.second!++;
    }
    assert.deepEqual(points, g.districts.map((d) => d.points), `зерно ${seed}`);
    assert.deepEqual(seals, g.districts.map((d) => d.seals), `зерно ${seed}`);
    for (let i = 0; i < players; i++) assert.equal(Object.values(account(g, i)).reduce((a, b) => a + b, 0), points[i]);
    assert.ok(g.districts.every((d) => !d.hand.length), 'приказ пережил год');
  }
  for (const [what, times] of Object.entries(met)) assert.ok(times, `ни разу: ${what} ${JSON.stringify(met)}`);
});
