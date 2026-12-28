// Договор партии (docs/02-Архитектура.md, «Партия») и партии случайными ходами.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Players } from '../src/data/tables.ts';
import { botMove } from '../src/rules/bots.ts';
import { act, newGame, type Setup } from '../src/rules/game.ts';
import { legalMoves, whyNot } from '../src/rules/moves.ts';
import { below, createRandom, type Random } from '../src/rules/random.ts';
import { isLawful } from '../src/rules/state.ts';
import type { Game, Move } from '../src/rules/types.ts';
import { allCases } from './table.ts';

const TABLES: Players[] = [2, 3, 4, 5, 6];
const choose = (g: Game, r: Random): Move => {
  const moves = legalMoves(g);
  return moves[below(r, moves.length)]!;
};

function* states(setup: Setup, bots = false): Generator<[Game, Move]> {
  const r = createRandom(setup.seed + 1);
  let g = newGame(setup);
  while (g.ask) {
    const move = bots ? botMove(g, 'mixed') : choose(g, r);
    yield [g, move];
    g = act(g, move);
  }
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
}

test('500 партий случайными ходами на каждый стол: кончаются в срок, пределы и счёт целы', () => {
  for (const players of TABLES) {
    for (let seed = 0; seed < 500; seed++) {
      const r = createRandom(seed + 1);
      let g = newGame({ players, seed });
      let steps = 0;
      while (g.ask) {
        assert.ok(++steps < 2000, 'партия не кончается');
        g = act(g, choose(g, r));
        for (const d of g.districts) {
          assert.ok(d.seals >= 0 && d.seals <= 4 && d.folders >= 0 && d.safe >= 0 && d.safe <= 3);
          assert.ok(d.doors >= d.safe);
          assert.ok([...d.open, ...d.residents].every((c) => c.thickness <= 3));
          assert.ok(d.open.every((c) => !isLawful(d, c)) && d.residents.every((c) => isLawful(d, c)));
        }
        assert.ok(g.zones.every((z) => z.length <= 2));
      }
      assert.equal(g.quarter, g.rules.quarters);
      assert.ok(g.result);
      assert.equal(new Set(allCases(g).map((c) => c.id)).size, allCases(g).length);
      const points = g.districts.map(() => 0), departed = g.districts.map(() => 0), seals = g.districts.map(() => 0);
      for (const e of g.log) {
        if (e.kind === 'points') points[e.seat]! += e.amount;
        else if (e.kind === 'closed') departed[e.seat]!++;
        else if (e.kind === 'seals') seals[e.seat]! += e.amount;
      }
      assert.deepEqual(points, g.districts.map((d) => d.points));
      assert.deepEqual(departed, g.districts.map((d) => d.departed));
      assert.deepEqual(seals, g.districts.map((d, i) => d.seals - (i < players ? 1 : 0)));
      assert.equal(g.districts[g.result.winner]!.points, Math.max(...points.slice(0, players)));
    }
  }
});

test('одно зерно и те же ответы — одна партия; через JSON — та же; прежнее состояние цело', () => {
  for (const players of TABLES) {
    for (const seed of [3, 4, 5]) {
      for (const [g, move] of states({ players, seed, options: { specialsPerTurn: seed === 4 ? Infinity : 1, notes: seed === 5 } })) {
        const saved: Game = JSON.parse(JSON.stringify(g));
        assert.deepEqual(saved, g);
        const after = act(freeze(g), move);   // правка замороженного — ошибка
        assert.deepEqual(act(saved, move), after);
        assert.deepEqual(g, saved);
      }
    }
  }
  assert.notDeepEqual(newGame({ players: 4, seed: 1 }).districts, newGame({ players: 4, seed: 2 }).districts);
});

// Все ходы, какие вообще можно назвать за этим столом.
function everyMove(g: Game): Move[] {
  const ids = allCases(g).map((c) => c.id), seats = g.districts.map((_, i) => i);
  return [
    { kind: 'folder' }, { kind: 'door', folder: true }, { kind: 'door', folder: false }, { kind: 'end' },
    ...g.zones.map((_, zone): Move => ({ kind: 'raid', zone })), { kind: 'raid', zone: 9 }, { kind: 'risk', take: true }, { kind: 'risk', take: false },
    { kind: 'seal', use: true }, { kind: 'seal', use: false },
    { kind: 'consent', answer: 'accept' }, { kind: 'consent', answer: 'fee' }, { kind: 'consent', answer: 'refuse' },
    { kind: 'consent', answer: 'noDeal' },
    ...seats.flatMap((target): Move[] => [{ kind: 'complaint', target, safe: false }, { kind: 'complaint', target, safe: true }]),
    ...ids.flatMap((id, i): Move[] => [
      { kind: 'sign', case: id }, { kind: 'force', case: id }, { kind: 'meeting', cases: [id] }, { kind: 'repay', case: id },
      ...ids.slice(i + 1).map((other): Move => ({ kind: 'meeting', cases: [id, other] })),
      ...seats.flatMap((to): Move[] => [{ kind: 'move', case: id, to }, { kind: 'move', case: id, to, note: true },{ kind: 'send', case: id, to }]),
    ]),
  ];
}

test('legalMoves — ровно те ходы, которые act принимает', () => {
  const asked = new Set<string>(), notes = new Set<string>();
  for (const players of TABLES) {
    // Половина партий — ботами: случайные игроки почти не копят папок. Последние — с расписками.
    for (let seed = 20; seed < 32; seed++) {
      for (const [g] of states({ players, seed, options: { notes: seed >= 28 } }, seed % 2 === 0 && seed < 28)) {
        asked.add(g.ask!.kind);
        for (const m of legalMoves(g)) if (m.kind === 'repay' || (m.kind === 'move' && m.note)) notes.add(`${m.kind} ${g.rules.options.notes}`);
        const listed = legalMoves(g).map((m) => JSON.stringify(m)).sort();
        const accepted = everyMove(g).filter((m) => whyNot(g, m) === null).map((m) => JSON.stringify(m)).sort();
        assert.deepEqual(listed, accepted);
      }
    }
  }
  assert.deepEqual([...asked].sort(), ['auditSeal', 'consent', 'risk', 'rollSeal', 'turn']);
  assert.deepEqual([...notes].sort(), ['move true', 'repay true'], 'расписки — только с ключом');
});
