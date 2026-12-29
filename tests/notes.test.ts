// Расписка (У-21, У-24, У-25) по строкам задачи: обещать подпись, поставить её, не сдержать
// слово. В партии с выключенным ключом options.notes — начатой до расписок — их нет.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Habit } from '../src/data/habits.ts';
import type { PenaltyKind } from '../src/data/penalty.ts';
import type { Players } from '../src/data/tables.ts';
import { act, newGame, type Setup } from '../src/rules/game.ts';
import { legalMoves, whyNot } from '../src/rules/moves.ts';
import { below, createRandom } from '../src/rules/random.ts';
import type { Game, LogEntry, Move } from '../src/rules/types.ts';
import { added, END, lay, LOOSE, paper, PLAIN, play, until } from './table.ts';

type Change = (g: Game) => void;
const NONE: Change = () => {};
const ME = 0, HOST = 1, OTHER = 2;
// «Лишний» там, где запреты LOOSE, — и только там.
const NOISY: [Habit, Habit] = ['whistle', 'stock'];

const ON: Partial<Setup> = { options: { notes: true } };
const card = (kind: PenaltyKind): Partial<Setup> => ({ ...ON, penalty: [{ kind, count: 1 }] });
const ask = (id = 1, to = HOST): Move => ({ kind: 'move', case: id, to, note: true });
const plain = (id = 1, to = HOST): Move => ({ kind: 'move', case: id, to });
const say = (answer: 'accept' | 'fee' | 'refuse' | 'noDeal'): Move => ({ kind: 'consent', answer });
const pay = (id = 10): Move => ({ kind: 'repay', case: id });

const seat = (g: Game, i: number) => g.districts[i]!;
const kinds = (list: readonly LogEntry[]) => list.map((e) => e.kind);
const has = (list: readonly LogEntry[], kind: LogEntry['kind']) => list.some((e) => e.kind === kind);
const repays = (g: Game) => legalMoves(g).filter((m) => m.kind === 'repay');
const event = (g: Game, name: 'jubilee') => {
  g.rules = { ...g.rules, events: [{ kind: 'calm', event: name, count: 1 }] };
  g.event = 0;
};

// Мой зверь законен у хозяина, а у того открыто одно своё дело — № 10.
const table = (change: Change = NONE, setup = ON, players: Players = 3) => lay(players, (g) => {
  seat(g, ME).open = [paper(1, 3, 1), paper(2, 1)];
  Object.assign(seat(g, HOST), { bans: [...LOOSE], open: [paper(10, 2, 0, NOISY)] });
  change(g);
}, setup);

// Мой следующий ход с долгом: у меня и в зонах пусто, у хозяина — дело № 10. before — перед
// этим ходом, change — уже в нём.
function due(change: Change = NONE, setup = ON, before: Change = NONE): Game {
  let g = play(table(NONE, setup), ask(), say('accept'), END);
  while (g.ask!.seat !== ME) {
    g = structuredClone(g);
    before(g);
    g = act(g, END);
  }
  assert.equal(g.quarter, 2);
  g = structuredClone(g);
  g.zones = g.zones.map(() => []);
  Object.assign(seat(g, ME), { open: [], points: 0, seals: 2, departed: 0 });
  Object.assign(seat(g, HOST), { open: [paper(10, 2, 0, NOISY)], points: 0, seals: 2, departed: 0 });
  change(g);
  return g;
}

// ── Просьба и ответ ──

