// Годовой отчёт: слагаемые, путь победителя, равенство и «Протокол нелепых дел».
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOTS, type BotStyle } from '../src/data/bots.ts';
import { ARTICLES } from '../src/data/report.ts';
import { ME } from '../src/party.ts';
import { act } from '../src/rules/game.ts';
import type { Game, LogEntry } from '../src/rules/types.ts';
import { account, myLine, ORDER, pathOf, ties } from '../src/ui/accounts.ts';
import { MOST, oddities, type Oddity } from '../src/ui/oddities.ts';
import { papers } from '../src/ui/papers.ts';
import { reportScreen } from '../src/ui/report.ts';
import { chief, count, place, signed } from '../src/ui/words.ts';
import { playBots } from '../tools/series.ts';
import { installDom, show } from './dom.ts';
import { END, lay } from './table.ts';

installDom();
const GAMES = 500;
const STYLES = Object.keys(BOTS) as BotStyle[];
const party = (seed: number): Game =>
  playBots(Array.from({ length: 2 + seed % 5 }, (_, i) => STYLES[(seed + i * 3) % STYLES.length]!), seed);

// Записи журнала с кварталом, в котором они сделаны.
function dated(g: Game): { e: LogEntry; quarter: number }[] {
  let quarter = 0;
  return g.log.map((e) => ({ e, quarter: e.kind === 'quarter' ? (quarter = e.quarter) : quarter }));
}

// Было ли такое в партии — по журналу, а не по тому, как собрана строка.
function happened(g: Game, o: Oddity): boolean {
  const now = dated(g).filter((x) => x.quarter === o.quarter).map((x) => x.e);
  const id = Number(o.text.match(/№ (\d+)/)?.[1] ?? -1);
  const mine = (kind: LogEntry['kind']) => now.filter((e) => e.kind === kind && 'seat' in e && e.seat === o.seat);
  const ever = (kind: LogEntry['kind']) => g.log.filter((e) => e.kind === kind && 'seat' in e && e.seat === o.seat);
  switch (o.kind) {
    case 'folder': {
      const written = mine('folder').length + mine('safe').filter((e) => e.kind === 'safe' && e.folder).length;
      const d = g.districts[o.seat]!;
      return written > 0 && (/Дошла/.test(o.text) ? d.folders + d.safe > 0
        : /Изъята/.test(o.text) ? ever('auditResult').some((e) => e.kind === 'auditResult' && e.lost > 0)
        : /Найдена/.test(o.text) && ever('safeOpened').some((e) => e.kind === 'safeOpened' && e.lost > 0));
    }
    case 'lost':
      return mine('court').some((e) => e.kind === 'court' && e.lost && e.case === id);
    case 'court':
      return mine('court').some((e) => e.kind === 'court' && !e.lost && e.case === id);
    case 'raidFailed':
      return mine('raidFailed').some((e) => e.kind === 'raidFailed' && e.seals === Number(o.text.match(/печатей — (\d)/)?.[1] ?? 0));
    case 'emptySafe':
      return mine('safeOpened').some((e) => e.kind === 'safeOpened' && e.lost === 0);
    case 'raid':
      return mine('closed').filter((e) => e.kind === 'closed' && e.by === 'raid').length === Number(o.text.match(/за раз — (\d+)/)![1]);
    case 'meeting':
      return mine('consequence').length > 0;
    case 'sent':
      return mine('sent').some((e) => e.kind === 'sent' && e.case === id && o.text.includes(place(e.to, g.players)));
    case 'case':
      return mine('closed').some((e) => e.kind === 'closed' && e.case.id === id && e.by !== 'move');
  }
}

