// «Правила» на экране и подсказки первой партии: числа — из таблиц, память переживает
// битую запись и закрытое хранилище, каждая подсказка — в свой момент.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LADDERS, NUMBERS } from '../src/data/numbers.ts';
import { OPTIONS, type Options } from '../src/data/options.ts';
import { TABLES, type Players, type Table } from '../src/data/tables.ts';
import { hintMemory } from '../src/hints.ts';
import { ME } from '../src/party.ts';
import type { Game, Numbers } from '../src/rules/types.ts';
import { gameScreen, type FieldDoes } from '../src/ui/game.ts';
import { dueHint, HINT_TEXTS, type HintId } from '../src/ui/hints.ts';
import { ladderWords, rulesText, specialsWords } from '../src/ui/rules-text.ts';
import { installDom, show } from './dom.ts';
import { END, lay, LOOSE, paper, play, withDie } from './table.ts';

installDom();

// ── «Правила» ──

const all = (sections: ReturnType<typeof rulesText>): string =>
  sections.flatMap((s) => [s.title, ...(s.items ?? []).flat(), ...s.lines, ...(s.rows ?? []).flat()]).join('\n');
const text = (options: Partial<Options> = {}) => all(rulesText(NUMBERS, LADDERS, TABLES, { ...OPTIONS, ...options }));

test('каждое число раздела «Правила» — из таблицы: своих чисел у текста нет', () => {
  // Каждому числу таблиц — своё, ни на что не похожее: по тексту видно, откуда оно.
  let last = 100;
  const own = () => ++last;
  const numbers = Object.fromEntries(Object.entries(NUMBERS).map(([key, value]) => [key,
    typeof value === 'number' ? own() : key === 'caseValue' ? { 1: own(), 2: own(), 3: own() } : [own()]])) as unknown as Numbers;
  const ladders = { pennants: [own(), own()], contracts: [own(), own()], folders: [own(), own()] };
  const tables = Object.fromEntries(Object.keys(TABLES).map((players) =>
    [players, { ...TABLES[Number(players) as Players], quarters: own() }])) as Record<number, Table>;
  const options: Options = {
    ...OPTIONS, specialsPerTurn: own(), instantWin: { contracts: own(), pennants: own(), folders: own(), forced: own() },
  };
  const shown = all(rulesText(numbers, ladders, tables, options)).match(/\d+/g)!.map(Number);
  // Единица — не из таблиц: чистая 1, +1 за подпись и печать, цена действия.
  for (const n of shown) assert.ok(n === 1 || (n > 100 && n <= last), `число ${n} не из таблиц`);
  // …и в обратную сторону: всё, о чём правила говорят, в тексте есть. Чего не говорят —
  // раздача, толщина и числа карт событий: их человек видит на самих картах.
  const silent = ['bansPerDistrict', 'zoneShare', 'startCases', 'thicknessDraw', 'maxThickness', 'thickFrom', 'startSeals',
    'eventSeals', 'eventFewerActions', 'jubileeGain'];
  // Расписки: пока ключ выключен, о них ни слова; включится — «Правила» обязаны назвать их числа.
  const notes = ['noteCut', 'suitFee', 'suitGain', 'suitLastFee', 'penaltyFee', 'penaltyGain', 'penaltyVetoQuarters'];
  for (const [key, value] of Object.entries(numbers)) {
    if (silent.includes(key)) continue;
    if (notes.includes(key) && !OPTIONS.notes) {
      assert.ok(!shown.includes(value as number), `${key}: расписки выключены, а в «Правилах» они есть`);
      continue;
    }
    for (const n of typeof value === 'number' ? [value] : Object.values(value)) assert.ok(shown.includes(n as number), `нет числа ${key}`);
  }
  for (const n of Object.values(ladders).flat()) assert.ok(shown.includes(n), `нет ступени ${n}`);
  for (const table of Object.values(tables)) assert.ok(shown.includes(table.quarters), 'нет числа кварталов');
});

test('с нынешними таблицами — те же числа, что в docs/Правила.md', () => {
  const now = text();
  for (const words of ['хранят не больше 4', 'самовывоз — 6', 'собрание — 4', '0, 3, 5, 7, дальше по 8', '1, 1, 3, 3, дальше по 2',
    '2, 6, 13, дальше по 15', 'вдвоём — 8, втроём — 7, вчетвером — 7, впятером — 6, вшестером — 6', 'по −3 за каждую']) {
    assert.ok(now.includes(words), words);
  }
});

