// Окно броска: шансы до него и рассказ после. Экрана здесь нет — только слова и числа.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONSEQUENCES } from '../src/data/court.ts';
import { RISK_TEXTS } from '../src/data/risk.ts';
import { ME, mySealAsk, playOn, restoreParty } from '../src/party.ts';
import { act } from '../src/rules/game.ts';
import type { Bet, Game } from '../src/rules/types.ts';
import { outcome, stakes, toMove, total } from '../src/ui/outcome.ts';
import { protocol } from '../src/ui/protocol.ts';
import { added, END, lay, paper, until, withDie } from './table.ts';

const FORCE: Bet = { for: 'force', case: 1 };
const MEETING: Bet = { for: 'meeting', cases: [1, 2] };
const RAID: Bet = { for: 'raid', zone: 0 };

// Подписи — на двух делах участка и двух делах зоны.
const table = (signs: readonly number[], seals: number, thickness = 3): Game => lay(3, (g) => {
  const [a, b, c, d] = [0, 1, 2, 3].map((i) => paper(i + 1, thickness, signs[i] ?? 0));
  g.districts[ME]!.open = [a!, b!];
  g.zones[0] = [c!, d!];
  g.districts[ME]!.seals = seals;
});

function succeeded(g: Game, bet: Bet, die: number): boolean {
  let after = withDie(g, toMove(bet), die);
  if (mySealAsk(after)) after = act(after, { kind: 'seal', use: true });
  const result = added(g, after).find((e) => e.kind === 'rollResult');
  return result?.kind === 'rollResult' && result.success;
}

const share = (g: Game, bet: Bet): number => [1, 2, 3, 4, 5, 6].filter((die) => succeeded(g, bet, die)).length / 6;
const percent = (n: number | null): number => Math.round(n! * 100);

test('шанс в окне — доля успехов на всех гранях, с подписями и печатью; сходится с таблицей правил', () => {
  // docs/Правила.md, раздел 6: без печати и с печатью, по числу подписей.
  const cases: [Bet, number, number[][], [number, number][]][] = [
    [FORCE, 3, [[0], [1], [2]], [[33, 50], [50, 67], [67, 83]]],
    [MEETING, 2, [[0, 0], [1, 0], [1, 1]], [[50, 67], [67, 83], [83, 83]]],
    [RAID, 3, [[0], [1], [1, 0, 1], [2, 0, 1], [2, 1, 1, 0], [2, 2, 2, 2]], [[17, 33], [33, 50], [50, 67], [67, 83], [67, 83], [67, 83]]],
  ];
  for (const [bet, thickness, rows, expected] of cases) {
    rows.forEach((signs, i) => {
      const what = `${bet.for}, подписи ${signs.join('+')}`;
      const poor = table(signs, 0, thickness), rich = table(signs, 2, thickness);
      assert.equal(stakes(poor, bet).plain, share(poor, bet), what);
      assert.equal(stakes(rich, bet).plain, share(poor, bet), what);
      assert.equal(stakes(poor, bet).sealed, null, what);
      assert.equal(stakes(rich, bet).sealed, share(rich, bet), `${what}, с печатью`);
      assert.deepEqual([percent(stakes(rich, bet).plain), percent(stakes(rich, bet).sealed)], expected[i], what);
    });
  }
});

test('обещанное до броска — то, что дают при успехе', () => {
  for (const bet of [FORCE, MEETING, RAID]) {
    const g = table([1, 0, 1, 0], 0, 2);
    const after = withDie(g, toMove(bet), 6);
    const o = outcome(g, after, bet);
    assert.ok(o.success);
    assert.equal(total(o.terms), stakes(g, bet).total);
    assert.equal(after.districts[ME]!.points, total(o.terms));
    assert.equal([...o.gone.values()].reduce((a, b) => a + b, 0), total(o.terms));
    assert.equal(o.gone.size, bet.for === 'force' ? 1 : bet.for === 'meeting' ? 2 : 4);
  }
  const { terms } = outcome(table([], 0), withDie(table([], 0), toMove(FORCE), 5), FORCE);
  assert.deepEqual(terms.map((t) => t.amount), [5, 3]);
  assert.equal(terms[1]!.label, 'За рекордный срок');
});

test('юбилей и личный план — своими слагаемыми', () => {
  const g = table([1], 0);
  Object.assign(g.districts[ME]!, { plan: 'tail', planDone: 1 });
  g.rules = { ...g.rules, events: [{ kind: 'calm', event: 'jubilee', count: 1 }] };
  g.event = 0;
  assert.deepEqual(stakes(g, FORCE).extra, [{ label: 'За рекордный срок', amount: 3 }, { label: 'Юбилей архива', amount: 1 }]);
  const { terms } = outcome(g, withDie(g, toMove(FORCE), 6), FORCE);
  assert.deepEqual(terms.map((t) => [t.label, t.amount]).slice(1), [['Юбилей архива', 1], ['Личный план', 3], ['За рекордный срок', 3]]);
  assert.equal(terms[2]!.plan, true);
});

