// «Что нового»: порядок записей и что считается непрочитанным.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEWS } from '../src/data/news.ts';
import { unseen } from '../src/news.ts';

test('свежая запись первой, дни не повторяются, строк от одной до пяти, без номеров решений', () => {
  const days = NEWS.map(({ day }) => day.split('.').reverse().join('-'));
  assert.deepEqual(days, [...new Set(days)].sort().reverse());
  for (const { items } of NEWS) {
    assert.ok(items.length > 0 && items.length <= 5);
    assert.doesNotMatch(items.join(' '), /У-\d|#\d/);
  }
});

test('новое — после прошлого раза; без памяти или с битой — только последнее', () => {
  const [a, b, c] = NEWS.map(({ day }) => day);
  assert.deepEqual(unseen(NEWS, a!), []);
  assert.deepEqual(unseen(NEWS, c!), [a, b]);
  assert.deepEqual(unseen(NEWS, null), [a]);
  assert.deepEqual(unseen(NEWS, 'битая'), [a]);
});
