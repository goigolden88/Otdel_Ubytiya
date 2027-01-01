// Числа игры и числа расчёта — одни и те же: иначе сверка долей побед с эталоном
// ничего не значит. Эталон пересчитывает npm run etalon.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  BACKDATE_SPARE, BLUFF, BOTS, BRAND_PRICE, CERTIFICATE_HIT, DOUBT, FEAR, HONOR, LIARS, NOTE_GIFT, NOTE_PRICE, ORDER_KEEP, SUIT_FEAR, type BotStyle,
} from '../src/data/bots.ts';
import { CONSEQUENCES, COURT } from '../src/data/court.ts';
import { EVENTS } from '../src/data/events.ts';
import { HABIT_IDS } from '../src/data/habits.ts';
import { LADDERS, NUMBERS as N } from '../src/data/numbers.ts';
import { OPTIONS } from '../src/data/options.ts';
import { ORDERS } from '../src/data/orders.ts';
import { PENALTIES } from '../src/data/penalty.ts';
import { TABLES, type Players } from '../src/data/tables.ts';
import { createParty } from '../src/party.ts';
import { ladderTotal, stepGain } from '../src/rules/ladder.ts';
import { SIM_ORDERS } from '../tools/series.ts';

const etalon = JSON.parse(fs.readFileSync(new URL('../tools/etalon.json', import.meta.url), 'utf8'));
const cards = JSON.parse(fs.readFileSync(new URL('../tools/etalon-karty.json', import.meta.url), 'utf8'));
const E = etalon.rules, C = cards.rules;

test('числа правил совпадают с расчётом', () => {
  const pairs: [string, unknown, unknown][] = [
    ['запретов', N.bansPerDistrict, E.bans], ['дел за ход', N.casesPerTurn, E.cards],
    ['доля зон', N.zoneShare, E.zone_share], ['мест в зоне', N.zoneCapacity, E.zone_cap],
    ['дел на старте', N.startCases, E.start], ['толщина', [...N.thicknessDraw], E.thick],
    ['баллы', Object.values(N.caseValue), Object.values(E.val)],
    ['действий', N.actionsPerTurn, E.ap], ['печать на старте', N.startSeals, E.seal0],
    ['печать в квартал', N.sealsPerQuarter, E.seal_inc], ['предел печатей', N.maxSeals, E.seal_cap],
    ['успех', N.successFrom, E.need], ['печатей на бросок', N.sealsPerRoll, E.max_seals],
    ['выезд', N.forceBonus, E.force_plus], ['суд', N.courtFee, E.court_fee],
    ['вето', N.vetoQuarters, E.veto], ['вето, когда зверь выиграл', N.vetoQuartersLost, E.veto_lost],
    ['собрание', N.meetingFrom, E.meet_need], ['последствие', N.consequenceFee, E.cons_fee],
    ['комиссия', N.consequenceBigFee, E.cons_fee2], ['повестка', N.consequenceActions, E.cons_ap],
    ['самовывоз', N.raidFrom, E.raid_need], ['действий на самовывоз', N.raidActions, E.raid_ap],
    ['подписей к самовывозу', N.raidSigns, E.raid_signs], ['самовывоз провален', N.raidFee, E.raid_fee],
    ['дело самовывозом', N.raidCaseGain, E.raid_val], ['толстое самовывозом', N.raidThickGain, E.raid_thick],
    ['стул начальника', N.raidFewerActions, E.raid_cut],
    ['печать по событию', N.eventSeals, E.ev_seal], ['совещание', N.eventFewerActions, E.ev_cut], ['юбилей', N.jubileeGain, E.jub],
    ['дел собрания', N.meetingCases, E.meet_max], ['толщина для собрания', N.meetingMaxThickness, E.meet_thick],
    ['переселение', N.moveCut, E.move_cut], ['не меньше', N.moveMinimum, E.move_val],
    ['хозяину', N.hostGain, E.host_gain], ['приём в квартал', N.hostPerQuarter, E.host_cap],
    ['проверка', N.auditFrom, E.aud], ['поймали', N.auditFee, E.found_fee], ['кляуза', N.complaintGain, E.hunter],
    ['кляуза мимо', N.complaintFee, E.hunter_fee], ['чистая 6', N.auditSure, E.aud_sure],
    ['действий на сейф', N.safeActions, E.safe_ap], ['мест в сейфе', N.safeCapacity, E.safe_cap],
    ['жалоба на сейф', N.safeFrom, E.safe_need], ['папка из сейфа', N.safeFee, E.safe_fee],
    ['папка из сейфа — жалобщику', N.safeGain, E.safe_gain], ['сейф пуст', N.safeSorry, E.sorry],
    ['печатей в отчёт', N.sealsCounted, E.end_seals],
    ['толще не бывает', N.maxThickness, Math.max(...Object.keys(E.val).map(Number))],
    ['план', N.planCases, E.plan_need], ['за план', N.planGain, E.plan_bonus],
    ['дел для вымпела', N.openCasesForPennant, E.slack], ['открытое дело', N.openCaseFee, E.left],
    ['вымпелы', [...LADDERS.pennants], E.pen_step], ['договоры', [...LADDERS.contracts], E.move_step],
    ['приписки', [...LADDERS.folders], E.step],
    ['пустая дверь у ботов', BLUFF, E.k_bluff], ['…и у чужих, по их мнению', DOUBT, E.k_doubt], ['осторожность ботов', FEAR, E.k_loss],
    ['особых за ход', OPTIONS.specialsPerTurn, E.special],
  ];
  for (const [what, game, sim] of pairs) assert.deepEqual(game, sim, what);
  for (const [players, table] of Object.entries(TABLES)) {
    assert.equal(table.quarters, E.quarters[players], `кварталов на ${players}`);
    assert.equal(table.zones.length, E.zones[players], `зон на ${players}`);
    assert.equal(table.smezhnik, players in E.auto, `«Смежник» на ${players}`);
  }
});

