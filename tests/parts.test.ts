// Части прогона в браузере: список для GitHub и отказ от незнакомого слова. Сам прогон — отдельно.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const tool = (name: string, ...args: string[]) =>
  spawnSync(process.execPath, [fileURLToPath(new URL(`../tools/${name}`, import.meta.url)), ...args], { encoding: 'utf8' });

test('список частей — одной строкой; опечатка и лишнее слово — код 1 и тот же список', () => {
  const listed = tool('parts.mjs');
  assert.equal(listed.status, 0);
  assert.equal(listed.stdout, '["dogovor","pole","prikazy","sosedi","sovet","web"]\n');
  // Ключ --karty — не часть: рядом с ним слова проверяются так же, а похожий ключ — опечатка.
  for (const args of [['dogovr'], ['site'], ['pole', 'web'], ['sovt', '--karty'], ['--karty', 'pole', 'web'], ['sovet', '--kart']]) {
    const run = tool('smoke.mjs', ...args);
    assert.equal(run.status, 1, args.join(' '));
    assert.match(run.stderr, /Части: dogovor, pole, prikazy, sosedi, sovet, web/);
  }
});
