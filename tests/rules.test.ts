// Правила по одному: docs/Правила.md, разделы 2–9, и края, где легко ошибиться. Партии здесь — без
// расписок: у них свои проверки (notes.test.ts), а эти правила в старой партии и в новой одни.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EventRule, Move } from '../src/rules/types.ts';
import { act, newGame as start, type Setup } from '../src/rules/game.ts';
import { legalMoves, whyNot } from '../src/rules/moves.ts';
import { safeView, visibleLog } from '../src/rules/view.ts';
import { added, END, LOOSE, lay as table, paper, PLAIN, play, until, withDie } from './table.ts';

const plain = <T extends Partial<Setup>>(setup: T): T => ({ ...setup, options: { ...PLAIN.options, ...setup.options } });
const newGame = (setup: Setup) => start(plain(setup));
const lay = (players: Setup['players'], change?: Parameters<typeof table>[1], setup: Partial<Setup> = {}) => table(players, change, plain(setup));

const calm = (event: Extract<EventRule, { kind: 'calm' }>['event']): EventRule[] => [{ kind: 'calm', event, count: 8 }];
const kinds = (g: Parameters<typeof legalMoves>[0]) => new Set(legalMoves(g).map((m) => m.kind));

// ── Начало и ход ──

test('начало: по два «лишних», печать и план у каждого, по делу в зоне, «Смежник» только вдвоём', () => {
  for (const players of [2, 3, 4, 5, 6] as const) {
    const g = newGame({ players, seed: 5, events: [] });
    assert.equal(g.districts.length, players === 2 ? 3 : players);
    // Участок 0 уже открыл две карты своего хода, остальные — нет.
    for (const d of g.districts.slice(1, players)) {
      assert.deepEqual([d.open.length, d.residents.length, d.seals, d.bans.length], [2, 0, 2, 2]);
      assert.ok(d.plan);
    }
    assert.deepEqual(g.ask, { kind: 'turn', seat: 0 });
    assert.equal(g.turn!.actions, 3);
  }
});

test('первый ходит каждый квартал следующий участок', () => {
  let g = newGame({ players: 3, seed: 5, events: [] });
  const order: number[] = [];
  while (g.ask) {
    order.push(g.ask.seat);
    g = act(g, END);
  }
  assert.deepEqual(order.slice(0, 9), [0, 1, 2, 1, 2, 0, 2, 0, 1]);
  assert.equal(order.length, 3 * 7);
});

test('полная зона: дело едет на участок того, кто открыл', () => {
  const full = lay(3, (g) => { g.zones = g.zones.map((_, z) => [paper(z * 2 + 1, 1), paper(z * 2 + 2, 1)]); }, { numbers: { zoneShare: 1 } });
  const g = act(full, END);
  const drawn = added(full, g).filter((e) => e.kind === 'drawn');
  assert.equal(drawn.length, 2);
  for (const e of drawn) assert.ok(e.seat === 1 && e.zone === null && e.crowded !== null);
  assert.equal(g.districts[1]!.open.length + g.districts[1]!.residents.length, 2);
  assert.ok(g.zones.every((z) => z.length === 2));
});

test('подпись: баллы — тому, кто поставил последнюю, чужие в зоне считаются', () => {
  const g = lay(3, (t) => { t.zones[0] = [paper(1, 3, 1)]; });
  const a = play(g, { kind: 'sign', case: 1 }, END);
  assert.equal(a.zones[0]!.find((c) => c.id === 1)!.signs, 2);
  const b = act(a, { kind: 'sign', case: 1 });
  assert.deepEqual([b.districts[0]!.points, b.districts[1]!.points, b.districts[1]!.departed], [0, 5, 1]);
  assert.ok(!b.zones[0]!.some((c) => c.id === 1));
});

test('действий три, особое — одно, приписка действия не тратит', () => {
  const g = lay(3, (t) => { t.zones[0] = [paper(1, 3), paper(2, 3)]; });
  const spent = play(g, { kind: 'sign', case: 1 }, { kind: 'sign', case: 1 }, { kind: 'sign', case: 1 });
  assert.deepEqual(kinds(spent), new Set(['folder', 'end']));
  const after = act(spent, { kind: 'folder' });
  assert.deepEqual(legalMoves(after), [END]);
  assert.match(whyNot(act(g, { kind: 'folder' }), { kind: 'force', case: 1 })!, /особое действие/);
});

test('недопустимый ход — ошибка с причиной', () => {
  const g = lay(3, (t) => { t.districts[1]!.open = [paper(1, 2)]; t.zones[0] = [paper(2, 3), paper(3, 1)]; t.zones[1] = [paper(4, 1)]; });
  assert.throws(() => act(g, { kind: 'sign', case: 1 }), /такого дела нет/);
  assert.throws(() => act(g, { kind: 'meeting', cases: [2] }), /толстое дело/);
  assert.throws(() => act(g, { kind: 'meeting', cases: [3, 4] }), /в разных местах/);
  assert.throws(() => act(g, { kind: 'meeting', cases: [3, 3] }), /дважды/);
  assert.throws(() => act(g, { kind: 'meeting', cases: [] }), /нужно дело/);
  assert.throws(() => act(g, { kind: 'complaint', target: 0, safe: false }), /другого начальника/);
  assert.throws(() => act(g, { kind: 'seal', use: true }), /ход, а не ответ/);
  assert.throws(() => act(lay(4), { kind: 'move', case: 2, to: 2 }), /не сосед/);
  let over = newGame({ players: 2, seed: 1, events: [] });
  while (over.ask) over = act(over, END);
  assert.throws(() => act(over, END), /партия кончена/);
  assert.deepEqual(legalMoves(over), []);
});