test('1. под расписку: баллы дела целиком, хозяину +1, печать на месте, просящий должен', () => {
  const before = table(), asked = act(before, ask());
  assert.deepEqual(asked.ask, { kind: 'consent', seat: HOST, from: ME, case: 1, note: true });
  const g = act(asked, say('accept')), [me, host] = [seat(g, ME), seat(g, HOST)];
  assert.deepEqual([me.points, me.departed, me.contracts, me.seals, me.owes], [5, 1, 1, 2, { to: HOST, quarter: 2 }]);
  assert.deepEqual([host.points, host.seals, host.hosted, host.residents], [1, 2, 1, [paper(1, 3, 0)]]);
  const log = added(before, g);
  assert.deepEqual(log.filter((e) => e.kind === 'asked' || e.kind === 'moved'), [
    { kind: 'asked', seat: ME, to: HOST, case: 1, note: true },
    { kind: 'moved', seat: ME, to: HOST, case: 1, fee: false, note: true },
  ]);
  // Обычное переселение того же зверя — на два балла дешевле и без долга.
  const usual = play(before, plain(), say('accept'));
  assert.deepEqual([seat(usual, ME).points, seat(usual, ME).owes], [3, null]);
});

test('1. личный план — как обычно, юбилей переселения не считает — тоже как обычно', () => {
  const g = table((t) => { event(t, 'jubilee'); Object.assign(seat(t, ME), { plan: 'moult', planDone: 1 }); });
  assert.equal(seat(play(g, ask(), say('accept')), ME).points, 5 + 3);
  assert.equal(seat(play(g, plain(), say('accept')), ME).points, 3 + 3);
});

test('1. это особое действие: вымпела за ход нет, вето на переселения его запрещает', () => {
  const g = play(table(), ask(), say('accept'));
  assert.deepEqual([g.turn!.actions, g.turn!.specials, g.turn!.clean], [2, ['move'], false]);
  assert.match(whyNot(g, { kind: 'force', case: 2 })!, /особое действие/);
  assert.ok(!has(added(g, act(g, END)), 'pennant'));
  const vetoed = table((t) => { seat(t, ME).veto = { move: 1 }; });
  assert.match(whyNot(vetoed, ask())!, /вето/);
  assert.ok(!legalMoves(vetoed).some((m) => m.kind === 'move'));
});

test('2. «за печать» — печать вместо расписки; отказ и сорвавшаяся сделка — как были', () => {
  const before = table(), asked = act(before, ask());
  const paid = act(asked, say('fee'));
  assert.deepEqual([seat(paid, ME).points, seat(paid, ME).seals, seat(paid, HOST).seals, seat(paid, ME).owes], [3, 1, 3, null]);
  assert.deepEqual(added(before, paid).find((e) => e.kind === 'moved'), { kind: 'moved', seat: ME, to: HOST, case: 1, fee: true });
  for (const answer of ['refuse', 'noDeal'] as const) {
    const no = act(asked, say(answer));
    assert.deepEqual(no.districts, before.districts);
    assert.deepEqual(no.turn, { ...before.turn!, refused: true });
    assert.match(whyNot(no, ask())!, /уже отказал/);
  }
  const poor = act(table((t) => { seat(t, ME).seals = 0; }), ask());
  assert.match(whyNot(poor, say('fee'))!, /нет печати/);
  assert.equal(seat(act(poor, say('accept')), ME).points, 5);
});

test('3. когда расписки не взять: причина словами, у каждой своя, а обычное переселение возможно', () => {
  const cases: [string, Game, Move, Move, RegExp][] = [
    ['нет дел', table((t) => { seat(t, HOST).open = []; }), ask(), plain(), /нет открытых дел/],
    ['«Смежник»', table((t) => { seat(t, 2).bans = [...LOOSE]; }, ON, 2), ask(1, 2), plain(1, 2), /«Смежник» расписок/],
    ['ещё должен', table((t) => { seat(t, ME).owes = { to: OTHER, quarter: 2 }; }), ask(), plain(), /не погашена/],
    ['клеймо', table((t) => { seat(t, ME).branded = true; }), ask(), plain(), /клеймо/],
    ['конец года', table((t) => { t.quarter = t.rules.quarters; }), ask(), plain(), /последнем квартале/],
    ['без ключа', table(NONE, PLAIN), ask(), plain(), /расписок нет/],
  ];
  const said = new Set<string>();
  for (const [what, g, noted, usual, why] of cases) {
    assert.match(whyNot(g, noted)!, why, what);
    assert.throws(() => act(g, noted), why, what);
    assert.equal(whyNot(g, usual), null, what);
    const listed = legalMoves(g).map((m) => JSON.stringify(m));
    assert.deepEqual([listed.includes(JSON.stringify(usual)), listed.includes(JSON.stringify(noted))], [true, false], what);
    said.add(whyNot(g, noted)!);
  }
  assert.equal(said.size, cases.length);
  assert.equal(whyNot(table(), ask()), null);
  assert.ok(whyNot(table(), { ...ask(), note: 'да' } as unknown as Move));
});