test(`${GAMES} партий ботов: слагаемые каждого равны итогу, протокол — только о случившемся`, () => {
  const kinds = new Set<string>(), paths = new Set<string>();
  for (let seed = 1; seed <= GAMES; seed++) {
    const g = party(seed), what = `зерно ${seed}`;
    for (let seat = 0; seat < g.players; seat++) {
      const a = account(g, seat);
      assert.equal(ORDER.reduce((sum, x) => sum + a[x], 0), g.districts[seat]!.points, what);
      assert.ok(ORDER.every((x) => (x === 'failures' ? a[x] <= 0 : a[x] >= 0)), what);
      // Папки по журналу — те же, что в партии, и записи у одного участка не повторяются.
      const pile = papers(g).piles[seat]!, { folders, safe, doors } = g.districts[seat]!;
      assert.deepEqual([pile.report.length, pile.safe.length, pile.doors], [folders, safe, doors], what);
      const texts = papers(g).folders.filter((f) => f.seat === seat).map((f) => f.text);
      assert.equal(new Set(texts).size, texts.length, what);
    }
    paths.add(pathOf(account(g, g.result!.winner)));

    const odd = oddities(g);
    assert.ok(odd.length >= 3 && odd.length <= MOST, `${what}: строк ${odd.length}`);
    assert.equal(new Set(odd.map((o) => o.text)).size, odd.length, what);
    for (const o of odd) {
      kinds.add(o.kind);
      assert.ok(o.text.startsWith(place(o.seat, g.players)), o.text);
      assert.ok(happened(g, o), `${what}: ${o.text}`);
      assert.doesNotMatch(o.text, /undefined|NaN/);
    }
  }
  assert.equal(kinds.size, 9, `встретились не все виды записей: ${[...kinds].join()}`);
  for (const path of ['records', 'pennants', 'contracts', 'folders']) assert.ok(paths.has(path), `путь ${path} не победил ни разу`);
});

test('экран отчёта: у каждого все статьи, итог и открытый сейф; путь — по самой большой статье', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const g = party(seed), page = show(reportScreen(g, () => {}, () => {})), { winner } = g.result!;
    const best = account(g, winner), path = pathOf(best);
    for (const x of ORDER) if (x !== 'cases' && x !== 'failures') assert.ok(best[x] <= best[path] || path === 'cases');
    assert.ok(page.text('path').includes(`«${ARTICLES[path].path}»`));
    assert.ok(page.text('path').includes(signed(best[path])));
    for (let seat = 0; seat < g.players; seat++) {
      const { points, safe, doors } = g.districts[seat]!, a = account(g, seat);
      assert.ok(page.text('places').includes(`${chief(seat, g.players)} — ${place(seat, g.players)}Баллы ${count(points)}`));
      assert.ok(page.text('places').includes(ORDER.map((x) => `${ARTICLES[x].label} ${signed(a[x])}`).join('')));
      if (doors) assert.ok(page.text('places').includes(`папок в нём — ${safe}, дверь закрывали — ${doors}`));
    }
    assert.ok(page.text('myLine').length > 10);
  }
});

const final = (change: (g: Game) => void): Game => act(lay(3, (t) => {
  t.queue = [];
  t.quarter = t.rules.quarters;
  for (const d of t.districts) d.seals = 0;
  change(t);
}), END);
// Готовый счёт — записью в журнале, как его положили бы правила.
const give = (t: Game, seat: number, amount: number, why: 'pennant' | 'sign') => {
  t.districts[seat]!.points += amount;
  t.log.push({ kind: 'points', seat, amount, why });
};

test('чего не хватило мне — разрыв и статья, где отстал больше всего; победителю — чем оторвался', () => {
  const behind = final((t) => { give(t, 1, 16, 'pennant'); give(t, 1, 3, 'sign'); give(t, ME, 9, 'sign'); });
  assert.equal(myLine(behind), 'До первого места не хватило: 10 баллов. Больше всего отстали в статье «Вымпелы»: у вас 0, Крот — 16.');
  const ahead = final((t) => { give(t, ME, 16, 'pennant'); give(t, 1, 15, 'sign'); });
  assert.equal(myLine(ahead), 'Отрыв от второго места — 1 балл. Больше всего разницы — в статье «Вымпелы»: у вас 16, Крот — 0.');
});

test('равенство объяснено: убывшие, печати, жребий', () => {
  const g = final((t) => { t.districts[2]!.departed = 4; t.districts[1]!.departed = 3; });
  assert.deepEqual(ties(g), [
    'Сова и Крот, места 1 и 2: баллов поровну. Выше тот, у кого больше убывших: 4 против 3.',
    'Крот и Вы, места 2 и 3: баллов поровну. Выше тот, у кого больше убывших: 3 против 0.']);
  assert.match(myLine(final((t) => { t.districts[2]!.departed = 4; })), /наравне с первым местом: Сова/);
  const seals = final((t) => { t.districts.forEach((d, i) => { d.seals = i === 1 ? 4 : 3; }); });
  assert.match(ties(seals)[0]!, /^Крот и .+убывших тоже. Выше тот, у кого больше печатей: 4 против 3.$/);
  assert.match(ties(final(() => {}))[0]!, /Решил жребий/);
});