test('другой ответ У-01 и У-02 — текст говорит о нём', () => {
  assert.match(text(), /Побеждает лучший годовой отчёт/);
  assert.match(text(), /особое действие, одно за ход/);
  const instant = text({ instantWin: { contracts: 5 } });
  assert.match(instant, /Победа сразу, кто первым наберёт: договоров — 5\./);
  assert.doesNotMatch(instant, /Побеждает лучший годовой отчёт/);
  assert.match(text({ specialsPerTurn: Infinity }), /особое действие, без предела/);
  assert.match(text({ specialsPerTurn: 2 }), /особое действие, не больше 2 за ход/);
  assert.equal(specialsWords({ ...OPTIONS, specialsPerTurn: Number.MAX_SAFE_INTEGER }), 'без предела, пока есть действия');
  assert.match(text({ courtHero: null }), /а суд накладывает вето/);
  assert.equal(ladderWords([2, 6, 13, 15, 15]), '2, 6, 13, дальше по 15');
});

// ── Память ──

type Storage = { get(): unknown };
const storage = (value: Storage) => Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...value });
function memoryStorage(start: Record<string, string> = {}) {
  const data = new Map(Object.entries(start));
  storage({ get: () => ({ getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } }) });
  return data;
}
const IDS: HintId[] = ['extra', 'sign', 'zone', 'door', 'pennant', 'special', 'raid', 'folders', 'seal', 'consent'];

test('память: показанное не повторяется, вторая партия — без подсказок, вернуть можно', () => {
  const data = memoryStorage();
  const hints = hintMemory();
  assert.ok(IDS.length === 10 && IDS.every(hints.wants) && hints.fresh() && !hints.restorable());
  hints.newParty();                          // первая партия: ещё ничего не показано
  assert.ok(hints.wants('extra'));
  hints.close('extra');
  assert.ok(!hints.wants('extra') && hints.wants('sign') && !hints.fresh());
  assert.equal(data.get('ou_hints'), '{"seen":["extra"],"off":false}');
  assert.ok(!hintMemory().wants('extra') && hintMemory().wants('sign'), 'переживает закрытие');
  hints.newParty();
  assert.ok(IDS.every((id) => !hintMemory().wants(id)) && hints.restorable());
  hints.restore();
  assert.ok(IDS.every(hints.wants) && IDS.every(hintMemory().wants));
  hints.mute();
  assert.ok(!hintMemory().wants('consent'));
  assert.equal([...data.keys()].join(), 'ou_hints');
});

test('память: битая запись или закрытое хранилище — подсказки показаны', () => {
  for (const record of ['{"seen":[', 'null', '{"seen":"extra","off":false}', '{"seen":[],"off":"да"}', '7']) {
    memoryStorage({ ou_hints: record });
    assert.ok(IDS.every(hintMemory().wants), record);
  }
  storage({ get() { throw new Error('нет доступа'); } });
  const hints = hintMemory();
  assert.ok(IDS.every(hints.wants));
  hints.close('extra');                      // помним, пока открыта страница
  assert.ok(!hints.wants('extra'));
});

// ── Когда какая ──

const only = (id: HintId) => (other: HintId) => other === id;
const due = (g: Game, id: HintId) => dueHint(g, only(id));
const turns = (g: Game, n: number): Game =>
  ({ ...g, log: [...g.log, ...Array.from({ length: n - 1 }, () => ({ kind: 'turn' as const, seat: ME, actions: 3 }))] });