// ── Подпись по расписке ──

test('4. repay — одно действие на любом деле кредитора: не особое, вымпелу не мешает', () => {
  const g = due((t) => {
    seat(t, HOST).open = [paper(10, 2, 0, NOISY), paper(11, 3, 1, NOISY)];
    seat(t, OTHER).open = [paper(12, 1)];
    t.zones[0] = [paper(13, 1)];
    seat(t, ME).open = [paper(14, 1)];
    seat(t, ME).streak = 1;
  });
  assert.deepEqual(repays(g), [pay(10), pay(11)]);
  for (const id of [12, 13, 14, 999]) assert.match(whyNot(g, pay(id))!, /такого дела/, String(id));
  const paid = act(g, pay(11));
  assert.deepEqual(paid.turn, { ...g.turn!, actions: g.turn!.actions - 1 });
  assert.deepEqual(seat(paid, HOST).open.map((c) => [c.id, c.signs]), [[10, 0], [11, 2]]);
  assert.deepEqual(added(g, paid), [{ kind: 'repaid', seat: ME, to: HOST, case: 11, signs: 2 }]);
  assert.equal(seat(act(paid, END), ME).streak, 2);
});

test('4. вето «одна подпись» и на переселения расписки не касаются, как и бывшее особое действие', () => {
  const g = due((t) => {
    seat(t, ME).open = [paper(14, 3)];
    seat(t, ME).veto = { sign: 2, move: 2 };
  });
  const signed = play(g, { kind: 'folder' }, { kind: 'sign', case: 14 });
  assert.match(whyNot(signed, { kind: 'sign', case: 14 })!, /одной подписи/);
  assert.equal(whyNot(signed, pay()), null);
  // И наоборот: подпись по расписке не съедает единственную свою.
  assert.equal(whyNot(act(g, pay()), { kind: 'sign', case: 14 }), null);
});

test('4. без долга хода нет, без действий — тоже', () => {
  const free = table((t) => { seat(t, HOST).owes = { to: ME, quarter: 2 }; });
  assert.deepEqual(repays(free), []);
  assert.throws(() => act(free, pay()), /долга нет/);
  const tired = due((t) => { t.turn!.actions = 0; });
  assert.deepEqual(repays(tired), []);
  assert.throws(() => act(tired, pay()), /действия кончились/);
});

test('5. последняя подпись: баллы, юбилей, план и «убывшие» — хозяину дела', () => {
  const g = due((t) => {
    event(t, 'jubilee');
    Object.assign(seat(t, HOST), { open: [paper(10, 3, 2, NOISY)], plan: 'stock', planDone: 1 });
    Object.assign(seat(t, ME), { plan: 'stock', planDone: 1 });
  });
  const after = act(g, pay()), [me, host] = [seat(after, ME), seat(after, HOST)];
  assert.deepEqual([host.points, host.departed, host.planDone, host.open], [5 + 1 + 3, 1, 0, []]);
  assert.ok(host.plan);
  assert.deepEqual([me.points, me.departed, me.plan, me.planDone], [0, 0, 'stock', 1]);
  assert.deepEqual(added(g, after).slice(0, 2), [
    { kind: 'repaid', seat: ME, to: HOST, case: 10, signs: 3 },
    { kind: 'closed', seat: HOST, case: paper(10, 3, 3, NOISY), by: 'sign' },
  ]);
  assert.ok(!has(added(g, after), 'signed'));
});