test('проигранный выезд: суд, что сгорело и вето с кварталом; на 1 зверь выиграл дело', () => {
  const g = table([2], 0);
  const failed = outcome(g, withDie(g, toMove(FORCE), 2), FORCE);
  assert.equal(failed.title, 'Суд');
  assert.deepEqual(failed.changes.slice(0, 2), ['−1 балл', 'Подписи на деле сгорели — 2']);
  assert.match(failed.changes[2]!, /^(Вето на .+|Одна подпись за ход) — до конца квартала 2$/);
  const lost = outcome(g, withDie(g, toMove(FORCE), 1), FORCE);
  assert.equal(lost.title, 'Зверь выиграл дело');
  assert.equal(lost.lost, true);
  assert.match(lost.changes.join('\n'), /Дело закрыто без баллов\n.+ — до конца квартала 3$/);
});

test('последствие собрания: названо то, что изменилось, — для каждой карты', () => {
  const g = table([1], 2, 2);
  const changes = CONSEQUENCES.map((card, i) => {
    const after = until(g, toMove(MEETING), (a) => added(g, a).some((e) => e.kind === 'consequence' && e.card === i));
    const o = outcome(g, after, MEETING);
    assert.equal(o.card!.title, card.title);
    return [card.kind, o.changes.join('; ')];
  });
  const words = Object.fromEntries(changes);
  assert.equal(words.fee1, '−1 балл');
  assert.equal(words.fee2, '−2 балла');
  assert.equal(words.seal, 'Печатей −1');
  assert.match(words.thicker!, /дело теперь толстое, подписей нужно 3/);
  assert.equal(words.action, '−1 действие в следующий ход');
  assert.match(words.neighbour!, /^−1 балл; .+: \+1 балл$/);
  assert.equal(words.nothing, 'Ничего не изменилось');
});

test('«Вынесли отдел»: до броска показано то, что потом потеряно, каждая потеря — строкой', () => {
  const g = table([1, 1, 1], 2);
  Object.assign(g.districts[ME]!, { safe: 2, doors: 3 });
  assert.deepEqual(stakes(g, RAID).losses, [
    '−3 балла', 'Все печати — 2', 'Подписи на этих делах — 3', '−1 действие в следующий ход', 'Папки из вашего сейфа — 2, и ещё −6 баллов']);
  const after = withDie(g, toMove(RAID), 1), o = outcome(g, after, RAID);
  assert.equal(o.title, 'Вынесли отдел');
  assert.deepEqual(o.changes, [
    '−3 балла', 'Печатей унесли — 2', 'Подписей стёрто — 3', 'Стул начальника: −1 действие в следующий ход',
    'Сейф вскрыт: папок пропало — 2, −6 баллов', 'Дела остались на месте, без подписей']);
  // Терять нечего — и строк об этом нет.
  assert.equal(stakes(table([], 0), RAID).losses.length, 2);
});

test('вопрос о печати ждёт человека: за него не отвечают, после записи — тот же вопрос и тот же бросок', () => {
  const g = table([], 2);
  // Нрав соседей есть у любой партии с экрана: без него запись его допишет.
  const asked: Game = { ...withDie(g, toMove(FORCE), 4), words: ['honest', 'honest', 'never'] };
  assert.deepEqual(mySealAsk(asked), { die: 4, bonus: 0, cost: 1, bet: FORCE });
  const styles = ['paper', 'risk'] as const;
  assert.equal(playOn(asked, styles), asked);
  const again = restoreParty(JSON.parse(JSON.stringify({ game: asked, styles })))!;
  assert.deepEqual(again.game, asked);
  const paid = act(again.game, { kind: 'seal', use: true });
  const o = outcome(again.game, paid, FORCE);
  assert.ok(o.success);
  assert.equal(o.roll, 'Выпало 4, печать +1, успех с 5');
  assert.equal(paid.districts[ME]!.seals, 1);
  assert.equal(outcome(asked, act(asked, { kind: 'seal', use: false }), FORCE).title, 'Суд');
  assert.equal(mySealAsk(withDie(g, toMove(FORCE), 1)), null, 'чистую 1 печать не спасает');
});

test('бросок бота — в протоколе с итогом', () => {
  const g = act(table([], 2), END);
  const words = (after: Game) => protocol(act(after, END)).flatMap((b) => b.lines).join('\n');
  const raid = toMove(RAID);
  assert.match(words(withDie(g, raid, 6)), /самовывоз картотеки удался \(выпало 6\), дел закрыто — 2/);
  assert.match(words(act(withDie(g, raid, 5), { kind: 'seal', use: true })), /удался \(выпало 5, доплата печатью\)/);
  assert.match(words(withDie(g, raid, 1)), /не удался \(выпало 1\): вынесли сам отдел/);
});

test('рассказов — не меньше четырёх на каждый исход, без повторов', () => {
  const all = Object.values(RISK_TEXTS).flatMap(({ done, failed }) => [done, failed]);
  for (const list of all) assert.ok(list.length >= 4);
  assert.equal(new Set(all.flat()).size, all.flat().length);
});
