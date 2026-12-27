// Тексты дел: на каждую пару хватает, в партии не повторяются раньше времени, у каждого
// имени есть рисунок, а сама партия о текстах ничего не знает.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import type { BotStyle } from '../src/data/bots.ts';
import { CASES } from '../src/data/cases.ts';
import { HABIT_IDS } from '../src/data/habits.ts';
import { DEPARTURES } from '../src/data/report.ts';
import { RISK_TEXTS } from '../src/data/risk.ts';
import { CHIEFS } from '../src/data/tables.ts';
import { ME, mySealAsk } from '../src/party.ts';
import { act } from '../src/rules/game.ts';
import type { Bet, Case, Game } from '../src/rules/types.ts';
import { BEASTS, beastPicture, chiefPicture, kindOf } from '../src/ui/beasts.ts';
import { outcome, toMove } from '../src/ui/outcome.ts';
import { oddities } from '../src/ui/oddities.ts';
import { protocol } from '../src/ui/protocol.ts';
import { caseText, departure } from '../src/ui/words.ts';
import { playBots } from '../tools/series.ts';
import { installDom } from './dom.ts';
import { lay, paper, withDie } from './table.ts';

installDom();
const STYLES: BotStyle[] = ['paper', 'risk', 'trade', 'faker', 'mixed', 'careful'];
const PARTIES = Array.from({ length: 200 }, (_, i) => playBots(STYLES.slice(0, 2 + i % 5), i + 1));
const pair = (habits: readonly string[]): string => [...habits].sort().join();
const came = (g: Game): Case[] => g.log.flatMap((e) => (e.kind === 'dealt' || e.kind === 'drawn' ? [e.case] : []));

test('на каждую пару привычек — не меньше четырёх дел, строки короткие, имена и строки разные', () => {
  for (const [i, a] of HABIT_IDS.entries()) for (const b of HABIT_IDS.slice(i + 1)) {
    assert.ok(CASES.filter((c) => pair(c.habits) === pair([a, b])).length >= 4, `${a} и ${b}`);
  }
  assert.ok(CASES.length >= 60);
  assert.equal(new Set(CASES.map((c) => c.name)).size, CASES.length, 'имена-двойники');
  assert.equal(new Set(CASES.map((c) => c.text)).size, CASES.length, 'строки-двойники');
  for (const { name, text } of CASES) {
    assert.match(name, /^гр\. [А-ЯЁ][а-яё]+(-[А-ЯЁ][а-яё]+)?$/);
    assert.ok(name.length <= 24, name);
    assert.ok(text.length > 0 && text.length <= 60, `${text.length}: ${text}`);
  }
});

test('у каждого имени — свой зверь, каждый зверь кому-то нужен; у каждого начальника — лицо', () => {
  for (const { name } of CASES) assert.ok(kindOf(name), name);
  assert.deepEqual(new Set(CASES.map((c) => kindOf(c.name))), new Set(BEASTS));
  assert.ok(BEASTS.length >= 12);
  for (const name of CHIEFS) assert.equal(chiefPicture(name) !== null, name !== CHIEFS[ME], name);
  const g = PARTIES[0]!;
  assert.ok(beastPicture(g, came(g)[0]!));
});

test('200 партий: дело повторяется, только когда у пары показаны все', () => {
  let again = 0;
  for (const g of PARTIES) {
    const seen = new Map<string, string[]>();
    for (const c of came(g)) {
      const { name, habits } = caseText(g, c), key = pair(c.habits), all = CASES.filter((one) => pair(one.habits) === key).length;
      assert.equal(pair(habits), key);
      const shown = seen.get(key) ?? [];
      // Круг за кругом: в каждом — все дела пары по разу.
      assert.ok(!shown.slice(shown.length - shown.length % all).includes(name), name);
      if (shown.includes(name)) again++;
      seen.set(key, [...shown, name]);
    }
  }
  assert.ok(again > 0, 'ни одна пара не исчерпана: проверять нечего');
});