test('5. досрочная победа считается и хозяину дела, хоть ход и чужой', () => {
  const g = due((t) => { seat(t, HOST).contracts = 5; }, { options: { notes: true, instantWin: { contracts: 5 } } });
  const { result, ask: left } = act(g, pay());
  assert.deepEqual([result!.winner, result!.by, left], [HOST, 'instant', null]);
});

test('6. поставил — долга нет: ни второй подписи, ни срока; новую расписку дать можно', () => {
  const g = act(due((t) => { seat(t, ME).open = [paper(1, 3)]; seat(t, HOST).hosted = 0; }), pay());
  assert.equal(seat(g, ME).owes, null);
  assert.match(whyNot(g, pay())!, /долга нет/);
  const end = added(g, act(g, END));
  assert.ok(!has(end, 'sued') && !has(end, 'noteVoid'));
  assert.equal(whyNot(g, ask()), null);
  assert.deepEqual(seat(play(g, ask(), say('accept')), ME).owes, { to: HOST, quarter: 3 });
});

test('6. подпись можно поставить и раньше срока — в тот же ход, что и расписку', () => {
  const g = play(table(), ask(), say('accept'), pay());
  assert.deepEqual([seat(g, ME).owes, seat(g, HOST).open[0]!.signs, g.turn!.actions], [null, 1, 1]);
});

// ── Срок ──

test('7. срок — конец следующего хода, а не текущего; порядок: вымпел, срок, иск', () => {
  const given = play(table(), ask(), say('accept')), ended = act(given, END);
  assert.ok(!has(added(given, ended), 'sued') && !has(added(given, ended), 'noteVoid'));
  assert.deepEqual(seat(ended, ME).owes, { to: HOST, quarter: 2 });

  const g = due((t) => { seat(t, ME).streak = 1; }, card('bonus')), log = added(g, act(g, END));
  assert.deepEqual(kinds(log).slice(0, 7), ['pennant', 'points', 'sued', 'points', 'points', 'points', 'points']);
});

test('8. к концу хода подписывать у кредитора нечего — расписка погашена, иска нет', () => {
  const empty = due((t) => { seat(t, HOST).open = []; t.zones[0] = [paper(20, 2, 0, NOISY)]; });
  assert.deepEqual(repays(empty), []);
  const after = act(empty, END), me = seat(after, ME);
  assert.deepEqual([me.owes, me.branded, me.points], [null, false, 0]);
  assert.deepEqual(added(empty, after).find((e) => e.kind === 'noteVoid'), { kind: 'noteVoid', seat: ME, to: HOST });
  assert.ok(!has(added(empty, after), 'sued'));
  // Дело ему переслали посреди хода — подписать уже есть что, и спрос другой.
  const sent = act(empty, { kind: 'send', case: 20, to: HOST });
  assert.deepEqual(repays(sent), [pay(20)]);
  assert.ok(has(added(sent, act(sent, END)), 'sued'));
});

test('9. ни одного действия за ход — срок сдвигается на следующий; действия истрачены — не сдвигается', () => {
  const idle = due(NONE, card('bonus'), (t) => { seat(t, ME).fewerActions = 3; });
  assert.equal(idle.turn!.actions, 0);
  let g = act(idle, END);
  assert.ok(!has(added(idle, g), 'sued') && !has(added(idle, g), 'noteVoid'));
  assert.deepEqual(seat(g, ME).owes, { to: HOST, quarter: 3 });
  while (g.ask!.seat !== ME) g = act(g, END);
  assert.equal(g.quarter, 3);
  assert.ok(repays(g).length > 0);
  assert.ok(has(added(g, act(g, END)), 'sued'));

  const busy = due((t) => { seat(t, ME).open = [paper(14, 3)]; });
  const spent = play(busy, ...Array<Move>(3).fill({ kind: 'sign', case: 14 }));
  assert.equal(spent.turn!.actions, 0);
  assert.ok(has(added(spent, act(spent, END)), 'sued'));
});