// ── Кубик, суд, собрание ──

test('выезд: подпись на деле даёт +1, успех — баллы дела и +3', () => {
  const g = lay(3, (t) => { t.zones[0] = [paper(1, 3, 1)]; });
  const won = withDie(g, { kind: 'force', case: 1 }, 4);
  assert.deepEqual(won.ask, { kind: 'turn', seat: 0 });
  assert.deepEqual([won.districts[0]!.points, won.districts[0]!.departed, won.districts[0]!.seals], [8, 1, 2]);
});

test('печать после броска: спрашивают, только когда она спасёт', () => {
  const g = lay(3, (t) => { t.zones[0] = [paper(1, 3)]; });
  const asked = withDie(g, { kind: 'force', case: 1 }, 4);
  assert.equal(asked.ask!.kind, 'rollSeal');
  assert.deepEqual(kinds(asked), new Set(['seal']));
  const paid = act(asked, { kind: 'seal', use: true });
  assert.deepEqual([paid.districts[0]!.points, paid.districts[0]!.seals], [8, 1]);
  const kept = act(asked, { kind: 'seal', use: false });
  assert.deepEqual([kept.districts[0]!.points, kept.districts[0]!.seals], [-1, 2]);
  // Не хватает двух или печати нет — вопроса нет.
  assert.equal(withDie(g, { kind: 'force', case: 1 }, 3).ask!.kind, 'turn');
  const poor = lay(3, (t) => { t.zones[0] = [paper(1, 3)]; t.districts[0]!.seals = 0; });
  assert.equal(withDie(poor, { kind: 'force', case: 1 }, 4).districts[0]!.points, -1);
});

test('чистая 1 — провал и с печатью, и с подписями: зверь выиграл дело, вето на квартал дольше', () => {
  const g = lay(3, (t) => { t.zones[0] = [paper(1, 4, 3)]; t.districts[0]!.seals = 4; });
  const lost = withDie(g, { kind: 'force', case: 1 }, 1);
  assert.equal(lost.ask!.kind, 'turn');
  const d = lost.districts[0]!;
  assert.deepEqual([d.points, d.departed, d.seals, lost.zones[0]!.length], [-1, 0, 4, 0]);
  assert.deepEqual(Object.values(d.veto), [3]);
});

test('провал выезда: −1, подписи сгорают, вето по карте — до конца следующего квартала', () => {
  const g = lay(3, (t) => { t.zones[0] = [paper(1, 3, 1)]; }, { court: [{ veto: 'force', count: 1 }] });
  let after = withDie(g, { kind: 'force', case: 1 }, 2);
  assert.deepEqual([after.districts[0]!.points, after.zones[0]![0]!.signs, after.districts[0]!.veto], [-1, 0, { force: 2 }]);
  // Второй квартал: ходят 1, 2, 0. Третий: 2, 0.
  const toTurn = (quarter: number) => {
    do after = act(after, END); while (after.quarter < quarter || after.ask!.seat !== 0);
    after = { ...after, zones: [[paper(50, 3)], ...after.zones.slice(1)] };
  };
  toTurn(2);
  assert.match(whyNot(after, { kind: 'force', case: 50 })!, /вето/);
  toTurn(3);
  assert.equal(whyNot(after, { kind: 'force', case: 50 }), null);
});

test('вето «одна подпись» действует сразу, среди хода', () => {
  const g = lay(3, (t) => { t.zones[0] = [paper(1, 3), paper(2, 3)]; }, { court: [{ veto: 'sign', count: 1 }] });
  const signedBefore = withDie(act(g, { kind: 'sign', case: 2 }), { kind: 'force', case: 1 }, 2);
  assert.equal(signedBefore.turn!.actions, 1);
  assert.throws(() => act(signedBefore, { kind: 'sign', case: 2 }), /одной подписи/);
  const signedAfter = act(withDie(g, { kind: 'force', case: 1 }, 2), { kind: 'sign', case: 2 });
  assert.equal(signedAfter.turn!.actions, 1);
  assert.throws(() => act(signedAfter, { kind: 'sign', case: 2 }), /одной подписи/);
});

test('вето на сборы (собрание и самовывоз) и на переселения', () => {
  const g = lay(3, (t) => {
    t.zones[0] = [paper(1, 1)];
    t.districts[1]!.bans = [...LOOSE];
    t.districts[0]!.veto = { meeting: 1, move: 1 };
  });
  assert.deepEqual(kinds(g), new Set(['sign', 'force', 'complaint', 'send', 'folder', 'door', 'end']));
});

