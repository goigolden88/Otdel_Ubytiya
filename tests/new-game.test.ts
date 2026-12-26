import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHIEFS, DISTRICTS, TABLES } from '../src/data/tables.ts';
import { tableSummary } from '../src/ui/new-game.ts';
import { plural } from '../src/ui/words.ts';

test('строка о партии — по-русски при любом столе', () => {
  assert.equal(tableSummary(2), '8 кварталов, 2 нейтральные зоны (Вокзал, Поляна), около 18 минут');
  assert.match(tableSummary(6), /^6 кварталов, 5 нейтральных зон .* 35 минут$/);
  assert.deepEqual([1, 2, 5, 11, 21].map((n) => plural(n, 'бот', 'бота', 'ботов')), ['бот', 'бота', 'ботов', 'ботов', 'бот']);
});

test('участков и начальников хватает на самый большой стол', () => {
  const most = Math.max(...Object.keys(TABLES).map(Number));
  assert.equal(DISTRICTS.length, most);
  assert.equal(CHIEFS.length, most);
});