test('колоды: 14 спокойных и 10 рисковых событий, суд и последствия — как в расчёте', () => {
  const names: Record<string, string> = {
    redaction: 'redaction', revision: 'revision', seals: 'blank', arrivals: 'plan_up',
    quiet: 'quiet', short: 'short', amnesty: 'amnesty', jubilee: 'jubilee',
  };
  const cards = Object.fromEntries(EVENTS.map((c) =>
    [c.kind === 'calm' ? names[c.event] : `('r', ${c.gain}, ${c.loss})`, c.count]));
  assert.deepEqual(cards, etalon.events);
  const sum = (kind: string) => EVENTS.filter((c) => c.kind === kind).reduce((s, c) => s + c.count, 0);
  assert.deepEqual([sum('calm'), sum('risk')], [14, 10]);

  const count = Object.fromEntries(CONSEQUENCES.map((c) => [c.kind, c.count]));
  assert.deepEqual(count, {
    fee1: etalon.consequences.m1, fee2: etalon.consequences.m2, seal: etalon.consequences.seal,
    thicker: etalon.consequences.thick, action: etalon.consequences.ap,
    neighbour: etalon.consequences.neigh, nothing: etalon.consequences.ok,
  });
  assert.equal(COURT.length, etalon.court.length);
  assert.equal(HABIT_IDS.length, 6);
});

test('расписка: ключ, семь чисел, клеймо и колода «Взыскание» — как в расчёте', () => {
  assert.deepEqual([OPTIONS.notes, true], [E.notes, E.brand], 'расписки и клеймо есть и в игре, и в расчёте');
  assert.deepEqual(
    [N.noteCut, N.suitFee, N.suitGain, N.suitLastFee, N.penaltyFee, N.penaltyGain, N.penaltyVetoQuarters],
    [E.iou_cut, E.debt_fee, E.debt_gain, E.debt_last, E.card_fee, E.card_gain, E.card_veto]);
  const names = { seal: 'seal', freeze: 'force', bonus: 'bonus' };
  assert.deepEqual(PENALTIES.flatMap(({ kind, count }) => Array<string>(count).fill(names[kind])), etalon.penalty);
  assert.deepEqual([NOTE_PRICE, NOTE_GIFT, BRAND_PRICE, SUIT_FEAR], [E.k_price, E.k_give, E.k_brand, E.k_sly], 'во что боты ценят слово');
  // Нрава стилей и доли тех, кто не платит, в эталоне нет — только в самом расчёте.
  const sim = fs.readFileSync(new URL('../tools/sim.py', import.meta.url), 'utf8');
  assert.equal(LIARS, Number(/^LIARS=([\d.]+)/m.exec(sim)![1]));
  const honor = Object.fromEntries([.../^HONOR=dict\((.*?)\)/m.exec(sim)![1]!.matchAll(/(\w+)='(\w+)'/g)].map(([, style, word]) => [style, word]));
  for (const [style, word] of Object.entries(HONOR)) assert.equal(word, honor[style] ?? 'gain', style);
});

test('приказы: десять чисел, колода и цена карт у ботов — как во втором эталоне; прочие правила у эталонов одни', () => {
  const { orders, ...rest } = E, { orders: on, ...same } = C;
  assert.deepEqual([orders, on], [false, true], 'первый — без приказов, второй — с ними, что бы ни стояло в OPTIONS.cards');
  assert.deepEqual(same, rest);
  assert.deepEqual(
    [N.handLimit, N.boardSize, [...N.orderQuarters], N.backdateFee, N.tripSigns, N.certificateSigns, N.voidSeals, N.candyCut, N.candySeals, N.seizeSeals],
    [C.order_hand, C.order_row, C.order_quarters, C.back_fee, C.trip_signs, C.check_signs, C.void_seals, C.candy_cut, C.candy_seals, C.seize_seals]);
  const named = (value: (card: (typeof ORDERS)[number]) => number) => Object.fromEntries(ORDERS.map((card) => [SIM_ORDERS[card.kind], value(card)]));
  assert.deepEqual(named(({ count }) => count), cards.order_deck);
  for (const style of Object.keys(BOTS) as BotStyle[]) assert.deepEqual(named(({ kind }) => BOTS[style].orders[kind]), cards.order_worth[style] ?? cards.order_worth.mixed, style);
  assert.deepEqual([ORDER_KEEP, BACKDATE_SPARE, CERTIFICATE_HIT], [C.k_keep, C.k_back, C.k_hit]);
});

test('новая партия — с приказами: на каждом столе роздана их колода', () => {
  assert.equal(OPTIONS.cards, true);
  for (const players of Object.keys(TABLES).map(Number) as Players[]) {
    const { inbox, board, rules } = createParty(players, 1).game;
    assert.ok(rules.options.cards && inbox.length + board.length === ORDERS.filter(({ duel }) => duel || players > 2).reduce((sum, { count }) => sum + count, 0), `участков ${players}`);
  }
});

test('лестница: с нуля по ступеням, дальше последней — столько же', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map((i) => stepGain(LADDERS.folders, i)), [2, 6, 13, 15, 15, 15]);
  assert.equal(ladderTotal(LADDERS.contracts, 0), 0);
  assert.equal(ladderTotal(LADDERS.pennants, 6), 0 + 3 + 5 + 7 + 8 + 8);
});