test('карты суда и последствий возвращаются в колоду', () => {
  const setup = { court: [{ veto: 'move' as const, count: 1 }], consequences: [{ kind: 'fee1' as const, count: 1 }] };
  let g = lay(3, (t) => { t.zones[0] = [paper(1, 3), paper(2, 1)]; }, setup);
  for (let i = 0; i < 2; i++) {
    g = { ...g, turn: { ...g.turn!, actions: 3, specials: [] } };
    g = withDie(g, { kind: 'force', case: 1 }, 2);
    g = { ...g, turn: { ...g.turn!, specials: [] } };
    g = withDie(g, { kind: 'meeting', cases: [2] }, 2);
  }
  assert.equal(g.log.filter((e) => e.kind === 'court').length, 2);
  assert.equal(g.log.filter((e) => e.kind === 'consequence').length, 2);
  assert.equal(g.districts[0]!.points, -4);
});

test('собрание жильцов: от 4, подписи на делах повестки прибавляются к броску', () => {
  const g = (signs: number, seals: number) => lay(3, (t) => {
    t.zones[0] = [paper(1, 2, signs), paper(2, 2, signs)];
    t.districts[0]!.seals = seals;
  }, { consequences: [{ kind: 'nothing', count: 1 }] });
  const hold: Move = { kind: 'meeting', cases: [1, 2] };
  assert.equal(withDie(g(0, 0), hold, 4).districts[0]!.departed, 2);
  assert.equal(withDie(g(0, 0), hold, 3).districts[0]!.departed, 0);
  assert.equal(withDie(g(1, 0), hold, 2).districts[0]!.departed, 2);
  assert.equal(withDie(g(1, 4), hold, 1).districts[0]!.departed, 0);
  assert.equal(withDie(g(0, 1), hold, 3).ask!.kind, 'rollSeal');
});

test('собрание: до двух дел одного места, баллы за каждое', () => {
  const g = lay(3, (t) => { t.districts[0]!.open = [paper(1, 1), paper(2, 2), paper(3, 2), paper(4, 3)]; });
  assert.equal(legalMoves(g).filter((m) => m.kind === 'meeting').length, 3 + 3);
  assert.throws(() => act(g, { kind: 'meeting', cases: [1, 2, 3] }), /не больше 2/);
  const won = withDie(g, { kind: 'meeting', cases: [1, 2] }, 5);
  assert.deepEqual([won.districts[0]!.points, won.districts[0]!.departed], [2 + 3, 2]);
  assert.deepEqual(won.districts[0]!.open.map((c) => c.id), [3, 4]);
});

test('последствия собрания', () => {
  const failed = (kind: 'fee1' | 'fee2' | 'seal' | 'thicker' | 'action' | 'neighbour' | 'nothing', seals = 2) => withDie(
    lay(3, (t) => { t.zones[0] = [paper(1, 1), paper(2, 2)]; t.districts[0]!.seals = seals; }, { consequences: [{ kind, count: 1 }] }),
    { kind: 'meeting', cases: [1, 2] }, 2);
  const score = (g: ReturnType<typeof failed>) => [...g.districts.map((d) => d.points), g.districts[0]!.seals];
  assert.deepEqual(score(failed('fee1')), [-1, 0, 0, 2]);
  assert.deepEqual(score(failed('fee2')), [-2, 0, 0, 2]);
  assert.deepEqual(score(failed('seal')), [0, 0, 0, 1]);
  assert.deepEqual(score(failed('seal', 0)), [-1, 0, 0, 0]);
  assert.deepEqual(score(failed('neighbour')), [-1, 1, 0, 2]);
  assert.deepEqual(score(failed('nothing')), [0, 0, 0, 2]);
  assert.deepEqual(failed('thicker').zones[0]!.map((c) => c.thickness), [1, 3]);
  let slow = failed('action');
  do slow = act(slow, END); while (slow.ask!.seat !== 0);
  assert.equal(slow.turn!.actions, 2);
  do slow = act(slow, END); while (slow.ask!.seat !== 0);
  assert.equal(slow.turn!.actions, 3);
});

test('дело толстеет до трёх подписей и не дальше', () => {
  // Обычному собранию толстое дело не по силам — здесь предел поднят, чтобы дойти до края.
  const setup = { consequences: [{ kind: 'thicker' as const, count: 1 }], numbers: { meetingMaxThickness: 3 } };
  for (const thickness of [2, 3]) {
    const g = lay(3, (t) => { t.zones[0] = [paper(1, thickness)]; t.districts[0]!.seals = 0; }, setup);
    const fat = withDie(g, { kind: 'meeting', cases: [1] }, 2);
    assert.deepEqual(fat.zones[0], [paper(1, 3)]);
  }
});

// ── Самовывоз картотеки ──

const RAID = { kind: 'raid', zone: 0 } as const;
const shelves = (signs: number, change: Parameters<typeof lay>[1] = () => {}) => lay(3, (t) => {
  t.districts[0]!.open = [paper(1, 1), paper(2, 3, signs)];
  t.zones[0] = [paper(3, 3, signs), paper(4, 2)];
  t.zones[1] = [paper(5, 1)];
  change(t);
});