// Мой ход в последнем квартале, срок — в нём же.
const lastTurn = (fewerActions: number) => {
  const g = act(table((t) => {
    t.queue = [];
    t.quarter = 6;
    Object.assign(seat(t, ME), { open: [], owes: { to: HOST, quarter: 7 }, fewerActions });
  }), END);
  assert.deepEqual([g.quarter, g.ask!.seat], [7, ME]);
  return g;
};

test('9. в последнем квартале сдвигать некуда: расписка гаснет без иска', () => {
  const g = lastTurn(3), after = act(g, END);
  assert.deepEqual([seat(after, ME).owes, seat(after, ME).branded], [null, false]);
  assert.ok(has(added(g, after), 'noteVoid') && !has(added(g, after), 'sued'));
});

// ── Иск ──

test('10. иск: −3 и +1, клеймо, карта «Взыскание»; в последнем квартале вместо карты — ещё −1', () => {
  const g = due(NONE, card('freeze')), after = act(g, END), [me, host] = [seat(after, ME), seat(after, HOST)];
  assert.deepEqual([me.points, host.points, me.owes, me.branded, host.branded], [-3, 1, null, true, false]);
  assert.deepEqual(added(g, after).find((e) => e.kind === 'sued'), { kind: 'sued', seat: ME, to: HOST, card: 0 });

  const last = lastTurn(0), end = act(last, END), log = added(last, end);
  assert.deepEqual(log.find((e) => e.kind === 'sued'), { kind: 'sued', seat: ME, to: HOST, card: null });
  assert.deepEqual(log.flatMap((e) => (e.kind === 'points' && e.why === 'suit' ? [[e.seat, e.amount]] : [])),[[ME, -3], [HOST, 1], [ME, -1]]);
  assert.deepEqual([seat(end, ME).veto, seat(end, ME).seals, seat(end, ME).branded], [{}, seat(last, ME).seals, true]);
});

test('11. «Взыскание»: печать или балл, вето на выезды и сборы, премия потерпевшему', () => {
  const sued = (kind: PenaltyKind, change: Change = NONE) => act(due(change, card(kind)), END);
  // Мой ход — последний в квартале: печати нового квартала сюда не считаем.
  const score = (g: Game) => [seat(g, ME).points, g.log.reduce((sum, e) => (e.kind === 'seals' && e.why === 'suit' ? sum + e.amount : sum), 0), seat(g, HOST).points];
  assert.deepEqual(score(sued('seal')), [-3, -1, 1]);
  assert.deepEqual(score(sued('seal', (t) => { seat(t, ME).seals = 0; })), [-4, 0, 1]);
  assert.deepEqual(score(sued('bonus')), [-4, 0, 2]);

  let frozen = sued('freeze');
  assert.deepEqual([score(frozen), seat(frozen, ME).veto], [[-3, 0, 1], { force: 3, meeting: 3 }]);
  assert.deepEqual(seat(sued('freeze', (t) => { seat(t, ME).veto = { force: 5, meeting: 1 }; }), ME).veto, { force: 5, meeting: 3 });
  for (const [quarter, why] of [[3, /вето/], [4, null]] as const) {
    do frozen = act(frozen, END); while (frozen.quarter < quarter || frozen.ask!.seat !== ME);
    frozen = { ...frozen, zones: [[paper(50, 1)], ...frozen.zones.slice(1)] };
    for (const move of [{ kind: 'force', case: 50 }, { kind: 'meeting', cases: [50] }, { kind: 'raid', zone: 0 }] satisfies Move[]) {
      if (why) assert.match(whyNot(frozen, move)!, why, move.kind);
      else assert.equal(whyNot(frozen, move), null, move.kind);
    }
  }
});

