// Приписки, кляузы и проверки на экране: обещанное против случившегося и тайна чужого сейфа.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import type { BotStyle } from '../src/data/bots.ts';
import { DOOR_RULES, RECORDS } from '../src/data/folders.ts';
import type { Players } from '../src/data/tables.ts';
import { createParty, isMyTurn, ME, myAuditAsk, mySafeAsk, playOn, restoreParty, type Party } from '../src/party.ts';
import { botMove } from '../src/rules/bots.ts';
import { act, auditOdds } from '../src/rules/game.ts';
import { legalMoves } from '../src/rules/moves.ts';
import type { Game, Move } from '../src/rules/types.ts';
import { checkRows, complaintOffers, defence, folderOffers, verdict } from '../src/ui/checks.ts';
import { gameScreen, type FieldDoes } from '../src/ui/game.ts';
import { opening } from '../src/ui/log.ts';
import { papers } from '../src/ui/papers.ts';
import { protocolScreen } from '../src/ui/protocol.ts';
import { installDom, show } from './dom.ts';
import { added, END, lay, play, playToTurn, reply, withDie } from './table.ts';

installDom();
const NOTHING: FieldDoes = { moved() {}, title() {}, protocol() {}, rules() {}, report() {}, ask() {}, answered() {} };
const STYLES: BotStyle[] = ['paper', 'paper'];
const REPORT: Move = { kind: 'folder' };
const HIDE: Move = { kind: 'door', folder: true };
const EMPTY: Move = { kind: 'door', folder: false };
// Ещё раз за тот же ход: действия и особое — как в начале.
const again = (g: Game): Game => ({ ...g, turn: { ...g.turn!, actions: 3, specials: [] } });
const writeAll = (g: Game, ...moves: Move[]): Game => moves.reduce((now, move) => again(act(now, move)), g);
const field = (game: Game, styles: readonly BotStyle[] = STYLES) => show(gameScreen({ game, styles, read: game.quarter }, NOTHING));

// ── Слова ──

test('две фразы о двери — слово в слово из правил; записей не меньше двенадцати, без повторов', () => {
  const rules = fs.readFileSync(new URL('../docs/Правила.md', import.meta.url), 'utf8');
  for (const line of DOOR_RULES) assert.ok(rules.includes(`**${line}**`), line);
  assert.ok(RECORDS.length >= 12);
  assert.equal(new Set(RECORDS).size, RECORDS.length);
});

// ── Приписать ──

test('шанс проверки — доля граней, на которых поймали; с печатью — тоже', () => {
  for (let folders = 0; folders <= 8; folders++) {
    for (const seals of [0, 2]) {
      const g = lay(3, (t) => { Object.assign(t.districts[1]!, { folders, seals }); });
      const caught = [1, 2, 3, 4, 5, 6].filter((die) => {
        let after = withDie(g, { kind: 'complaint', target: 1, safe: false }, die);
        if (after.ask!.kind === 'auditSeal') after = act(after, { kind: 'seal', use: true });
        return added(g, after).some((e) => e.kind === 'auditResult' && e.caught);
      });
      const odds = auditOdds(g, folders);
      assert.equal(seals ? odds.sealed : odds.plain, caught.length / 6, `папок ${folders}, печатей ${seals}`);
      if (!seals) assert.equal(odds.from, caught[0] ?? null);
    }
  }
});

test('приписать: обещанная прибавка, цена раскрытия и записи — те, что вышли', () => {
  const g = writeAll(lay(3), REPORT, HIDE);
  const now = folderOffers(g);
  assert.deepEqual([now.adds, now.now], [13, 2 + 6]);
  assert.equal(now.report.odds, 'Папок в отчёте станет 2: ловят с 5 — 33 %, с отбоем печатью — 17 %');
  assert.equal(now.report.loss, 'Поймают: половина стопки — папок −1, и −1 балл');
  assert.equal(now.safe.loss, 'Вскроют: весь сейф — папок −2, и −6 баллов, по −3 за каждую');
  assert.equal(now.empty.loss, 'Вскроют: весь сейф — папок −1, и −3 балла, по −3 за каждую');
  assert.equal(folderOffers(lay(3)).empty.loss, 'Вскроют: терять нечего, а если по кляузе — вам +1 балл');

  const report = papers(act(g, REPORT)).piles[ME]!, safe = papers(act(g, HIDE)).piles[ME]!;
  assert.deepEqual([report.report.map((f) => f.text).pop(), report.report.length], [now.report.record, 2]);
  assert.deepEqual([safe.safe.map((f) => f.text).pop(), safe.safe.length], [now.safe.record, 2]);

  const full = writeAll(lay(3), HIDE, HIDE, HIDE, EMPTY);
  assert.deepEqual([folderOffers(full).safe.why, folderOffers(full).empty.why], ['сейф полон', null]);
  assert.equal(folderOffers(full).safe.loss, 'Вскроют: весь сейф — папок −3, и −9 баллов, по −3 за каждую');
  assert.equal(papers(full).piles[ME]!.doors, 4);
});