test('самовывоз: два действия, уходят все свои дела и вся зона; за дело +2, за толстое +3', () => {
  const g = withDie(shelves(0), RAID, 6);
  const me = g.districts[0]!;
  assert.deepEqual([me.points, me.departed, me.seals, me.open.length], [2 + 3 + 3 + 2, 4, 2, 0]);
  assert.deepEqual([g.zones[0]!.length, g.zones[1]!.length], [0, 1]);
  assert.deepEqual([g.turn!.actions, g.turn!.clean, g.turn!.specials], [1, false, ['raid']]);
});

test('самовывоз: подписи дают не больше +3, печать — ещё одно, чистая 1 — провал', () => {
  const broke = (signs: number, seals: number) => shelves(signs, (t) => { t.districts[0]!.seals = seals; });
  assert.equal(withDie(broke(1, 0), RAID, 4).districts[0]!.departed, 4);
  assert.equal(withDie(broke(2, 0), RAID, 3).districts[0]!.departed, 4);
  assert.equal(withDie(broke(2, 0), RAID, 2).districts[0]!.departed, 0);
  const asked = withDie(broke(2, 1), RAID, 2);
  assert.deepEqual(asked.ask!.kind, 'rollSeal');
  assert.equal(act(asked, { kind: 'seal', use: true }).districts[0]!.departed, 4);
  assert.equal(withDie(broke(2, 4), RAID, 1).districts[0]!.departed, 0);
});

test('самовывоз провален: вынесли отдел — баллы, печати, стул, подписи и сейф; дела на месте', () => {
  const g = withDie(shelves(1, (t) => { Object.assign(t.districts[0]!, { safe: 2, doors: 3, folders: 1 }); }), RAID, 1);
  const me = g.districts[0]!;
  assert.deepEqual([me.points, me.seals, me.safe, me.doors, me.folders], [-3 - 3 * 2, 0, 0, 0, 1]);
  assert.deepEqual([...me.open, ...g.zones[0]!].map((c) => [c.id, c.signs]), [[1, 0], [2, 0], [3, 0], [4, 0]]);
  let slow = act(g, END);
  while (slow.ask!.seat !== 0) slow = act(slow, END);
  assert.equal(slow.turn!.actions, 2);
});

test('самовывоз: нужны два действия, дела и такая зона', () => {
  const g = shelves(0);
  assert.throws(() => act(play(g, { kind: 'sign', case: 2 }, { kind: 'sign', case: 2 }), RAID), /стоит 2 действия/);
  for (const zone of [7, -1, 0.5, 'length', null] as number[]) assert.match(whyNot(g, { kind: 'raid', zone })!, /зоны нет/);
  assert.throws(() => act(lay(3), RAID), /нечего/);
});

// ── Переселение и пересылка ──

const moving = (players: 2 | 3, change: Parameters<typeof lay>[1] = () => {}) => lay(players, (t) => {
  t.zones[0] = [paper(1, 3, 1), paper(2, 1)];
  t.districts[1]!.bans = [...LOOSE];
  change(t);
});

test('переселение: решает сосед; вам баллы −2 и договор, хозяину +1', () => {
  const asked = act(moving(3), { kind: 'move', case: 1, to: 1 });
  assert.deepEqual(asked.ask, { kind: 'consent', seat: 1, from: 0, case: 1 });
  assert.equal(asked.turn!.actions, 3);
  const g = act(asked, { kind: 'consent', answer: 'accept' });
  const [me, host] = [g.districts[0]!, g.districts[1]!];
  assert.deepEqual([me.points, me.departed, me.contracts, me.seals, g.turn!.actions], [3, 1, 1, 2, 2]);
  assert.deepEqual([host.points, host.seals, host.residents], [1, 2, [paper(1, 3, 0)]]);
  // Тонкое: 2 − 2, но не меньше 1.
  assert.equal(play(moving(3), { kind: 'move', case: 2, to: 1 }, { kind: 'consent', answer: 'accept' }).districts[0]!.points, 1);
});

test('согласие за печать: печать переходит сразу; нет печати — нет сделки', () => {
  const g = play(moving(3), { kind: 'move', case: 1, to: 1 }, { kind: 'consent', answer: 'fee' });
  assert.deepEqual([g.districts[0]!.seals, g.districts[1]!.seals, g.districts[0]!.contracts], [1, 3, 1]);
  const poor = act(moving(3, (t) => { t.districts[0]!.seals = 0; }), { kind: 'move', case: 1, to: 1 });
  assert.ok(!legalMoves(poor).some((m) => m.kind === 'consent' && m.answer === 'fee'));
  assert.throws(() => act(poor, { kind: 'consent', answer: 'fee' }), /нет печати/);
});

test('отказ соседа не тратит ни действия, ни особого, но просить в этот ход больше нельзя', () => {
  const g = play(moving(3, (t) => { t.districts[2]!.bans = [...LOOSE]; }), { kind: 'move', case: 1, to: 1 }, { kind: 'consent', answer: 'refuse' });
  assert.deepEqual([g.turn!.actions, g.turn!.specials, g.turn!.clean, g.zones[0]!.length], [3, [], true, 2]);
  assert.throws(() => act(g, { kind: 'move', case: 1, to: 2 }), /уже отказал/);
  assert.equal(whyNot(g, { kind: 'force', case: 1 }), null);
});

