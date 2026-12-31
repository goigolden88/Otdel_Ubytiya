// Договоры человека с соседями: что обещает окно, просьбы ботов и ответы на них.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BotStyle, Word } from '../src/data/bots.ts';
import type { Habit } from '../src/data/habits.ts';
import { CHIEFS, type Players } from '../src/data/tables.ts';
import {
  answerNeighbour, createParty, isMyTurn, ME, myConsentAsk, playOn, playToMe, restoreParty, waitsForMe, type Party,
} from '../src/party.ts';
import { paysFee } from '../src/rules/bots.ts';
import { act } from '../src/rules/game.ts';
import { legalMoves } from '../src/rules/moves.ts';
import type { Game, LogEntry } from '../src/rules/types.ts';
import { gameScreen, type FieldDoes } from '../src/ui/game.ts';
import { conditions, moveOffers, moveTerms, neighbourWord, sendOffers, type Offer } from '../src/ui/offers.ts';
import { outcome, toMove } from '../src/ui/outcome.ts';
import { protocol } from '../src/ui/protocol.ts';
import { tipWords } from '../src/ui/map-words.ts';
import { installDom, show } from './dom.ts';
import { END, lay, LOOSE, paper, PLAIN, playToTurn, reply, STRICT, withDie } from './table.ts';

installDom();

const words = (g: Game): string => protocol(g).flatMap((b) => b.lines).join('\n');

// ── Прошу я ──

// Партия без расписок: договор, каким его доигрывают начатые до них. С расписками — ниже.
const party = (players: Players, change: (g: Game) => void = () => {}): Party => ({
  styles: Array.from({ length: players - 1 }, (): BotStyle => 'paper'),
  game: lay(players, (g) => {
    g.districts[ME]!.open = [paper(1, 2), paper(2, 3)];
    g.zones[0] = [paper(3, 1)];
    g.districts[1]!.bans = [...LOOSE];
    change(g);
  }, PLAIN),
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
  }, PLAIN);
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

// ── Под расписку: прошу я ──

const NOISY: [Habit, Habit] = ['whistle', 'stock']; // «лишний» там, где запреты LOOSE
// Тот же стол, но с расписками, и у соседа слева открыто дело: подписывать у него есть что.
const noted = (change: (g: Game) => void = () => {}, players: Players = 4): Party => ({
  styles: Array.from({ length: players - 1 }, (): BotStyle => 'paper'), read: 1,
  game: lay(players, (g) => {
    g.districts[ME]!.open = [paper(1, 2), paper(2, 3)];
    Object.assign(g.districts[1]!, { bans: [...LOOSE], open: [paper(10, 2, 0, NOISY)] });
    change(g);
  }),
});
const said = (o: Offer) => conditions(o).map(({ label, gain, why }) => [label, gain, why]);
const does: FieldDoes = { moved() {}, title() {}, protocol() {}, rules() {}, report() {}, ask() {}, answered() {} };
const field = (p: Party) => show(gameScreen(p, does));

test('два условия: у каждого — свои баллы, вместе с личным планом', () => {
  assert.deepEqual(said(offer(noted(), 1, 1)), [['Как обычно', 1, null], ['Под расписку', 3, null]]);
  assert.deepEqual(said(offer(noted(), 2, 1)), [['За печать', 3, null], ['Под расписку', 5, null]]);
  const planned = noted((g) => { Object.assign(g.districts[ME]!, { plan: 'tail', planDone: 1 }); });
  assert.deepEqual(said(offer(planned, 2, 1)), [['За печать', 6, null], ['Под расписку', 8, null]]);
});