test('поле: свои папки — с записями, сейф целиком; кнопки говорят, почему нельзя', () => {
  const g = writeAll(lay(3), REPORT, HIDE, EMPTY), page = field(g);
  page.press('place-d0');
  const { report, safe } = papers(g).piles[ME]!;
  for (const f of [...report, ...safe]) assert.ok(page.text('papers').includes(f.text));
  assert.match(page.text('papers'), /В сейфе — 1 из 3. Соперники видят: дверь закрывали — 2/);
  assert.match(page.text('papers'), /в годовой отчёт \+8/);

  const last = lay(3, (t) => { t.quarter = t.rules.quarters; });
  for (const id of ['folder', 'complaint']) {
    const shut = field(last);
    shut.press('place-d0');
    assert.ok(shut.has(id) && !shut.can(id));
    assert.match(shut.text('panel'), /Приписать, Кляуза: в последнем квартале приписок и кляуз нет/);
    assert.ok(!shut.has(`go-${id}`), 'жетона недоступного хода на карте нет');
  }
  // Действий нет: приписать даром ещё можно, закрыть дверь — уже нет.
  const spent = field({ ...g, turn: { ...g.turn!, actions: 0 } });
  spent.press('place-d0');
  assert.ok(spent.can('folder') && !spent.can('complaint'));
  spent.press('folder');
  assert.match(spent.text('toSafe'), /действия кончились/);
  assert.match(spent.text('toNothing'), /действия кончились/);
  assert.doesNotMatch(spent.text('toReport'), /действия кончились/);
});

// ── Кляуза ──

const rival = (safe: number, doors: number, folders: number, seals = 0) =>
  lay(3, (t) => { Object.assign(t.districts[1]!, { safe, doors, folders, seals }); });
const complain = (safe: boolean): Move => ({ kind: 'complaint', target: 1, safe });

test('кляуза: шансы обоих соперников, на незакрытую дверь — с причиной', () => {
  const [one, two] = complaintOffers(rival(2, 3, 4, 1));
  assert.deepEqual([one!.report.chance, one!.safe.chance, one!.safe.why], ['67 %', '33 %', null]);
  assert.equal(one!.report.words, 'Отчёт, папок 4: ловят с 3 — 67 %, с отбоем печатью — 50 %');
  assert.equal(one!.safe.words, 'Сейф, дверь закрывали 3 раза: успех с 5 — 33 %, с вашей печатью — 50 %');
  assert.match(two!.safe.why!, /дверь не закрывали/);
  assert.match(two!.report.words, /ловить не на чем — 0 %/);
});