test('переселить можно только законному соседу и только раз в квартал', () => {
  assert.throws(() => act(moving(3), { kind: 'move', case: 1, to: 2 }), /тоже «лишний»/);
  assert.throws(() => act(moving(3, (t) => { t.districts[1]!.hosted = 1; }), { kind: 'move', case: 1, to: 1 }), /уже принимал/);
});

test('«Смежник» принимает законных за печать, без вопроса и без баллов', () => {
  const change = (seals: number) => (t: Parameters<NonNullable<Parameters<typeof lay>[1]>>[0]) => {
    t.districts[2]!.bans = [...LOOSE];
    t.districts[0]!.seals = seals;
  };
  const g = act(moving(2, change(1)), { kind: 'move', case: 1, to: 2 });
  assert.equal(g.ask!.kind, 'turn');
  assert.deepEqual([g.districts[0]!.points, g.districts[0]!.seals, g.districts[2]!.points, g.districts[2]!.seals], [3, 0, 0, 0]);
  assert.throws(() => act(moving(2, change(0)), { kind: 'move', case: 1, to: 2 }), /за печать/);
  assert.throws(() => act(moving(2), { kind: 'send', case: 1, to: 2 }), /только законных/);
});

test('переслать можно из зоны туда, где зверь «лишний»: подписи остаются, баллов нет', () => {
  const g = moving(3, (t) => { t.districts[0]!.open = [paper(9, 1)]; });
  const sent = act(g, { kind: 'send', case: 1, to: 2 });
  assert.deepEqual(sent.districts[2]!.open, [paper(1, 3, 1)]);
  assert.deepEqual([sent.districts[0]!.points, sent.turn!.actions, sent.turn!.clean], [0, 2, false]);
  assert.throws(() => act(g, { kind: 'send', case: 1, to: 1 }), /законен/);
  assert.throws(() => act(g, { kind: 'send', case: 9, to: 2 }), /из зоны/);
});

// ── Приписки и кляузы ──

const faker = (folders: number, seals = 2) => lay(3, (t) => { t.districts[1]!.folders = folders; t.districts[1]!.seals = seals; });
const complain = { kind: 'complaint', target: 1, safe: false } as const;

test('одна папка и чистая 6: поймали, печатью не отбиться', () => {
  const g = withDie(faker(1), complain, 6);
  assert.equal(g.ask!.kind, 'turn');
  assert.deepEqual([g.districts[1]!.folders, g.districts[1]!.points, g.districts[1]!.seals, g.districts[0]!.points], [0, -1, 2, 2]);
});

test('набралось ровно 6 не на самом кубике: печать против проверки решает хозяин папок', () => {
  const asked = withDie(faker(3), complain, 4);
  assert.deepEqual(asked.ask, { kind: 'auditSeal', seat: 1, die: 4, by: 0 });
  const saved = act(asked, { kind: 'seal', use: true });
  assert.deepEqual([saved.districts[1]!.folders, saved.districts[1]!.seals, saved.districts[0]!.points], [3, 1, -1]);
  const caught = act(asked, { kind: 'seal', use: false });
  assert.deepEqual([caught.districts[1]!.folders, caught.districts[1]!.points, caught.districts[0]!.points], [2, -1, 2]);
  assert.equal(caught.ask!.seat, 0);
  // Печати нет или набралось больше — без вопроса.
  assert.equal(withDie(faker(3, 0), complain, 4).districts[1]!.folders, 2);
  assert.equal(withDie(faker(5), complain, 4).districts[1]!.folders, 3);
});

test('проверка: чистая 1 не ловит никогда, меньше 6 — тоже, без папок ловить нечего', () => {
  for (const [folders, die] of [[9, 1], [3, 3], [0, 6]] as const) {
    const g = withDie(faker(folders), complain, die);
    assert.deepEqual([g.districts[1]!.folders, g.districts[1]!.points, g.districts[0]!.points], [folders, 0, -1]);
  }
});

// ── Сейф ──

const HIDE = { kind: 'door', folder: true } as const;
const BLUFF = { kind: 'door', folder: false } as const;
const crack = { kind: 'complaint', target: 1, safe: true } as const;
const hider = (safe: number, folders = 0, doors = safe) => lay(3, (t) => {
  Object.assign(t.districts[1]!, { safe, doors, folders });
});

test('папка в сейф: одно действие, помещается три; пустой дверью хлопать можно и дальше', () => {
  const again = (g: ReturnType<typeof lay>) => ({ ...g, turn: { ...g.turn!, actions: 3, specials: [] } });
  const one = act(lay(3), HIDE);
  assert.deepEqual([one.districts[0]!.safe, one.districts[0]!.folders, one.turn!.actions, one.turn!.clean], [1, 0, 2, false]);
  const three = act(again(act(again(one), HIDE)), HIDE);
  assert.throws(() => act(again(three), HIDE), /сейф полон/);
  assert.deepEqual(legalMoves(again(three)).filter((m) => m.kind === 'door'), [BLUFF]);
  assert.equal(safeView(three, 0, 0).folders, 3);
  assert.equal(visibleLog(three, 0).filter((e) => e.kind === 'safe').length, 3);
  const tired = { ...one, turn: { ...one.turn!, actions: 0, specials: [] } };
  assert.deepEqual(legalMoves(tired), [{ kind: 'folder' }, END]);
});