test('одного условия нет — у него причина, у каждой беды своя; другое остаётся', () => {
  const mine = (change: (g: Game) => void) => said(offer(noted(change), 2, 1));
  for (const [change, why] of [
    [(g) => { g.districts[1]!.open = []; }, 'у соседа нет открытых дел'],
    [(g) => { g.districts[ME]!.owes = { to: 2, quarter: 2 }; }, 'вы ещё должны: Сова'],
    [(g) => { g.districts[ME]!.branded = true; }, 'вам не верят: клеймо'],
    [(g) => { g.quarter = g.rules.quarters; }, 'последний квартал'],
  ] as [(g: Game) => void, string][]) assert.deepEqual(mine(change), [['За печать', 3, null], ['Под расписку', 5, why]]);
  const poor = noted((g) => { g.districts[ME]!.seals = 0; });
  assert.deepEqual(said(offer(poor, 2, 1)), [['За печать', 3, 'нет печати'], ['Под расписку', 5, null]]);
  assert.equal(offer(poor, 2, 1).why, null, 'сосед доступен');
  assert.match(offer(poor, 2, 1).lines.join(), /^Возьмёт расписку вместо печати; участку \+1 балл$/);
  // Нельзя ни то ни другое: общая помеха одна на оба, а без печати и с долгом у каждого своя.
  for (const [, , why] of said(offer(noted(), 1, 3))) assert.equal(why, 'зверь и там «лишний»');
  const stuck = offer(noted((g) => { Object.assign(g.districts[ME]!, { seals: 0, branded: true }); }), 2, 1);
  assert.deepEqual([stuck.why, ...said(stuck).map(([, , why]) => why)], ['нужна печать, а её нет', 'нет печати', 'вам не верят: клеймо']);
  // С клеймом печать просят и за тонкое дело — и сказано за что.
  assert.match(offer(noted((g) => { g.districts[ME]!.branded = true; }), 1, 1).lines.join(), /^Примет за печать: на вас клеймо;/);
});

test('условие одно — как без расписок: «Смежник», партия без ключа; даром — сразу, без вопроса', () => {
  const duel = noted((g) => { g.districts[2]!.bans = [...LOOSE]; }, 2);
  assert.deepEqual(said(offer(duel, 1, 2)), []);
  assert.deepEqual(said(offer(party(4), 1, 1)), []);
  const { game } = noted((g) => { g.districts[1]!.open = []; }), p: Party = { game, styles: ['paper', 'paper', 'paper'], read: 1 }, page = field(p);
  page.press('piece-1');
  page.press('go-move-1');
  assert.ok(!page.has('asked'));
  assert.equal(p.game.districts[1]!.residents[0]!.id, 1);
});

test('расписку дают только её кнопкой: жетон спрашивает, на листе и в окне — оба условия и причины', () => {
  const p = noted(), before = p.game, page = field(p);
  page.press('piece-1');
  page.press('go-move-1');
  assert.equal(p.game, before, 'касание жетона ничего не отдаёт');
  assert.match(page.text('asked'), /^Крот: на каких условиях\?Как обычно · \+1Под расписку · \+3Расписка: в следующий ход — ваша подпись на его деле/);
  page.press('mapNo');
  assert.ok(!page.has('asked') && p.game === before);
  page.press('go-move-1');
  page.press('noteGo');
  assert.deepEqual([p.game.districts[ME]!.points, p.game.districts[ME]!.owes], [3, { to: 1, quarter: 2 }]);
  assert.match(page.text('turnLine'), /^Договор № 1 заключён: \+3\. /);

  const sheet = noted(), shown = field(sheet);
  shown.press('piece-2');
  shown.press('move-2');
  assert.match(shown.text('offers'), /За печать · \+3Под расписку · \+5Расписка: в следующий ход.*За печать · \+3Под расписку · \+5зверь и там «лишний»$/s);
  assert.ok(!shown.can('note-3') && !shown.can('to-3'));
  shown.press('note-1');
  assert.deepEqual([sheet.game.districts[ME]!.points, sheet.game.districts[ME]!.seals], [5, 2]);

  const owing = noted((g) => { g.districts[ME]!.owes = { to: 2, quarter: 2 }; }), pale = field(owing);
  pale.press('piece-2');
  pale.press('go-move-1');
  assert.ok(pale.can('dealGo') && !pale.can('noteGo'));
  assert.match(pale.text('asked'), /Под расписку · \+5вы ещё должны: Сова/);
  assert.doesNotMatch(pale.text('asked'), /Расписка: в следующий/);
});

