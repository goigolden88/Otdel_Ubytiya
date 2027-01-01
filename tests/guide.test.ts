// «Правила» на экране и подсказки первой партии: числа — из таблиц, память переживает
// битую запись и закрытое хранилище, каждая подсказка — в свой момент.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { adviceMemory } from '../src/advice.ts';
import { LADDERS, NUMBERS } from '../src/data/numbers.ts';
import { OPTIONS, type Options } from '../src/data/options.ts';
import { ORDERS } from '../src/data/orders.ts';
import { PENALTIES } from '../src/data/penalty.ts';
import { TABLES, type Players, type Table } from '../src/data/tables.ts';
import { hintMemory } from '../src/hints.ts';
import { createParty, ME } from '../src/party.ts';
import type { Game, Move, Numbers } from '../src/rules/types.ts';
import { gameScreen, type FieldDoes } from '../src/ui/game.ts';
import { dueHint, HINT_TEXTS, type HintId } from '../src/ui/hints.ts';
import { rulesScreen } from '../src/ui/rules.ts';
import { ladderWords, rulesText, specialsWords } from '../src/ui/rules-text.ts';
import { installDom, show } from './dom.ts';
import { END, lay, LOOSE, paper, partyWithOrders, play, withCards, withDie } from './table.ts';

installDom();

// ── «Правила» ──

const ABOUT_ORDERS = /приказ|«Входящие»|(^|[^а-яё])Доск/im;

const all = (sections: ReturnType<typeof rulesText>): string =>
  sections.flatMap((s) => [s.title, s.lead ?? '', ...(s.steps ?? []).flat(), ...(s.pairs ?? []).flat(), ...(s.items ?? []).flat(), ...s.lines, ...(s.rows ?? []).flat()]).join('\n');
const text = (options: Partial<Options> = {}) => all(rulesText(NUMBERS, LADDERS, TABLES, { ...OPTIONS, ...options }));

