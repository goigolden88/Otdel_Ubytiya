// Свойства мест (data/places.ts): без ключа игра прежняя, с ключом — правило каждого места.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OPTIONS } from '../src/data/options.ts';
import { AIRFIELD, GLADE, MARKET, PLACE_RULES, SANATORIUM, STATION, type PlaceSet } from '../src/data/places.ts';
import { TABLES, type Players } from '../src/data/tables.ts';
import { createParty, restoreParty } from '../src/party.ts';
import { botMove } from '../src/rules/bots.ts';
import { act, newGame, rollBonus } from '../src/rules/game.ts';
import { legalMoves, whyNot } from '../src/rules/moves.ts';
import { signsToGo } from '../src/rules/state.ts';
import type { Case, Game } from '../src/rules/types.ts';

const SETS = Object.keys(PLACE_RULES) as PlaceSet[];
const party = (places: PlaceSet | null, players: Players = 6, seed = 5): Game => newGame({ players, seed, options: { places } });

// Первый ход партии, где в этом месте лежат только названные дела.
function withCases(places: PlaceSet | null, zone: number, cases: Case[], players: Players = 6): Game {
  let g = party(places, players);
  while (g.ask && g.ask.kind !== 'turn') g = act(g, botMove(g, 'mixed'));
  return { ...g, event: null, zones: g.zones.map((z, i) => (i === zone ? cases : z)) };
}
const paper = (id: number, thickness: number, signs: number, more: Partial<Case> = {}): Case => ({ id, habits: ['tail', 'sleep'] as unknown as Case['habits'], thickness, signs, ...more });
const me = (g: Game) => g.districts[g.turn!.seat]!;

test('по умолчанию свойств нет, а у каждого набора по строке на каждое место', () => {
  assert.equal(OPTIONS.places, null);
  for (const set of SETS) {
    assert.equal(PLACE_RULES[set].length, TABLES[6].zones.length);
    for (const line of PLACE_RULES[set]) assert.ok(line.length <= 70, line);
  }
});

test('с любым набором партия доигрывается, а ходы из списка допустимы', () => {
  for (const set of SETS) for (const players of [2, 4, 6] as const) for (let seed = 1; seed <= 4; seed++) {
    let g = party(set, players, seed);
    for (let i = 0; g.ask; i++) {
      if (i % 5 === 0) for (const move of legalMoves(g)) assert.equal(whyNot(g, move), null, JSON.stringify(move));
      g = act(g, botMove(g, 'mixed'));
    }
    assert.ok(g.result);
    g.districts.forEach((d, seat) => assert.equal(d.points, g.log.reduce((sum, e) => sum + (e.kind === 'points' && e.seat === seat ? e.amount : 0), 0)));
    assert.ok(g.log.some((e) => e.kind === 'place') || set === 'customs');
  }
});

test('партия, записанная до свойств, открывается и доигрывается без них', () => {
  const now = JSON.parse(JSON.stringify(createParty(4, 3)));
  delete now.game.rules.options.places;
  const back = restoreParty(now)!;
  assert.ok(back);
  let g = back.game;
  while (g.ask) g = act(g, botMove(g, 'mixed'));
  assert.ok(!g.log.some((e) => e.kind === 'place'));
});

test('«Гостинцы»: печать, балл, личный план, действие и приказ', () => {
  const closing = (zone: number) => {
    const g = withCases('gifts', zone, [paper(1, 1, 0)]);
    return [g, act(g, { kind: 'sign', case: 1 })] as const;
  };
  let [was, now] = closing(STATION);
  assert.equal(me(now).seals, me(was).seals + 1);
  [was, now] = closing(GLADE);
  assert.equal(now.log.filter((e) => e.kind === 'points' && e.why === 'place').length, 1);
  [was, now] = closing(SANATORIUM);
  assert.equal(me(now).planDone, 1, 'привычки не из плана, а зачтено');
  [was, now] = closing(MARKET);
  assert.equal(now.turn!.actions, was.turn!.actions);
  [was, now] = closing(AIRFIELD);
  assert.equal(me(now).hand.length, me(was).hand.length + 1);
});

test('«Свои порядки»: выезд, переселение, похудевшее дело, собрание и дальний рейс', () => {
  const force = (set: PlaceSet | null) => rollBonus(withCases(set, STATION, [paper(1, 2, 1)]), 0, { for: 'force', case: 1 });
  assert.equal(force('customs'), force(null) + 1);
  const thick = (set: PlaceSet | null) => whyNot(withCases(set, MARKET, [paper(1, 3, 0)]), { kind: 'meeting', cases: [1] });
  assert.equal(thick('customs'), null);
  assert.match(thick(null)!, /толстое/);
  // В Санатории толстому хватает двух подписей, и цена та же.
  const entered = party('customs', 6, 1).zones[SANATORIUM]!.concat(...Array.from({ length: 30 }, (_, i) => party('customs', 6, i + 2).zones[SANATORIUM]!));
  for (const c of entered) assert.equal(signsToGo(c), Math.min(2, c.thickness));
  assert.ok(entered.some((c) => c.slim));
  // Переселение: участок, у которого зверь законен, через весь стол.
  const habits = (bans: readonly string[]) => (['a', 'b'] as unknown as Case['habits']).map((h) => `${h}${bans.length}`) as unknown as Case['habits'];
  const move = (set: PlaceSet | null, zone: number, to: number) => {
    const g = withCases(set, zone, [paper(1, 3, 0, { habits: habits([]) })]);
    return [g, whyNot(g, { kind: 'move', case: 1, to })] as const;
  };
  assert.equal(move('customs', AIRFIELD, 3)[1], null);
  assert.equal(move(null, AIRFIELD, 3)[1], 'это не сосед');
  assert.equal(move('customs', GLADE, 3)[1], 'это не сосед');
  const paid = (set: PlaceSet | null) => {
    const g = act(act(move(set, GLADE, 1)[0], { kind: 'move', case: 1, to: 1 }), { kind: 'consent', answer: 'accept' });
    return g.log.flatMap((e) => (e.kind === 'points' && e.why === 'move' ? [e.amount] : []))[0];
  };
  assert.equal(paid(null), 3);
  assert.equal(paid('customs'), 5);
});

test('«Живут сами»: поезд, грибы, процедуры, цены и рейс к лидеру', () => {
  // До начала второго квартала — и сразу после него.
  let g = party('alive'), was = g;
  while (g.quarter < 2) {
    was = g;
    g = act(g, botMove(g, 'paper'));
  }
  const happened = g.log.filter((e) => e.kind === 'place'), of = (zone: number) => happened.find((e) => e.zone === zone);
  const before = was.zones;
  assert.deepEqual(of(STATION)?.cases ?? [], of(STATION) ? before[STATION]!.map(({ id }) => id) : []);
  if (before[STATION]!.length) assert.ok(of(STATION), 'чётный квартал — поезд');
  if (before[GLADE]!.length < 2) assert.equal(of(GLADE)!.cases.length, 1);
  for (const c of g.zones[MARKET]!) if (before[MARKET]!.some(({ id }) => id === c.id)) assert.equal(c.dearer, 1);
  for (const c of g.zones[SANATORIUM]!) assert.ok(signsToGo(c) >= 1, 'последнюю подпись ставят люди');
  const flight = of(AIRFIELD);
  if (before[AIRFIELD]!.length) {
    const most = Math.max(...was.districts.map((d) => d.points));
    assert.ok(was.districts[flight!.seat!]!.points >= most - 20 && flight!.cases.length === 1);
  }
});