test('печати нет, а расписку возьмут: жетон не серый и говорит о ней, но спрашивает и он', () => {
  const p = noted((g) => { g.districts[ME]!.seals = 0; }), before = p.game, page = field(p);
  page.press('piece-2');
  assert.match(page.html(), /под расписку \+5/);
  assert.doesNotMatch(page.html(), /нет печати/);
  page.press('go-move-1');
  assert.equal(p.game, before);
  assert.ok(!page.can('dealGo') && page.can('noteGo'));
  assert.match(page.text('asked'), /За печать · \+3Под расписку · \+5нет печати/);
  page.press('noteGo');
  assert.equal(p.game.districts[ME]!.points, 5);
});

test('300 партий: сколько на кнопке, столько и прибавилось, — и на листе, и в окне', () => {
  const seen = { usual: 0, note: 0, planned: 0, sheet: 0, window: 0 }, whys = new Set<string>();
  const sumOn = (words: string): number => Number(/· ([+−]\d+)/.exec(words)![1]!.replace('−', '-'));
  for (let seed = 1; seed <= 300; seed++) {
    const { styles, game } = createParty((2 + seed % 5) as Players, seed);
    let g = playToTurn(game, styles), given = false;
    while (!g.result) {
      let next: Game | null = null;
      for (const c of [...g.districts[ME]!.open, ...g.zones.flat()]) {
        const now: Party = { game: g, styles, read: g.quarter };
        for (const one of moveOffers(now, c)) {
          for (const { way: by, gain, why } of conditions(one)) {
            const note = by === 'note';
            if (why !== null) { whys.add(why.replace(/:.*/, '')); continue; }
            const after = playOn(act(g, { kind: 'move', case: c.id, to: one.to, ...(note ? { note } : {}) }), styles);
            assert.equal(after.districts[ME]!.points - g.districts[ME]!.points, gain, `зерно ${seed}, квартал ${g.quarter}`);
            assert.deepEqual(after.districts[ME]!.owes, note ? { to: one.to, quarter: g.quarter + 1 } : g.districts[ME]!.owes);
            seen[note ? 'note' : 'usual']++;
            if (after.log.slice(g.log.length).some((e) => e.kind === 'planDone' && e.seat === ME)) seen.planned++;
            if (!note || given) continue;
            // Тот же ход кнопками: в чётных партиях — с карты, в нечётных — из окна «Кому».
            const p: Party = { ...now }, page = field(p), way = seed % 2 ? 'window' : 'sheet', id = way === 'window' ? `note-${one.to}` : 'noteGo';
            if (!page.has(`piece-${c.id}`)) continue; // тесная зона: зверя сперва открывают
            page.press(`piece-${c.id}`);
            page.press(way === 'window' ? `move-${c.id}` : `go-move-${one.to}`);
            assert.equal(sumOn(page.text(id)), gain);
            page.press(id);
            assert.deepEqual(p.game, after);
            assert.match(page.text('turnLine'), new RegExp(`заключён: \\+${gain}[ .]`));
            seen[way]++;
            [next, given] = [after, true];
          }
        }
      }
      // Расписку дают в каждой третьей партии и не платят: дальше — долг, иск и клеймо.
      if (next && seed % 3 === 0) g = next;
      g = playToTurn(act(g, legalMoves(g).find((m) => m.kind === 'sign') ?? END), styles);
    }
  }
  assert.ok(seen.usual > 1000 && seen.note > 1000 && seen.planned > 30 && seen.sheet > 50 && seen.window > 50, JSON.stringify(seen));
  for (const why of ['вам не верят', 'вы ещё должны', 'последний квартал', 'у соседа нет открытых дел']) assert.ok(whys.has(why), `ни разу: ${why}`);
});