test('папка за дверью или пусто — соперник не отличит ни по чему', () => {
  const g = lay(3, (t) => { t.districts[0]!.streak = 2; });
  const real = act(g, HIDE), empty = act(g, BLUFF);
  assert.deepEqual([real.districts[0]!.safe, empty.districts[0]!.safe], [1, 0]);
  // Вся партия, кроме самого числа, — та же; журнал соперника — тоже, и дальше, до следующего хода.
  for (const [a, b] of [[real, empty], [act(real, END), act(empty, END)]] as const) {
    const hush = (t: typeof a) => ({ ...t, log: visibleLog(t, 1), districts: t.districts.map((d) => ({ ...d, safe: 0 })) });
    assert.deepEqual(hush(a), hush(b));
    assert.deepEqual(safeView(a, 1, 0), { doors: 1, folders: null });
    assert.deepEqual(safeView(b, 1, 0), { doors: 1, folders: null });
  }
});

test('жалоба на сейф: с 5 вскрыт — пропало всё и −3 за папку, жалобщику +3 за папку; мимо — −1', () => {
  const open = withDie(hider(3, 2), crack, 5);
  assert.deepEqual([open.districts[1]!.safe, open.districts[1]!.folders, open.districts[1]!.points, open.districts[0]!.points], [0, 2, -9, 9]);
  assert.equal(safeView(open, 0, 1).doors, 0);
  const miss = act(withDie(hider(3), crack, 4), { kind: 'seal', use: false });
  assert.deepEqual([miss.districts[1]!.safe, miss.districts[1]!.points, miss.districts[0]!.points], [3, 0, -1]);
  assert.equal(act(withDie(hider(3), crack, 4), { kind: 'seal', use: true }).districts[1]!.safe, 0);
  assert.throws(() => act(hider(0), crack), /дверь не закрывали/);
});

test('жалоба на пустой сейф: жалобщику −1, хозяину +1, двери — с нуля', () => {
  const g = withDie(hider(0, 0, 2), crack, 5);
  assert.deepEqual([g.districts[0]!.points, g.districts[1]!.points, g.districts[1]!.doors], [-1, 1, 0]);
  assert.deepEqual(added(hider(0, 0, 2), g).filter((e) => e.kind === 'safeOpened').map((e) => e.lost), [0]);
  // На чистой 6 кляуза на отчёт тоже вскрывает пустой сейф, но удачей это не считается.
  const sure = withDie(hider(0, 0, 2), complain, 6);
  assert.deepEqual([sure.districts[0]!.points, sure.districts[1]!.points, sure.districts[1]!.doors], [-1, 0, 0]);
});

test('проверка на чистой 6 находит и сейф; на другом числе о нём не узнать', () => {
  const found = withDie(hider(2, 0), complain, 6);
  assert.deepEqual([found.districts[1]!.safe, found.districts[1]!.points, found.districts[0]!.points], [0, -6, 2]);
  const both = withDie(hider(2, 3), complain, 6);
  assert.deepEqual([both.districts[1]!.safe, both.districts[1]!.folders, both.districts[1]!.points], [0, 2, -6 - 1]);
  assert.equal(withDie(hider(2, 0), complain, 5).districts[1]!.safe, 2);
});

test('раскрытая тайная папка обходится дороже открытой', () => {
  const openLoss = withDie(faker(2, 0), complain, 5).districts[1]!, safeLoss = withDie(hider(2), crack, 5).districts[1]!;
  assert.deepEqual([openLoss.folders, openLoss.points], [1, -1]);
  assert.deepEqual([safeLoss.safe, safeLoss.points], [0, -6]);
});

test('ревизия проверяет всех, у кого есть папки или закрывалась дверь', () => {
  const g = lay(3, (t) => {
    t.queue = [];
    for (const d of t.districts) Object.assign(d, { folders: 6, seals: 0 });
    Object.assign(t.districts[2]!, { folders: 0, doors: 1 });
  }, { events: calm('revision') });
  const after = until(g, END, (a) => a.districts[0]!.folders === 3 && a.districts[1]!.folders === 3);
  assert.deepEqual(added(g, after).flatMap((e) => (e.kind === 'audit' ? [[e.seat, e.by]] : [])), [[1, null], [2, null], [0, null]]);
});

test('последний квартал: сверка вместо события, ни приписок, ни кляуз', () => {
  const g = lay(3, (t) => {
    t.queue = [];
    t.quarter = 6;
    for (const d of t.districts) Object.assign(d, { folders: 2, seals: 0 });
  }, { events: calm('jubilee') });
  const last = act(g, END);
  assert.deepEqual([last.quarter, last.event], [7, null]);
  assert.equal(added(g, last).filter((e) => e.kind === 'audit').length, 3);
  assert.ok(!added(g, last).some((e) => e.kind === 'event'));
  assert.ok(!kinds(last).has('folder') && !kinds(last).has('complaint'));
  assert.throws(() => act(last, { kind: 'folder' }), /в последнем квартале/);
  assert.throws(() => act(last, { kind: 'complaint', target: 0, safe: false }), /в последнем квартале/);
});

// ── Вымпел и план ──

