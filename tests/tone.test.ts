// Рамка тона (docs/Правила.md, «Тон»): слов, которых в игре не будет, нет ни в
// таблицах карт, ни в текстах экранов.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const BANNED = /погром|мародёр|мародер|нелегал|депорт|мигрант|полици|арест|задерж|облав|решётк|конво|наручник|слёз|понаех/i;

test('в текстах игры нет запретных слов', () => {
  const files = fs.readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  assert.ok(files.length > 5);
  for (const file of files) {
    const lines = fs.readFileSync(path.join(SRC, file), 'utf8').split('\n');
    lines.forEach((line, i) => assert.doesNotMatch(line, BANNED, `${file}:${i + 1}`));
  }
});