// ── Под расписку: просят меня ──

function askedNoted(change: (g: Game) => void = () => {}): Party {
  const g = lay(3, (t) => {
    Object.assign(t.districts[ME]!, { bans: [...LOOSE], open: [paper(20, 2, 0, NOISY)] });
    t.districts[2]!.bans = [...STRICT];
  });
  const his = structuredClone(act(g, END));
  Object.assign(his.districts[1]!, { open: [paper(1, 3)], bans: [...STRICT] });
  his.zones = his.zones.map(() => []);
  his.words = ['honest', 'honest', 'never'];
  change(his);
  return { game: act(his, { kind: 'move', case: 1, to: ME, note: true }), styles: ['trade', 'paper'], read: 1 };
}

test('окно просьбы под расписку: три кнопки, баллы соседу — по его условию, что должен мне — сказано', () => {
  const p = askedNoted(), page = field(p);
  assert.deepEqual(myConsentAsk(p.game), { from: 1, case: 1, note: true });
  assert.deepEqual(['refuseIt', 'feeIt', 'acceptIt'].map((id) => page.text(id)), ['Отказать', 'За печать', 'Под расписку']);
  assert.match(page.text('window'), /в свой следующий ход Крот должен подпись на вашем деле; не поставит — вам \+1/);
  assert.match(page.text('window'), /Расписок не давал: слово не проверено/);
  assert.match(page.text('dealTerms'), /Вам\+1Крот, сразу\+5/);
  assert.match(page.text('window'), /За печать — она вместо подписи, а соседу сразу \+3/);

  // Обычная просьба в такой партии — «Принять»; без расписок окно прежнее, о слове — ни слова.
  const usual = askedNoted(), game = structuredClone(usual.game);
  delete (game.ask as { note?: true }).note;
  const plain = field({ ...usual, game });
  assert.deepEqual(['feeIt', 'acceptIt'].map((id) => plain.text(id)), ['За печать', 'Принять']);
  assert.match(plain.text('dealTerms'), /Крот, сразу\+3/);
  assert.doesNotMatch(plain.text('window'), /[Рр]асписка:/);
  const before = field({ ...asked(), read: 1 });
  assert.equal(before.text('feeIt'), 'Принять за печать');
  assert.doesNotMatch(before.text('window'), /[Рр]асписк/);
});

test('ответы на просьбу под расписку: принять, за печать, отказать — и печати не дали; после записи вопрос тот же', () => {
  const press = (p: Party, id: string) => {
    const page = field(p);
    page.press(id);
    return { page, me: p.game.districts[ME]!, his: p.game.districts[1]! };
  };
  const taken = press(askedNoted(), 'acceptIt');
  assert.deepEqual([taken.me.points, taken.me.seals, taken.his.points, taken.his.owes], [1, 2, 5, { to: ME, quarter: 2 }]);
  assert.match(taken.page.text('turnLine'), /Зверь поселился у вас/);
  const paid = press(askedNoted(), 'feeIt');
  assert.deepEqual([paid.me.points, paid.me.seals, paid.his.points, paid.his.seals, paid.his.owes], [1, 3, 3, 1, null]);
  for (const [id, change, words] of [['refuseIt', () => {}, /Вы отказали/], ['feeIt', (g: Game) => { g.districts[1]!.seals = 0; }, /печати не будет, сделки нет/]] as const) {
    const p = askedNoted(change), was = p.game, { page } = press(p, id);
    assert.deepEqual(p.game.districts, was.districts);
    assert.equal(p.game.turn!.refused, true);
    assert.match(page.text('turnLine'), words);
    assert.ok(p.game.log.some((e) => e.kind === 'consent' && e.answer === (id === 'refuseIt' ? 'refuse' : 'noDeal')));
  }
  const p = askedNoted(), again = restoreParty(JSON.parse(JSON.stringify(p)))!;
  assert.deepEqual(again, p);
  assert.equal(field(again).text('window'), field(p).text('window'));
});