test('карта проверки: сколько изъято, баллы обоих — те, что в партии', () => {
  const look = (g: Game, move: Move, die: number, use = false) => {
    let after = withDie(g, move, die);
    if (after.ask!.kind !== 'turn') after = act(after, { kind: 'seal', use });
    const v = verdict(after), change = (seat: number) => after.districts[seat]!.points - g.districts[seat]!.points;
    assert.equal(v.total, change(ME));
    assert.equal(v.terms.reduce((sum, t) => sum + t.amount, 0), change(ME) + change(1));
    return v;
  };
  const caught = look(rival(0, 0, 4), complain(false), 5);
  assert.deepEqual([caught.title, caught.found, caught.total], ['Поймали', ['Из отчёта изъято папок — 2, осталось — 2'], 2]);
  const sealed = look(rival(0, 0, 4, 1), complain(false), 3, true);
  assert.deepEqual([sealed.title, sealed.total], ['Отбились печатью', -1]);
  assert.equal(look(rival(0, 0, 4), complain(false), 2).title, 'Не поймали');
  assert.equal(look(rival(0, 0, 0), complain(false), 5).title, 'Отчёт чист');
  // Чистая 6 находит и сейф: и полный, и пустой.
  assert.deepEqual(look(rival(2, 2, 2), complain(false), 6).found, ['Из отчёта изъято папок — 1, осталось — 1', 'Сейф вскрыт: папок изъято — 2']);
  assert.deepEqual(look(rival(0, 2, 2), complain(false), 6).found[1], 'Сейф вскрыт, а он пуст');
  assert.equal(look(rival(2, 2, 0), complain(false), 6).title, 'Сейф вскрыт');

  const found = look(rival(3, 4, 0), complain(true), 5);
  assert.deepEqual([found.title, found.total, found.terms[1]!.amount, found.records.length], ['Сейф вскрыт', 9, -9, 3]);
  const empty = look(rival(0, 1, 0), complain(true), 6);
  assert.deepEqual([empty.title, empty.total, empty.terms[1]!.amount], ['Сейф пуст', -1, 1]);
  const missed = look(rival(3, 4, 0), complain(true), 4);
  assert.deepEqual([missed.title, missed.total, missed.found], ['Сейф не открылся', -1, ['Что за дверью, осталось тайной']]);
  assert.deepEqual(look(rival(3, 4, 0), complain(true), 4, true).roll, 'Выпало 4, печать +1, успех с 5');
});

test('не хватило одного на сейфе: вопрос мой, и после записи — тот же', () => {
  const asked = withDie(rival(1, 1, 0), complain(true), 4);
  assert.deepEqual(mySafeAsk(asked), { die: 4, cost: 1, target: 1 });
  assert.equal(playOn(asked, STYLES), asked);
  const saved = restoreParty(JSON.parse(JSON.stringify({ game: asked, styles: STYLES })))!;
  const page = field(saved.game);
  assert.match(page.text('window'), /Доплатите — сейф вскроют/);
  page.press('paySeal');
  assert.match(page.text('window'), /Сейф вскрыт: папок изъято — 1/);
});

test('вскрытый сейф: на поле видно, сколько в нём было, в том числе ноль; закрыли дверь снова — строки нет', () => {
  for (const safe of [0, 2]) {
    // Двери закрывает сам соперник: журнал о них знает. Дальше до моего хода — ни одного действия.
    let g = writeAll(play(lay(3), END), ...(safe ? [HIDE, HIDE] : [EMPTY]));
    while (!isMyTurn(g)) g = act(g, END);
    const before = field(g);
    before.press('place-d1');
    assert.match(before.text('panel'), new RegExp(`Дверь закрывали ${safe || 1}`));
    const open = withDie(g, complain(true), 5), page = field(open);
    page.press('place-d1');
    assert.match(page.text('panel'), new RegExp(`Сейф вскрыли в квартале 2, папок там было — ${safe}`));
    assert.match(page.text('panel'), /Дверь закрывали 0/);
  }
  const once = writeAll(lay(3), HIDE);
  const opened = papers({ ...once, log: [...once.log, { kind: 'safeOpened', seat: ME, by: 1, lost: 1 }] });
  assert.deepEqual([opened.piles[ME]!.opened!.found.length, opened.piles[ME]!.doors], [1, 0]);
  const shutAgain = papers({ ...once, log: [...once.log, { kind: 'safeOpened', seat: ME, by: 1, lost: 1 }, { kind: 'door', seat: ME }] });
  assert.equal(shutAgain.piles[ME]!.opened, null);
});

// ── Проверяют меня ──

test('проверка с печатью — мой вопрос: сказано, что будет, и так и выходит', () => {
  const g = play(lay(3, (t) => { t.districts[ME]!.folders = 4; }), END);
  const asked = withDie(g, { kind: 'complaint', target: ME, safe: false }, 3);
  assert.deepEqual(myAuditAsk(asked), { die: 3, by: 1 });
  const d = defence(asked);
  assert.equal(d.kept, 'Отобьётесь: −1 печать, папки целы, Крот — −1 балл');
  assert.equal(d.loss, 'Нет: половина стопки — папок −2, и −1 балл, Крот — +2 балла');
  for (const use of [true, false]) {
    const page = field(asked);
    assert.match(page.text('window'), /На вас кляуза/);
    page.press(use ? 'payAudit' : 'takeAudit');
    const after = act(asked, { kind: 'seal', use });
    assert.deepEqual([after.districts[ME]!.folders, after.districts[ME]!.seals, after.districts[ME]!.points, after.districts[1]!.points],
      use ? [4, 1, 0, -1] : [2, 2, -1, 2]);
    assert.match(page.text('turnLine'), use ? /Вы отбились печатью/ : /Поймали: папок −2/);
  }
});