test('вымпел: ход без особых и не больше одного открытого дела; кляуза не мешает', () => {
  const g = lay(3, (t) => { t.districts[0]!.streak = 2; t.districts[0]!.open = [paper(1, 1)]; t.zones[0] = [paper(2, 1)]; });
  const pennant = (...moves: Parameters<typeof play>[1][]) => {
    const d = play(g, ...moves, END).districts[0]!;
    return [d.streak, d.points];
  };
  assert.deepEqual(pennant(), [3, 5]);
  assert.deepEqual(pennant({ kind: 'folder' }), [0, 0]);
  assert.deepEqual(pennant({ kind: 'door', folder: false }), [0, 0]);
  assert.deepEqual(pennant({ kind: 'send', case: 2, to: 1 }), [0, 0]);
  assert.deepEqual(pennant(complain), [3, 4]);
  const crowded = { ...g, districts: g.districts.map((d, i) => (i ? d : { ...d, open: [paper(1, 1), paper(3, 1)] })) };
  assert.deepEqual([act(crowded, END).districts[0]!.streak, act(crowded, END).districts[0]!.points], [0, 0]);
});

test('личный план: двое с названной привычкой любым способом — +3 и новый план', () => {
  const g = lay(3, (t) => {
    t.districts[0]!.plan = 'moult';
    t.districts[1]!.bans = [...LOOSE];
    t.zones[0] = [paper(1, 1), paper(2, 1)];
  });
  const one = act(g, { kind: 'sign', case: 1 });
  assert.deepEqual([one.districts[0]!.points, one.districts[0]!.planDone], [2, 1]);
  const two = play(one, { kind: 'move', case: 2, to: 1 }, { kind: 'consent', answer: 'accept' });
  assert.deepEqual([two.districts[0]!.points, two.districts[0]!.planDone], [2 + 1 + 3, 0]);
  assert.ok(two.districts[0]!.plan);
});

// ── События ──

// Ход участка 0 — последний в первом квартале; дальше открывается событие.
const beforeEvent = (events: EventRule[], change: Parameters<typeof lay>[1] = () => {}, players: 2 | 3 = 3) =>
  lay(players, (t) => { t.queue = []; change(t); }, { events });

test('новая редакция: жильцы и открытые дела меняются местами, подписи остаются — и у «Смежника»', () => {
  // Вдвоём меняется один участок из трёх; ждём «Смежника» и снятый запрет на хвост.
  const g = beforeEvent(calm('redaction'), (t) => {
    t.districts[2]!.open = [paper(1, 3, 2, ['tail', 'burrow'])];
    t.districts[2]!.residents = [paper(2, 2, 1, ['moult', 'stock'])];
  }, 2);
  const after = until(g, END, (a) => a.log.some((e) => e.kind === 'redaction' && e.seat === 2 && e.removed === 'tail' && e.added === 'moult'));
  const auto = after.districts[2]!;
  assert.deepEqual(auto.bans.slice().sort(), ['moult', 'sleep']);
  assert.deepEqual([auto.open, auto.residents], [[paper(2, 2, 1, ['moult', 'stock'])], [paper(1, 3, 2, ['tail', 'burrow'])]]);
  assert.equal(auto.points, 0);
  assert.equal(added(g, after).filter((e) => e.kind === 'redaction').length, 1);
});

test('спокойные события: печать, дело, тихий час, совещание, пустая зона', () => {
  assert.deepEqual(act(beforeEvent(calm('seals')), END).districts.map((d) => d.seals), [4, 4, 4]);
  const cases = act(beforeEvent(calm('arrivals')), END);
  assert.deepEqual([cases.districts[0]!, cases.districts[2]!].map((d) => d.open.length + d.residents.length), [1, 1]);
  const quiet = act(beforeEvent(calm('quiet'), (t) => { t.zones[0] = [paper(1, 1)]; }), END);
  assert.throws(() => act(quiet, { kind: 'force', case: 1 }), /ни выездов, ни сборов/);
  assert.throws(() => act(quiet, { kind: 'meeting', cases: [1] }), /ни выездов, ни сборов/);
  assert.equal(act(beforeEvent(calm('short')), END).turn!.actions, 2);
  const amnesty = beforeEvent(calm('amnesty'), (t) => { t.zones = [[paper(1, 1)], [paper(2, 1), paper(3, 1)], []]; });
  const after = act(amnesty, END);
  assert.deepEqual(added(amnesty, after).find((e) => e.kind === 'amnesty'), { kind: 'amnesty', zone: 1, cases: [2, 3] });
  assert.ok(after.zones[0]!.some((c) => c.id === 1) && !after.zones[1]!.some((c) => c.id < 1000));
});

test('юбилей архива: балл сверху за каждое закрытое толстое дело, но не за переселённое', () => {
  const g = act(beforeEvent(calm('jubilee'), (t) => {
    t.zones[0] = [paper(1, 3, 2), paper(2, 2, 1)];
    t.zones[1] = [paper(3, 3, 0)];
    t.districts[2]!.bans = [...LOOSE];
  }), END);
  assert.equal(g.ask!.seat, 1);
  const points = (after: typeof g) => after.districts[1]!.points;
  assert.equal(points(act(g, { kind: 'sign', case: 1 })), 6);
  assert.equal(points(act(g, { kind: 'sign', case: 2 })), 3);
  assert.equal(points(withDie(g, { kind: 'force', case: 1 }, 5)), 5 + 1 + 3);
  assert.equal(points(play(g, { kind: 'move', case: 3, to: 2 }, { kind: 'consent', answer: 'accept' })), 3);
});