test('четыре партии подряд: в четвёртой ещё есть новое', () => {
  const fresh = (from: number): number => {
    const shown = PARTIES.slice(from, from + 4).map((g) => new Set(g.log.flatMap((e) => ((e.kind === 'dealt' || e.kind === 'drawn') && e.seat === ME ? [caseText(g, e.case).name] : []))));
    return [...shown[3]!].filter((name) => !shown.slice(0, 3).some((one) => one.has(name))).length;
  };
  const counts = Array.from({ length: 49 }, (_, i) => fresh(i * 4));
  assert.ok(counts.filter((n) => n > 0).length >= 45, counts.join());
});

test('имя дела не меняется до конца партии и после записи', () => {
  const g = PARTIES[3]!, saved = JSON.parse(JSON.stringify(g)) as Game;
  const early = { ...g, log: g.log.slice(0, Math.floor(g.log.length / 2)) };
  for (const c of came(early)) assert.equal(caseText(early, c).name, caseText(g, c).name);
  for (const c of came(g)) assert.equal(caseText(saved, c), caseText(g, c));
});

test('рассказов и отъездов — не меньше восьми; подряд один и тот же не выпадает', () => {
  const { force, meeting, raid } = RISK_TEXTS;
  for (const list of [force.done, force.failed, meeting.done, raid.done, DEPARTURES]) {
    assert.ok(list.length >= 8);
    assert.equal(new Set(list).size, list.length);
  }
  for (const g of PARTIES) {
    const last = new Map<number, string>();
    for (const e of g.log) if (e.kind === 'closed' && e.by === 'sign') {
      const words = departure(g, e.case.id);
      assert.notEqual(words, last.get(e.seat));
      last.set(e.seat, words);
    }
    const ends = oddities(g).flatMap((o) => (o.kind === 'case' ? [o.text.split(' В итоге ')[1]!] : []));
    ends.forEach((one, i) => { if (i) assert.notEqual(one, ends[i - 1]); });
  }

  const bets: Bet[] = [{ for: 'force', case: 1 }, { for: 'meeting', cases: [1] }, { for: 'raid', zone: 0 }];
  for (const bet of bets) for (const [die, all] of [[6, RISK_TEXTS[bet.for].done], [1, RISK_TEXTS[bet.for].failed]] as const) {
    const told: string[] = [];
    let log = lay(3).log;
    for (let i = 0; i < all.length; i++) {
      const g = { ...lay(3, (t) => { t.districts[ME]!.open = [paper(1, 1)]; }), log };
      const after = withDie(g, toMove(bet), die, (a) => mySealAsk(a) === null);
      told.push(outcome(g, after, bet).lines.find((line) => all.includes(line))!);
      log = after.log;
    }
    assert.equal(new Set(told).size, all.length, `${bet.for}, выпало ${die}`);
  }
});

test('протокол называет зверя по имени с карты и там, где дело не закрыто, и при самовывозе', () => {
  const g = lay(3, (t) => {
    t.districts[ME]!.open = [paper(1, 1)];
    t.log.push({ kind: 'dealt', case: paper(1, 1), seat: ME, zone: null });
  }), { name } = caseText(g, paper(1, 1));
  const words = (die: number, bet: Bet) => protocol(act(withDie(g, toMove(bet), die, (a) => mySealAsk(a) === null), { kind: 'end' })).flatMap((b) => b.lines).join('\n');
  assert.ok(words(1, { for: 'force', case: 1 }).includes(`${name} выиграл дело и остаётся`));
  assert.ok(words(6, { for: 'raid', zone: 0 }).includes(`дел закрыто — 1 (${name})`));
});

test('партия текстов не знает: правила и боты их не читают', () => {
  const rules = new URL('../src/rules/', import.meta.url);
  const files = [...fs.readdirSync(rules).map((f) => new URL(f, rules)), new URL('../src/party.ts', import.meta.url)];
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /from '[^']*(\/ui\/|data\/(cases|risk|report)\.ts)/, file.pathname);
  }
  // Другой текст — та же партия.
  const line = CASES[0]! as { name: string; text: string }, { name, text } = line;
  Object.assign(line, { name: 'гр. Другой', text: 'Другая строка.' });
  const again = playBots(STYLES.slice(0, 5), 4);
  Object.assign(line, { name, text });
  assert.deepEqual(again, PARTIES[3]);
});