test('годовая сверка: по участку на строку — бросок, итог и что осталось', () => {
  const g = lay(3, (t) => {
    t.queue = [];
    t.quarter = t.rules.quarters - 1;
    t.districts.forEach((d, seat) => Object.assign(d, { folders: 3 + seat, safe: 1, doors: 2, seals: 0 }));
  });
  for (let state = 1; state <= 60; state++) {
    let after = act({ ...g, random: { state } }, END);
    while (after.ask!.kind === 'auditSeal') after = act(after, { kind: 'seal', use: false });
    const rows = checkRows(after, opening(after));
    assert.deepEqual(rows.map((r) => r.seat).sort(), [0, 1, 2]);
    for (const { seat, die, left, amount, result, roll } of rows) {
      const d = after.districts[seat]!, audit = opening(after).find((e) => e.kind === 'audit' && e.seat === seat);
      assert.ok(audit?.kind === 'audit' && audit.die === die);
      assert.match(left, new RegExp(`в отчёте — ${d.folders}, `));
      assert.equal(amount, d.points);
      assert.equal(/Поймали/.test(result), d.folders < 3 + seat);
      if (die > 1) assert.match(roll, new RegExp(`Выпало ${die}, .+ловят с 6`));
      // Вскрыли — видно всем, нет — чужой сейф остаётся тайной.
      if (!d.doors) assert.match(left, /сейф вскрыт, было папок — 1$/);
      else if (seat !== ME) assert.ok(!/в сейфе/.test(left));
    }
  }
});

// ── Тайна чужого сейфа ──

// То же для соперника, но за закрытыми дверями — другое число папок.
function otherSafes(g: Game): Game {
  const swapped = g.districts.map((d, seat) => (seat === ME || !d.doors ? d : { ...d, safe: (d.safe + 1) % (Math.min(3, d.doors) + 1) }));
  // …и в журнале: где была папка, там пусто, и наоборот.
  return { ...g, districts: swapped, log: g.log.map((e) => (e.kind === 'safe' && e.seat !== ME ? { ...e, folder: !e.folder, folders: e.folders + 1 } : e)) };
}

function everything(g: Game, party: Party): string {
  const page = field(g, party.styles);
  const out = [page.html()];
  // Каждый участок — и на карте, и на листе; свой — последним: на нём кнопки приписок.
  for (let seat = g.players - 1; seat >= 0; seat--) {
    if (!page.has('window')) page.press(`place-d${seat}`);
    out.push(page.html());
  }
  for (const id of ['complaint', 'folder']) {
    if (!page.can(id)) continue;
    page.press(id);
    out.push(page.html());
    page.press('notNow');
  }
  return [...out, show(protocolScreen(g, () => {})).html()].join('\n');
}

test('пока партия идёт, экран при разном числе папок в чужом сейфе — один и тот же', () => {
  let shut = 0, doors = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const party = createParty((2 + seed % 5) as Players, seed), { styles } = party;
    let g = playToTurn(party.game, styles);
    while (!g.result) {
      // Каждый ответ каждого — отдельный кадр: в том числе сразу после двери.
      if (g.districts.some((d, seat) => seat !== ME && d.doors)) {
        shut++;
        assert.equal(everything(otherSafes(g), party), everything(g, party), `зерно ${seed}, квартал ${g.quarter}`);
      }
      const seat = g.ask!.seat;
      const move = seat !== ME ? botMove(g, styles[seat - 1]!)
        : reply(g) ?? legalMoves(g).find((m) => m.kind === 'sign') ?? END;
      if (seat !== ME && move.kind === 'door') {
        doors++;
        if (g.districts[seat]!.safe < 3) {
          assert.equal(everything(act(g, HIDE), party), everything(act(g, EMPTY), party), 'сразу после двери');
        }
      }
      g = act(g, move);
    }
    // Год сдан — сейфы открыты, и разница видна.
    if (g.districts.some((d, i) => i !== ME && d.doors)) assert.notEqual(everything(otherSafes(g), party), everything(g, party));
  }
  assert.ok(shut > 300 && doors > 40, `кадров ${shut}, дверей ${doors}`);
});