for (const [noted, carded] of [[true, true], [true, false], [false, false]] as const) test(`каждое число раздела «Правила» — из таблицы: своих чисел у текста нет; расписки ${noted ? 'есть' : '— ни слова'}, приказы ${carded ? 'есть' : '— ни слова'}`, () => {
  // Каждому числу таблиц — своё, ни на что не похожее: по тексту видно, откуда оно.
  let last = 100;
  const own = () => ++last;
  const numbers = Object.fromEntries(Object.entries(NUMBERS).map(([key, value]) => [key,
    typeof value === 'number' ? own() : key === 'caseValue' ? { 1: own(), 2: own(), 3: own() } : [own()]])) as unknown as Numbers;
  const ladders = { pennants: [own(), own()], contracts: [own(), own()], folders: [own(), own()] };
  const tables = Object.fromEntries(Object.keys(TABLES).map((players) =>
    [players, { ...TABLES[Number(players) as Players], quarters: own(), usual: own() }])) as Record<number, Table>;
  const options: Options = {
    ...OPTIONS, notes: noted, cards: carded, specialsPerTurn: own(), instantWin: { contracts: own(), pennants: own(), folders: own(), forced: own() },
  };
  const copies = own(), deck = ORDERS.map((card) => ({ ...card, count: copies }));
  // Пример хода складывает числа, поэтому проверен отдельно — розыгрышем по правилам.
  const now = all(rulesText(numbers, ladders, tables, options, deck).filter(({ id }) => id !== 'example')), shown = now.match(/\d+/g)!.map(Number);
  assert.equal(/расписк/i.test(now), noted);
  assert.equal(ABOUT_ORDERS.test(now), carded);
  assert.equal(shown.includes(copies), carded, 'карт каждого приказа');
  // Единица — не из таблиц: чистая 1, +1 за подпись и печать, цена действия.
  for (const n of shown) assert.ok(n === 1 || (n > 100 && n <= last), `число ${n} не из таблиц`);
  // …и в обратную сторону: всё, о чём правила говорят, в тексте есть. Чего не говорят —
  // раздача, толщина и числа карт событий: их человек видит на самих картах.
  const silent = ['zoneShare', 'startCases', 'thicknessDraw', 'maxThickness', 'thickFrom', 'startSeals',
    'eventSeals', 'eventFewerActions', 'jubileeGain'];
  // Числа расписки — только там, где она есть: в партии, начатой до неё, их быть не должно.
  const notes = ['noteCut', 'suitFee', 'suitGain', 'suitLastFee', 'penaltyFee', 'penaltyGain', 'penaltyVetoQuarters'];
  // …и числа приказов — тоже.
  const orders = ['handLimit', 'boardSize', 'orderQuarters', 'backdateFee', 'tripSigns', 'certificateSigns', 'voidSeals',
    'candyCut', 'candySeals', 'seizeSeals'];
  for (const [key, value] of Object.entries(numbers)) {
    if (silent.includes(key)) continue;
    if (orders.includes(key) && !carded) {
      for (const n of [value].flat()) assert.ok(!shown.includes(n as number), `${key}: приказов нет, а в «Правилах» их число есть`);
      continue;
    }
    if (notes.includes(key) && !noted) {
      assert.ok(!shown.includes(value as number), `${key}: расписок нет, а в «Правилах» их число есть`);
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

test('расписка в «Правилах»: чем платят, срок, иск и три карты «Взыскания»; без ключа — ничего из этого', () => {
  const now = text(), old = text({ notes: false });
  for (const words of ['вам сразу баллы дела целиком, а не −2', 'Срок — конец вашего следующего хода', 'должнику −3 балла, соседу +1, карта «Взыскание» и клеймо до конца года',
    'соседи-боты за любое переселение просят печать', 'вместо карты — ещё −1', 'Подпись по расписке', 'Расписку предпоследнего квартала закрывают в последнем',
    ...PENALTIES.map(({ title }) => `Карта «${title}» — `)]) {
    assert.ok(now.includes(words), words);
    assert.ok(!old.includes(words), `${words} — а расписок нет`);
  }
  assert.doesNotMatch(old, /расписк|клейм|взыскани|(^|[^а-яё])иск([^а-яё]|$)/im);
});

test('«Правила» партии — по её ключу: начата без расписок — раздела о них нет', () => {
  memoryStorage();
  const page = (options?: Options) => show(rulesScreen(hintMemory(), () => {}, null, null, options)).html();
  assert.match(page(), /rules-notes/);
  assert.match(page(createParty(3, 1).game.rules.options), /rules-notes/);
  assert.doesNotMatch(page(createParty(3, 1, null, { notes: false }).game.rules.options), /rules-notes|[Рр]асписк/);
});

test('приказы в «Правилах»: откуда, когда, сколько и таблица шести — имя и правило с самой карты; без ключа — ни слова', () => {
  const now = text({ cards: true }), old = text({ cards: false });
  for (const words of ['каждого приказа — по 3 карты', 'На Доске открыто лежат 3', 'В кварталах 2, 4 и 6', 'Отказаться нельзя', 'Не больше 2. Рука полна', 'один за ход: коснитесь своего участка',
    'На деле бывает одна чужая «Справка»', '«Командировка» и «Коробка конфет» — просьбы, и сосед отвечает только «да» или «нет»', 'Вдвоём колода без приказа «Командировка»', 'меняют целиком',
    'Возьмите приказ.', '−2 за второе особое действие', 'Он сгорает?', 'Карточки у участка', 'Лишняя папка: «Справка о справке»']) {
    assert.ok(now.includes(words), words);
    assert.ok(!old.includes(words), `${words} — а приказов нет`);
  }
  assert.doesNotMatch(old, ABOUT_ORDERS);
  const { rows } = rulesText(NUMBERS, LADDERS, TABLES, { ...OPTIONS, cards: true }).find(({ id }) => id === 'orders')!;
  assert.deepEqual(rows!.map(([name, , gives]) => [name, gives]), ORDERS.map(({ title, rule, play }) => [title, (play ?? rule)(NUMBERS)]));
  assert.ok(rows!.every(([, cost]) => cost.length > 3), 'цена не названа');
  // Остальные разделы — те же слово в слово, пример хода тоже; прибавились только строки.
  assert.deepEqual(old.split('\n').filter((line) => !now.split('\n').includes(line)), []);
  assert.doesNotMatch(now, /вдвоём[^.]*просьб/i, 'вдвоём «Конфетами» просят');
});

test('раздел о приказах — по ключу партии: с титула он есть, а в партии, начатой без них, о них ни слова', () => {
  memoryStorage();
  const page = (options?: Options) => show(rulesScreen(hintMemory(), () => {}, null, null, options)).html();
  assert.match(page(partyWithOrders(3, 1).game.rules.options), /rules-orders/);
  withCards(() => {                          // ключ — каким он стоит в игре
    assert.match(page(), /rules-orders/);
    const old = page(createParty(3, 1, null, { cards: false }).game.rules.options);
    assert.doesNotMatch(old, /rules-orders/);
    assert.doesNotMatch(old, ABOUT_ORDERS);
  });
});

test('docs/Правила.md: те же числа приказов и все шесть — по имени', () => {
  const doc = fs.readFileSync(new URL('../docs/Правила.md', import.meta.url), 'utf8'), part = doc.slice(doc.indexOf('## 12. Приказы'));
  for (const { title } of ORDERS) assert.ok(part.includes(`**${title}**`), title);
  for (const words of [`по ${ORDERS[0]!.count} карты каждого`, 'во 2, 4 и 6-м квартале', `не больше ${NUMBERS.handLimit}`, `**−${NUMBERS.backdateFee}**`, `баллы дела −${NUMBERS.candyCut}`]) assert.ok(part.includes(words), words);
  assert.doesNotMatch(part, /выключены|karty=/, 'приказы — у всех');
});

test('порядок — как в коробочных играх: кто вы и цель, ход, пример, пути, баллы; раскрыто только начало', () => {
  const ids = (cards: boolean) => rulesText(NUMBERS, LADDERS, TABLES, { ...OPTIONS, cards }).map(({ id }) => id);
  assert.deepEqual(ids(false), ['goal', 'turn', 'example', 'paths', 'points', 'notes', 'actions', 'die', 'map', 'end', 'faq']);
  assert.deepEqual(ids(true), ['goal', 'turn', 'example', 'paths', 'points', 'notes', 'orders', 'actions', 'die', 'map', 'end', 'faq']);
  const sections = rulesText(NUMBERS, LADDERS, TABLES, { ...OPTIONS, cards: true });
  assert.deepEqual(sections.filter(({ folded }) => !folded).map(({ id }) => id), ['goal', 'turn', 'example']);
  assert.match(sections[0]!.lead!, /^Вы — начальник участка/);
});

test('пример хода — настоящий: разыгран по правилам, и числа сошлись', () => {
  const said = all(rulesText(NUMBERS, LADDERS, TABLES, OPTIONS).filter(({ id }) => id === 'example'));
  const start = lay(3, (t) => { t.districts[ME]!.open = [paper(1, 2), paper(2, 1)]; t.districts[ME]!.seals = 1; });
  const badger: Move[] = [{ kind: 'sign', case: 1 }, { kind: 'sign', case: 1 }];
  const points = (g: Game) => g.districts[ME]!.points;
  // Как в примере: две подписи, выезд, на кубике на единицу меньше нужного, печать.
  const two = play(start, ...badger);
  assert.match(said, new RegExp(`Барсук убыл с чемоданом\\. Вам \\+${points(two)}\\.`));
  const rolled = withDie(two, { kind: 'force', case: 2 }, NUMBERS.successFrom - 1);
  assert.match(said, new RegExp(`нужно ${NUMBERS.successFrom}, выпало ${NUMBERS.successFrom - 1}\\.`));
  const risky = play(rolled, { kind: 'seal', use: true });
  assert.equal(risky.turn!.actions, 0);
  assert.equal(risky.districts[ME]!.seals, 0);
  assert.match(said, new RegExp(`Итого за ход — \\+${points(risky)} балл`));
  assert.equal(play(risky, END).districts[ME]!.streak, 0, 'после выезда вымпела нет');
  // …и спокойно: три подписи.
  const calm = play(two, { kind: 'sign', case: 2 });
  assert.match(said, new RegExp(`подписать и Ежа: \\+${points(calm)} балл`));
  const done = play(calm, END);
  assert.equal(done.districts[ME]!.streak, 1);
  assert.equal(points(done) - points(calm), LADDERS.pennants[0]);
  assert.match(said, new RegExp(`Первый вымпел даёт ${LADDERS.pennants[0]}, второй подряд — уже ${LADDERS.pennants[1]}\\.`));
});

test('другой ответ У-01 и У-02 — текст говорит о нём', () => {
  assert.match(text(), /Ваша цель — набрать за год больше баллов, чем соседи\. Победителю обычно хватает от 70 до 80\./);
  assert.match(text(), /особое действие, одно за ход/);
  const instant = text({ instantWin: { contracts: 5 } });
  assert.match(instant, /Победа сразу, кто первым наберёт: договоров — 5\./);
  assert.doesNotMatch(instant, /Ваша цель — набрать/);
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
const IDS: HintId[] = ['extra', 'sign', 'thick', 'zone', 'door', 'pennant', 'special', 'raid', 'folders', 'seal', 'consent', 'note', 'take'];

test('память: показанное не повторяется, вторая партия — без подсказок, вернуть можно', () => {
  const data = memoryStorage();
  const hints = hintMemory();
  assert.ok(IDS.length === 13 && IDS.every(hints.wants) && hints.fresh() && !hints.restorable());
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
  for (const id of ['extra', 'sign', 'thick', 'zone', 'door', 'special', 'raid', 'folders'] as const) assert.equal(due(empty, id), null, id);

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

test('слова «толстое дело» и «особое действие» объяснены при первой встрече, и в «Правилах» — тоже', () => {
  const thin = lay(3, (t) => { t.districts[ME]!.open = [paper(1, 2), paper(2, 1)]; });
  assert.equal(due(thin, 'thick'), null, 'толстого на столе нет — и слова тоже');
  assert.equal(due(lay(3, (t) => { t.districts[ME]!.open = [paper(1, 2), paper(2, 3)]; }), 'thick')!.target, 'piece-2');
  assert.equal(due(lay(3, (t) => { t.zones[1] = [paper(3, 3)]; }), 'thick')!.target, 'piece-3', 'и в зоне');
  // За табличкой «+N» зверя на карте нет: указывать не на что.
  assert.equal(due(lay(3, (t) => { t.districts[ME]!.open = [1, 2, 3, 4, 5, 6].map((id) => paper(id, id > 4 ? 3 : 1)); }), 'thick'), null);
  assert.equal(HINT_TEXTS.thick, 'Толстое дело: 3 подписи, зато +5 баллов. Тонкому хватит одной.');
  assert.match(HINT_TEXTS.special, /всё, кроме подписи, — особое действие, одно за ход/);
  // Сказать «особое» раньше, чем объяснили, нельзя: о вымпеле говорят с первого хода.
  for (const [id, line] of Object.entries(HINT_TEXTS)) if (id !== 'special') assert.doesNotMatch(line, /особ(ое|ого|ых|ые)/i, id);
  for (const words of ['толстое дело — 3 подписи, тонкое — одна', 'Всё, кроме подписи, — особое действие, одно за ход']) assert.ok(text().includes(words), words);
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

test('просят под расписку: подсказка одна — о ней; о просьбе — в следующий раз, а с советчиком — ни одной', () => {
  const before = play(lay(3, (t) => {
    t.districts[1]!.open = [paper(5, 1)];
    Object.assign(t.districts[ME]!, { bans: [...LOOSE], open: [paper(20, 2, 0, ['whistle', 'stock'])] });
  }), END);
  const noted = play(before, { kind: 'move', case: 5, to: ME, note: true }), usual = play(before, { kind: 'move', case: 5, to: ME });
  assert.match(HINT_TEXTS.note, /^Расписка — обещание\. Половина соседей держит слово/);

  const data = memoryStorage(), page = field(noted);
  assert.equal(page.text('hint'), `${HINT_TEXTS.note}Без подсказок`);
  assert.equal(page.html().match(/data-hint|"hint":/g)?.length, 1, 'подсказок в окне больше одной');
  page.press('refuseIt');
  assert.deepEqual(JSON.parse(data.get('ou_hints')!).seen, ['note']);
  assert.equal(field(noted).text('hint'), HINT_TEXTS.consent, 'о расписке уже сказано');
  assert.equal(field(usual).text('hint'), HINT_TEXTS.consent, 'обычная просьба — о расписке ни слова');

  // Советчик включён — молчит, как остальные (quiet в main.ts).
  memoryStorage();
  const hints = hintMemory(), memory = adviceMemory(), quiet = { ...hints, wants: (id: string) => !memory.on() && hints.wants(id) };
  memory.choose(true);
  assert.ok(!show(gameScreen({ game: noted, styles: ['paper', 'paper'], read: noted.quarter }, NOTHING, quiet, undefined, memory)).has('hint'));
});