test('11. карт три, и выпасть может любая', () => {
  const g = due();
  assert.deepEqual(g.rules.penalty, [{ kind: 'seal', count: 1 }, { kind: 'freeze', count: 1 }, { kind: 'bonus', count: 1 }]);
  for (const at of [0, 1, 2]) until(g, END, (after) => added(g, after).some((e) => e.kind === 'sued' && e.card === at));
});

test('13. обмануть дважды нельзя: после иска расписок не берут до конца года, второй долг — тоже', () => {
  let g = act(due(), END), turns = 0;
  while (g.ask) {
    if (g.ask.kind === 'turn' && g.ask.seat === ME) {
      const ready = structuredClone(g);
      seat(ready, ME).open = [paper(1, 3)];
      Object.assign(seat(ready, HOST), { bans: [...LOOSE], open: [paper(10, 2, 0, NOISY)], hosted: 0 });
      seat(ready, ME).veto = {};
      if (g.quarter < g.rules.quarters) assert.match(whyNot(ready, ask())!, /клеймо/, `квартал ${g.quarter}`);
      assert.ok(!legalMoves(ready).some((m) => m.kind === 'move' && m.note));
      assert.equal(whyNot(ready, plain()), null);
      turns++;
    }
    g = act(g, END);
  }
  assert.equal(turns, 5);

  const two = play(table((t) => {
    Object.assign(seat(t, OTHER), { bans: [...LOOSE], open: [paper(11, 2, 0, NOISY)] });
  }, { options: { notes: true, specialsPerTurn: Infinity } }), ask(), say('accept'));
  assert.match(whyNot(two, ask(2, OTHER))!, /не погашена/);
  assert.equal(whyNot(two, plain(2, OTHER)), null);
});

// ── Партии целиком ──

test('12. 200 партий с расписками случайными ходами: доходят до отчёта, счёт — по журналу', () => {
  const met = { repaid: 0, sued: 0, noteVoid: 0 };
  for (let seed = 0; seed < 200; seed++) {
    const players = (2 + seed % 5) as Players, r = createRandom(seed + 1);
    let g = newGame({ players, seed, ...ON }), steps = 0;
    while (g.ask) {
      assert.ok(++steps < 2000, `партия не кончается, зерно ${seed}`);
      // Где подписывают наравне с прочим, участки пустеют, и расписка гаснет сама: поэтому во
      // второй сотне случай выбирает сперва вид хода, а уже потом ход.
      const all = legalMoves(g), names = [...new Set(all.map(({ kind }) => kind))];
      const name = seed < 100 ? null : names[below(r, names.length)]!;
      const moves = all.filter(({ kind }) => name === null || kind === name);
      g = act(g, moves[below(r, moves.length)]!);
    }
    assert.ok(g.result);
    const points = g.districts.map(() => 0), departed = g.districts.map(() => 0);
    for (const e of g.log) {
      if (e.kind === 'points') points[e.seat]! += e.amount;
      else if (e.kind === 'closed') departed[e.seat]!++;
      else if (e.kind === 'repaid' || e.kind === 'sued' || e.kind === 'noteVoid') met[e.kind]++;
    }
    assert.deepEqual(points, g.districts.map((d) => d.points), `зерно ${seed}`);
    assert.deepEqual(departed, g.districts.map((d) => d.departed), `зерно ${seed}`);
    assert.ok(g.districts.every((d) => d.owes === null), `долг пережил партию, зерно ${seed}`);
    // Каждая расписка чем-то кончилась, и никто не обманул дважды.
    const given = g.log.filter((e) => e.kind === 'moved' && e.note).length, count = (kind: LogEntry['kind']) => g.log.filter((e) => e.kind === kind).length;
    assert.equal(given, count('repaid') + count('sued') + count('noteVoid'), `зерно ${seed}`);
    const cheats = g.log.flatMap((e) => (e.kind === 'sued' ? [e.seat] : []));
    assert.equal(new Set(cheats).size, cheats.length, `зерно ${seed}`);
  }
  assert.ok(met.repaid && met.sued && met.noteVoid, JSON.stringify(met));
});