test('каждая подсказка поля — в свой момент и на своём месте', () => {
  const empty = lay(3);
  for (const id of ['extra', 'sign', 'zone', 'door', 'special', 'raid', 'folders'] as const) assert.equal(due(empty, id), null, id);

  const mine = lay(3, (t) => { t.districts[ME]!.open = [paper(1, 2), paper(2, 1)]; });
  assert.equal(due(mine, 'extra')!.target, 'piece-1');
  assert.equal(due(mine, 'sign')!.target, 'piece-1');
  assert.equal(due(mine, 'pennant'), null, 'два открытых дела — вымпела не будет');

  const zone = lay(3, (t) => { t.zones[1] = [paper(3, 3)]; });
  assert.equal(due(zone, 'zone'), null, 'сперва — своя первая подпись');
  const signed = play(zone, { kind: 'sign', case: 3 });
  assert.equal(due(signed, 'zone')!.target, 'place-z1');

  const door = lay(3, (t) => { t.districts[2]!.doors = 1; });
  assert.equal(due(door, 'door')!.target, 'place-d2');
  assert.match(due(door, 'door')!.text, /^Сова: дверь закрывали/);
  // Что за дверью, подсказка не знает.
  assert.deepEqual(due(lay(3, (t) => { Object.assign(t.districts[2]!, { doors: 1, safe: 1 }); }), 'door'), due(door, 'door'));

  assert.equal(due(lay(3, (t) => { t.districts[2]!.doors = 1; t.quarter = t.rules.quarters; }), 'door'), null, 'в последнем квартале кляуз нет');
  assert.equal(due(empty, 'pennant')!.target, 'endTurn');

  assert.equal(due(mine, 'special'), null, 'не с первого хода');
  assert.equal(due(turns(mine, 2), 'special')!.target, 'piece-1');
  assert.equal(due(turns(mine, 3), 'folders')!.target, 'place-d0');
  assert.equal(due(turns(mine, 2), 'folders'), null);

  const raid = lay(3, (t) => { t.districts[ME]!.open = [paper(1, 1), paper(2, 1)]; t.zones[0] = [paper(3, 1)]; });
  assert.equal(due(raid, 'raid'), null);
  assert.equal(due(turns(raid, 2), 'raid')!.target, 'place-z0');

  // Законные дела — не «лишние».
  assert.equal(due(lay(3, (t) => { t.districts[ME]!.open = []; t.districts[ME]!.residents = [paper(9, 1, 0, [LOOSE[0]!, LOOSE[1]!])]; }), 'extra'), null);
});

test('подсказки коротки: одна-две строки, и о том, что за чужой дверью, не говорят', () => {
  for (const line of Object.values(HINT_TEXTS)) assert.ok(line.length <= 70, `${line.length}: ${line}`);
});

// ── На поле ──

const NOTHING: FieldDoes = { moved() {}, title() {}, protocol() {}, rules() {}, report() {}, ask() {}, answered() {} };
const field = (game: Game) => show(gameScreen({ game, styles: ['paper', 'paper'], read: game.quarter }, NOTHING, hintMemory()));

test('на поле — одна подсказка; «Без подсказок» — в первой; память закрыта — поле с подсказками', () => {
  const g = lay(3, (t) => { t.districts[ME]!.open = [paper(1, 2)]; });
  storage({ get() { throw new Error('нет доступа'); } });
  assert.equal(field(g).text('hint'), `${HINT_TEXTS.extra}Без подсказок`);

  memoryStorage({ ou_hints: '{"seen":["extra"],"off":false}' });
  assert.equal(field(g).text('hint'), HINT_TEXTS.sign, 'не первая — без кнопки');

  const data = memoryStorage();
  field(g).press('hintsOff');
  assert.equal(data.get('ou_hints'), '{"seen":["extra"],"off":true}');
  assert.ok(!field(g).has('hint'));
});

test('в окнах — о печати и о просьбе соседа; в чужой ход на поле подсказок нет', () => {
  memoryStorage();
  const g = lay(3, (t) => { t.districts[ME]!.open = [paper(1, 2)]; });
  const asked = withDie(g, { kind: 'force', case: 1 }, 4);
  assert.equal(field(asked).text('hint'), `${HINT_TEXTS.seal}Без подсказок`);

  const plea = play(lay(3, (t) => { t.districts[1]!.open = [paper(5, 1)]; t.districts[ME]!.bans = [...LOOSE]; }), END,
    { kind: 'move', case: 5, to: ME });
  const page = field(plea);
  assert.match(page.text('window'), /просит принять зверя/);
  assert.equal(page.text('hint'), `${HINT_TEXTS.consent}Без подсказок`);

  memoryStorage();
  assert.ok(!field(play(g, END)).has('hint'));
});
