// Старый Android: системный браузер 2020 года. Функций новее там нет, и сборка их не
// добавит — партия ботов обязана пройти без них. Файл тестов идёт своим процессом.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playBots } from '../tools/series.ts';

const NEWER: [object, string[]][] = [
  [Array.prototype, ['at', 'findLast', 'findLastIndex', 'toReversed', 'toSorted', 'toSpliced', 'with']],
  [String.prototype, ['at', 'replaceAll', 'isWellFormed', 'toWellFormed']],
  [Object, ['hasOwn', 'groupBy']],
  [Promise, ['any', 'withResolvers']],
  [Set.prototype, ['union', 'intersection', 'difference', 'isSubsetOf', 'isSupersetOf']],
  [globalThis, ['structuredClone']],
];

test('партия ботов идёт без возможностей браузера новее 2020 года', () => {
  for (const [owner, names] of NEWER) for (const name of names) Reflect.deleteProperty(owner, name);
  assert.equal('toSorted' in [], false);
  for (const seed of [1, 2]) {
    assert.ok(playBots(['mixed', 'novice', 'trade', 'risk', 'faker', 'paper'], seed).result);
    assert.ok(playBots(['careful', 'mixed'], seed).result);
  }
});
