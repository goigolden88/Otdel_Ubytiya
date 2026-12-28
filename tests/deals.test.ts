// Договоры человека с соседями: что обещает окно, просьбы ботов и ответы на них.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BotStyle } from '../src/data/bots.ts';
import type { Players } from '../src/data/tables.ts';
import { answerNeighbour, ME, myConsentAsk, playOn, playToMe, restoreParty, type Party } from '../src/party.ts';
import { paysFee } from '../src/rules/bots.ts';
import { act } from '../src/rules/game.ts';
import { legalMoves } from '../src/rules/moves.ts';
import type { Game } from '../src/rules/types.ts';
import { moveOffers, moveTerms, sendOffers } from '../src/ui/offers.ts';
import { outcome, toMove } from '../src/ui/outcome.ts';
import { protocol } from '../src/ui/protocol.ts';
import { END, lay, LOOSE, paper, playToTurn, STRICT, withDie } from './table.ts';

const words = (g: Game): string => protocol(g).flatMap((b) => b.lines).join('\n');

// ── Прошу я ──

const party = (players: Players, change: (g: Game) => void = () => {}): Party => ({
  styles: Array.from({ length: players - 1 }, (): BotStyle => 'paper'),
  game: lay(players, (g) => {
    g.districts[ME]!.open = [paper(1, 2), paper(2, 3)];
    g.zones[0] = [paper(3, 1)];
    g.districts[1]!.bans = [...LOOSE];
    change(g);
  }),
});
const offer = (p: Party, id: number, to: number) => {
  const { game } = p;
  const c = [...game.districts[ME]!.open, ...game.zones.flat()].find((x) => x.id === id)!;
  return moveOffers(p, c).find((o) => o.to === to)!;
};

test('соседей в окне всегда двое, недоступный — с причиной', () => {
  const p = party(4);
  assert.deepEqual(moveOffers(p, paper(1, 2)).map((o) => o.to), [1, 3]);
  assert.deepEqual([offer(p, 1, 1).why, offer(p, 1, 1).fee, offer(p, 1, 1).here], [null, false, 'Там законен']);
  assert.match(offer(p, 1, 1).lines.join(), /^Примет: участку \+1 балл$/);
  assert.equal(offer(p, 1, 3).why, 'зверь и там «лишний»');
  assert.equal(offer(p, 1, 3).here, 'Там «лишний»: хвост');
  assert.equal(offer(party(4, (g) => { g.districts[1]!.hosted = 1; }), 1, 1).why, 'в этом квартале уже принял');
  const vetoed = party(4, (g) => { g.districts[ME]!.veto = { move: 1 }; });
  assert.deepEqual(moveOffers(vetoed, paper(1, 2)).map((o) => o.why), ['вето суда', 'вето суда']);
});

test('цена названа до просьбы, и сосед-бот берёт именно её', () => {
  const rich = (n: number) => (g: Game) => { g.districts[ME]!.contracts = n; };
  for (const change of [rich(0), rich(2), rich(3), rich(5)]) {
    for (const id of [1, 2, 3]) {
      const p = party(4, change), { fee, why } = offer(p, id, 1);
      assert.equal(why, null);
      const c = [...p.game.districts[ME]!.open, ...p.game.zones.flat()].find((x) => x.id === id)!;
      const { now, contract, later } = moveTerms(p.game, ME, c);
      const after = playOn(act(p.game, { kind: 'move', case: id, to: 1 }), p.styles);
      assert.equal(after.ask?.kind, 'turn');
      const [me, host] = [after.districts[ME]!, after.districts[1]!];
      assert.deepEqual([me.points, me.contracts, me.seals], [now, contract, fee ? 1 : 2]);
      assert.deepEqual([host.points, host.seals], [1, fee ? 3 : 2]);
      const ladder = after.rules.ladders.contracts;
      assert.equal(later, ladder[Math.min(contract, ladder.length) - 1]);
    }
  }
  assert.match(offer(party(4), 2, 1).lines[0]!, /за печать: дело толстое/);
  assert.match(offer(party(4, rich(3)), 1, 1).lines[0]!, /за печать: у вас уже 3 договора/);
});

test('печати нет — нет и просьбы: у бота за толстое дело и у «Смежника»', () => {
  const poor = (g: Game) => { g.districts[ME]!.seals = 0; g.districts[2]!.bans = [...LOOSE]; };
  assert.equal(offer(party(4, poor), 2, 1).why, 'нужна печать, а её нет');
  assert.equal(offer(party(4, poor), 1, 1).why, null);
  assert.equal(offer(party(2, poor), 1, 2).why, 'нужна печать, а её нет');
  assert.match(offer(party(2, poor), 1, 2).lines[0]!, /автомат/);
  const p = party(2, (g) => { g.districts[2]!.bans = [...LOOSE]; });
  assert.deepEqual([offer(p, 1, 2).why, offer(p, 1, 2).fee], [null, true]);
});

test('сосед-человек: цену заранее не знает никто', () => {
  const p = { ...party(4), styles: [] };
  const { lines, fee, why } = offer(p, 2, 1);
  assert.match(lines[0]!, /Может попросить печать/);
  assert.deepEqual([fee, why], [false, null]);
});

test('переслать: только туда, где зверь «лишний», и чем это мешает', () => {
  const g = party(4, (t) => Object.assign(t.districts[3]!, { streak: 3, open: [paper(9, 1)] })).game;
  const [left, right] = sendOffers(g, paper(3, 1));
  assert.equal(left!.why, 'у соседа этот зверь законен');
  assert.equal(right!.why, null);
  assert.match(right!.lines.join('\n'), /Открытых дел там станет 2.*−1 балл\nВымпелов подряд — 3: серия прервётся/);
  const calm = sendOffers(party(4).game, paper(3, 1))[1]!;
  assert.match(calm.lines.join('\n'), /станет 1.*\nВымпелу это не мешает/);
});

