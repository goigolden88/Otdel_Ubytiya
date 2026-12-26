import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRandom, deck, next, rollDie, sample, shuffle } from '../src/rules/random.ts';

test('одно зерно — один и тот же случай, и с середины тоже', () => {
  const a = createRandom(7), b = createRandom(7);
  for (let i = 0; i < 100; i++) assert.equal(next(a), next(b));
  const saved = { ...a };
  assert.equal(next(a), next(saved));
  assert.notEqual(next(createRandom(7)), next(createRandom(8)));
});

test('кубик честный: каждая грань — шестая часть', () => {
  const r = createRandom(1), faces = [0, 0, 0, 0, 0, 0];
  const N = 60_000;
  for (let i = 0; i < N; i++) faces[rollDie(r) - 1]!++;
  for (const count of faces) assert.ok(Math.abs(count / N - 1 / 6) < 0.01, faces.join(' '));
});

test('тасование ничего не теряет и не портит исходное', () => {
  const items = [1, 2, 3, 4, 5, 6];
  assert.deepEqual(shuffle(createRandom(3), items).slice().sort(), items);
  assert.deepEqual(items, [1, 2, 3, 4, 5, 6]);
  assert.equal(new Set(sample(createRandom(3), items, 4)).size, 4);
  assert.deepEqual(deck([{ id: 'a', count: 2 }, { id: 'b', count: 1 }]).map((c) => c.id), ['a', 'a', 'b']);
});