test('слово соседа — четыре вида; погасшая сама расписка в счёт не идёт', () => {
  const g = noted().game, log = (...more: LogEntry[]): Game => ({ ...g, log: [...g.log, ...more] });
  const kept = (seat: number): LogEntry => ({ kind: 'repaid', seat, to: ME, case: 10, signs: 1 });
  const with1 = (game: Game, change: object): Game => ({ ...game, districts: game.districts.map((d, seat) => (seat === 1 ? { ...d, ...change } : d)) });
  assert.equal(neighbourWord(g, 1), 'Расписок не давал: слово не проверено');
  assert.equal(neighbourWord(log({ kind: 'noteVoid', seat: 1, to: ME }, kept(2)), 1), 'Расписок не давал: слово не проверено');
  assert.equal(neighbourWord(log(kept(1), kept(1), { kind: 'noteVoid', seat: 1, to: ME }), 1), 'Держал слово: 2 из 2');
  assert.equal(neighbourWord(with1(g, { owes: { to: 3, quarter: 2 } }), 1), 'Ещё должен: Выдра');
  assert.equal(neighbourWord(with1(g, { owes: { to: ME, quarter: 2 } }), 1), 'Должен вам подпись');
  assert.equal(neighbourWord(with1(log(kept(1)), { owes: { to: 3, quarter: 2 } }), 1), 'Держал слово: 1 из 1. Ещё должен: Выдра');
  assert.equal(neighbourWord(with1(log(kept(1)), { branded: true }), 1), 'Клеймо: не держит');
  // На листе участка — то же, а клеймо — с тем, чем оно грозит; без расписок о слове не говорят.
  for (const [change, words] of [[{ branded: true }, /Клеймо: расписок не берут, за переселение просят печать/], [{ owes: { to: ME, quarter: 2 } }, /Должен вам подпись/]] as const) {
    const page = field({ ...noted(), game: with1(g, change) });
    page.press('place-d1');
    assert.match(page.text('panel'), words);
  }
  const plain = field({ ...party(4), read: 1 });
  plain.press('place-d1');
  assert.doesNotMatch(plain.text('panel'), /слово|[Рр]асписк/);
});