// ── Просят меня ──

// Ход бота-торговца: единственный выгодный ему сосед — человек.
function asked(change: (g: Game) => void = () => {}, style: BotStyle = 'trade', thickness = 2): Party {
  const styles: BotStyle[] = [style, 'paper'];
  const g = lay(3, (t) => {
    t.districts[ME]!.bans = [...LOOSE];
    t.districts[2]!.bans = [...STRICT];
    change(t);
  });
  // Дело кладём уже в его ход: новые карты ничего не меняют.
  const his = structuredClone(act(g, END));
  Object.assign(his.districts[1]!, { open: [paper(1, thickness)], bans: [...STRICT] });
  his.zones = his.zones.map(() => []);
  his.words = ['honest', 'honest', 'never']; // как у любой партии с экрана: без нрава запись его допишет
  const game = act(his, { kind: 'move', case: 1, to: ME });
  assert.deepEqual(myConsentAsk(game), { from: 1, case: 1 });
  return { game, styles };
}

test('просьба ждёт человека: за него не отвечают, после записи — та же', () => {
  const p = asked();
  assert.equal(playOn(p.game, p.styles), p.game);
  assert.equal(playToMe(p.game, p.styles), p.game);
  const again = restoreParty(JSON.parse(JSON.stringify(p)))!;
  assert.deepEqual(again, p);
  for (const answer of ['accept', 'fee', 'refuse'] as const) {
    assert.deepEqual(answerNeighbour(again, answer), answerNeighbour(p, answer));
  }
});

test('«Принять» и «Принять за печать»: балл, жилец, договор соседу — и печать', () => {
  const p = asked();
  const [seals, his] = [p.game.districts[ME]!.seals, p.game.districts[1]!.seals];
  const free = answerNeighbour(p, 'accept'), paid = answerNeighbour(p, 'fee');
  for (const [g, fee] of [[free, 0], [paid, 1]] as const) {
    const [me, asker] = [g.districts[ME]!, g.districts[1]!];
    assert.deepEqual([me.points, me.seals, asker.seals, asker.contracts, g.turn!.actions], [1, seals + fee, his - fee, 1, 2]);
    assert.ok(me.residents.some((c) => c.id === 1));
    assert.equal(playToTurn(g, p.styles).ask?.kind, 'turn');
  }
  assert.match(words(playToTurn(paid, p.styles)), /переселение за печать: .+ — участок «Опушка» \(вы\)/);
});

test('отказ и сорвавшееся «за печать»: действие и печати на месте, сосед в этот ход больше не просит', () => {
  const broke = (t: Game) => { t.districts[1]!.seals = 0; };
  for (const [p, answer, line] of [
    [asked(), 'refuse', /переселение: .+, отказ — Вы/],
    [asked(broke), 'fee', /участок «Опушка» \(вы\) просит печать — отказ, сделки нет/],
  ] as const) {
    const before = p.game, after = answerNeighbour(p, answer);
    assert.deepEqual(after.turn, { ...before.turn!, refused: true });
    assert.deepEqual(after.districts, before.districts);
    assert.ok(!legalMoves(after).some((m) => m.kind === 'move'));
    const next = playOn(after, p.styles);
    assert.equal(next.log.slice(after.log.length).filter((e) => e.kind === 'asked' && e.seat === 1).length, 0);
    assert.ok(next.log.slice(after.log.length).some((e) => e.kind === 'signed' && e.seat === 1), 'сосед ходит дальше иначе');
    assert.match(words(playToTurn(next, p.styles)), line);
  }
});

test('печать бот даёт, пока сделка с ней лучше другого хода', () => {
  assert.equal(paysFee(asked().game, 'trade'), true);
  assert.equal(paysFee(asked((t) => { t.districts[1]!.seals = 0; }).game, 'trade'), false);
  // Тонкое дело смешанный бот подпишет сам: +2 вместо +1 и договора за печать.
  assert.equal(paysFee(asked(() => {}, 'mixed', 1).game, 'mixed'), false);
});

test('просьба в последнем квартале: любой ответ — и партия доходит до отчёта', () => {
  for (const answer of ['accept', 'fee', 'refuse'] as const) {
    const p = asked((t) => { t.quarter = t.rules.quarters; });
    let g = playToTurn(answerNeighbour(p, answer), p.styles);
    while (!g.result) g = playToTurn(act(g, END), p.styles);
    assert.equal(g.districts[1]!.contracts, answer === 'refuse' ? 0 : 1);
    assert.equal(g.log.some((e) => e.kind === 'points' && e.seat === 1 && e.why === 'contracts'), answer !== 'refuse');
  }
});

// ── Самовывоз ──

test('чемодан — только у убывших: у личного плана и юбилея его нет', () => {
  const g = party(3, (t) => {
    Object.assign(t.districts[ME]!, { plan: 'tail', planDone: 1 });
    t.rules = { ...t.rules, events: [{ kind: 'calm', event: 'jubilee', count: 1 }] };
    t.event = 0;
  }).game;
  const raid = { for: 'raid', zone: 0 } as const;
  const { terms, gone } = outcome(g, withDie(g, toMove(raid), 6), raid);
  assert.equal(terms.filter((t) => t.beast).length, gone.size);
  assert.deepEqual(new Set(terms.filter((t) => !t.beast).map((t) => t.label)), new Set(['Личный план', 'Юбилей архива']));
});