test('рисковое событие: отвечает каждый, отказ бесплатен, печать помогает', () => {
  const g = act(beforeEvent([{ kind: 'risk', gain: 4, loss: 3, count: 8 }]), END);
  assert.deepEqual(g.ask, { kind: 'risk', seat: 1, gain: 4, loss: 3 });
  const no = act(g, { kind: 'risk', take: false });
  assert.deepEqual([no.ask!.kind, no.ask!.seat, no.districts[1]!.points], ['risk', 2, 0]);
  assert.equal(withDie(g, { kind: 'risk', take: true }, 6).districts[1]!.points, 4);
  assert.equal(withDie(g, { kind: 'risk', take: true }, 1).districts[1]!.points, -3);
  const asked = withDie(g, { kind: 'risk', take: true }, 4);
  assert.deepEqual([asked.ask!.kind, asked.ask!.seat], ['rollSeal', 1]);
  assert.equal(act(asked, { kind: 'seal', use: true }).districts[1]!.points, 4);
  const turn = play(no, { kind: 'risk', take: false }, { kind: 'risk', take: false });
  assert.deepEqual(turn.ask, { kind: 'turn', seat: 1 });
});

test('события — колодой без возврата: 24 карты, ни одна не повторяется сверх своих копий', () => {
  const g = newGame({ players: 4, seed: 11 });
  assert.equal(g.deck.length, 24);
  g.rules.events.forEach((card, i) => assert.equal(g.deck.filter((c) => c === i).length, card.count));
});

// ── Конец партии ──

const finalTurn = (change: Parameters<typeof lay>[1]) => lay(3, (t) => {
  t.queue = [];
  t.quarter = t.rules.quarters;
  change!(t);
});

test('годовой отчёт: открытые дела, печати до трёх, лестницы папок (отчёт и сейф вместе) и договоров', () => {
  const g = act(finalTurn((t) => {
    Object.assign(t.districts[0]!, { open: [paper(1, 1), paper(2, 1)], seals: 4, folders: 2, safe: 1, doors: 2, contracts: 4 });
    Object.assign(t.districts[1]!, { points: 10, seals: 0 });
  }), END);
  assert.equal(g.districts[0]!.points, -2 + 3 + (2 + 6 + 13) + (1 + 1 + 3 + 3));
  assert.equal(g.ask, null);
  assert.deepEqual([g.result!.winner, g.result!.order, g.result!.by], [0, [0, 1, 2], 'points']);
});

test('поровну: убывшие, затем печати, затем жребий', () => {
  const winner = (change: Parameters<typeof lay>[1]) => {
    const { result } = act(finalTurn(change), END);
    return [result!.winner, result!.by];
  };
  assert.deepEqual(winner((t) => { t.districts[2]!.departed = 1; }), [2, 'departed']);
  // Печатей больше трёх — баллы те же, при равенстве решает лишняя.
  assert.deepEqual(winner((t) => t.districts.forEach((d, i) => { d.seals = i === 1 ? 4 : 3; })), [1, 'seals']);
  const even = finalTurn(() => {});
  for (const seat of [0, 1, 2]) assert.equal(until(even, END, (a) => a.result!.winner === seat).result!.by, 'lot');
});

// ── Другие ответы развилок ──

test('У-01, другой ответ: пять договоров кончают партию сразу', () => {
  const g = lay(3, (t) => {
    t.zones[0] = [paper(1, 1)];
    t.districts[1]!.bans = [...LOOSE];
    t.districts[0]!.contracts = 4;
    t.districts[2]!.points = 50;
  }, { options: { instantWin: { contracts: 5 } } });
  const over = play(g, { kind: 'move', case: 1, to: 1 }, { kind: 'consent', answer: 'accept' });
  assert.deepEqual([over.ask, over.quarter, over.districts[0]!.contracts], [null, 1, 5]);
  assert.deepEqual([over.result!.winner, over.result!.by, over.result!.order], [0, 'instant', [0, 2, 1]]);
});

test('У-02, другой ответ: два особых действия за ход и сколько угодно', () => {
  const two = lay(3, (t) => { t.zones[0] = [paper(1, 1)]; }, { options: { specialsPerTurn: 2 } });
  const both = play(two, { kind: 'folder' }, complain);
  assert.match(whyNot(both, { kind: 'force', case: 1 })!, /особое действие/);
  const any = lay(3, (t) => { t.zones[0] = [paper(1, 1)]; }, { options: { specialsPerTurn: Infinity } });
  const many = play(any, { kind: 'folder' }, complain, { kind: 'send', case: 1, to: 1 });
  assert.equal(many.turn!.specials.length, 3);
  assert.throws(() => act(many, { kind: 'folder' }), /уже было/);
  assert.deepEqual(JSON.parse(JSON.stringify(any)), any);
});