// Род — по начальнику участка, а не по месту за столом: участки раздаёт жребий.
test('о каждом из шести начальников — в его роде: просьба, слово, лист, листок, подпись участка', () => {
  const SHE: readonly string[] = ['Лиса', 'Сова', 'Выдра', 'Цапля'];
  for (const [face, name] of CHIEFS.entries()) {
    const said = (he: string, she: string): string => (SHE.includes(name) ? she : he);
    const faces = [(face + 5) % 6, face, (face + 1) % 6], other = CHIEFS[(face + 1) % 6]!;
    const must = said('должен', 'должна'), Must = said('Должен', 'Должна'), held = said('Держал', 'Держала'), gave = said('давал', 'давала');

    // Окно просьбы: обещание и слово соседа.
    const asking = askedNoted(), window = field({ ...asking, game: { ...asking.game, faces } }).text('window');
    assert.ok(window.includes(`в свой следующий ход ${name} ${must} подпись на вашем деле`), window);
    assert.ok(window.includes(`Расписок не ${gave}: слово не проверено`), window);

    // Что значит расписка — и в вопросе с карты, и в окне «Кому»: дело его или её.
    const means = `ваша подпись на ${said('его', 'её')} деле`, mine = field({ ...noted(), game: { ...noted().game, faces } });
    mine.press('piece-1');
    mine.press('go-move-1');
    assert.ok(mine.text('asked').includes(means), mine.text('asked'));
    mine.press('mapNo');
    mine.press('piece-2');
    mine.press('move-2');
    assert.ok(mine.text('offers').includes(means), mine.text('offers'));

    // Слово соседа — все виды, и на листе участка то же.
    const g: Game = { ...noted().game, faces };
    const with1 = (change: object, log: LogEntry[] = []): Game =>
      ({ ...g, log: [...g.log, ...log], districts: g.districts.map((d, seat) => (seat === 1 ? { ...d, ...change } : d)) });
    const kept: LogEntry = { kind: 'repaid', seat: 1, to: ME, case: 10, signs: 1 };
    for (const [game, words] of [
      [g, `Расписок не ${gave}: слово не проверено`],
      [with1({}, [kept]), `${held} слово: 1 из 1`],
      [with1({ owes: { to: ME, quarter: 2 } }), `${Must} вам подпись`],
      [with1({ owes: { to: 2, quarter: 2 } }, [kept]), `${held} слово: 1 из 1. Ещё ${must}: ${other}`],
    ] as const) {
      assert.equal(neighbourWord(game, 1), words, name);
      const page = field({ ...noted(), game });
      page.press('place-d1');
      assert.ok(page.text('panel').includes(words), `${name}: ${page.text('panel')}`);
    }

    // Листок расписки на карте — подсказка под мышью — и подпись участка для чтения вслух.
    const owing = with1({ owes: { to: ME, quarter: 2 } }), map = field({ ...noted(), game: owing }).html();
    const slip = map.match(/"tip":"(slip-[^"]+)"/)?.[1];
    assert.equal(tipWords(owing, slip!)!.now, `${name}: ${must} вам подпись.`);
    assert.ok(map.includes(`. ${name}: ${must} вам подпись"`), name);

    // Сосед уже принял зверя: причина в окне и жетон на карте.
    const full: Party = { ...party(4), read: 1 };
    full.game = { ...full.game, faces: [...faces, (face + 2) % 6] };
    full.game.districts[1]!.hosted = 1;
    const why = `в этом квартале уже ${said('принял', 'приняла')}`;
    assert.equal(offer(full, 1, 1).why, why, name);
    const page = field(full);
    page.press('piece-1');
    assert.ok(page.html().includes(`>уже ${said('принял', 'приняла')}<`), name);
    assert.ok(page.html().includes(`Для выбранного зверя — ${why}"`), name);
  }
});

test('нрав соседей подменили — окно просьбы и лист участка те же до буквы', () => {
  let windows = 0, sheets = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const { styles, game } = createParty((3 + seed % 4) as Players, seed);
    let g = game;
    while (!g.result) {
      if (isMyTurn(g) && !g.turn!.signed || myConsentAsk(g)) { // листы — раз за ход
        const looks = [g, { ...g, words: g.words!.map((word, seat): Word => (seat === ME || word === 'never' ? 'honest' : 'never')) }].map((one) => {
          const page = field({ game: one, styles, read: one.quarter });
          if (myConsentAsk(one)) return page.text('window');
          return one.districts.map((_, seat) => { page.press(`place-d${seat}`); return page.text('panel'); }).join('\n') + page.html();
        });
        assert.equal(looks[1], looks[0], `зерно ${seed}, квартал ${g.quarter}`);
        if (myConsentAsk(g)) windows++;
        else sheets++;
      }
      g = isMyTurn(g) ? act(g, legalMoves(g).find((m) => m.kind === 'sign') ?? END) : waitsForMe(g) ? act(g, reply(g) ?? { kind: 'seal', use: true }) : playToMe(g, styles);
    }
  }
  assert.ok(windows > 10 && sheets > 100, `${windows}, ${sheets}`);
});

test('начатая партия доигрывается по своим правилам: запись помнит, были ли в ней расписки', () => {
  for (const notes of [true, false]) {
    const p = createParty(4, 5, null, { notes });
    assert.equal(p.game.rules.options.notes, notes);
    assert.deepEqual(restoreParty(JSON.parse(JSON.stringify(p))), p);
  }
  assert.equal(createParty(4, 5).game.rules.options.notes, true, 'новая партия — с расписками');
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
