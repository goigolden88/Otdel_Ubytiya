// Партия на одном устройстве и её протокол: ходы ботов, ответы за человека и тайна сейфа.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Players } from '../src/data/tables.ts';
import { createParty, isMyTurn, ME, playOn, playToMe, type Party } from '../src/party.ts';
import { act } from '../src/rules/game.ts';
import { legalMoves } from '../src/rules/moves.ts';
import type { Game } from '../src/rules/types.ts';
import { arrivals, protocol, recent } from '../src/ui/protocol.ts';
import { END, lay, play, playToTurn, reply, withDie } from './table.ts';

const TABLES: Players[] = [2, 3, 4, 5, 6];

// Человек подписывает, что лежит первым; каждый свой ход — на проверку.
function toReport(party: Party, look: (g: Game) => void = () => {}): Game {
  let g = playToTurn(party.game, party.styles);
  while (!g.result) {
    assert.ok(isMyTurn(g));
    look(g);
    for (let sign; (sign = legalMoves(g).find((m) => m.kind === 'sign')); ) g = act(g, sign);
    g = playToTurn(act(g, END), party.styles);
  }
  return g;
}

const text = (g: Game): string => protocol(g).map((b) => [b.title, ...b.lines, b.total].join('\n')).join('\n');

test('партия с ботами доходит до отчёта; зерно то же — партия та же, другое — другая', () => {
  for (const players of TABLES) {
    const party = createParty(players, 5);
    assert.equal(party.styles.length, players - 1);
    assert.equal(new Set(party.styles).size, players - 1);
    assert.deepEqual(createParty(players, 5), party);
    assert.notDeepEqual(createParty(players, 6).game.districts, party.game.districts);
    assert.ok(toReport(party).result);
  }
});

test('один шаг — один ход бота', () => {
  const party = createParty(6, 3);
  let g = act(playToTurn(party.game, party.styles), END), steps = 0;
  while (!isMyTurn(g)) {
    const before = protocol(g).filter((b) => b.kind === 'turn').length;
    const answer = reply(g);
    g = answer ? act(g, answer) : playOn(g, party.styles);
    const after = protocol(g).filter((b) => b.kind === 'turn').length;
    assert.ok(after - before <= 1);
    steps++;
  }
  assert.ok(steps >= 5);
});

test('протокол: ход — одна-две строки, дела названы, новости — с прошлого хода', () => {
  for (const players of TABLES) {
    for (let seed = 1; seed <= 30; seed++) {
      const end = toReport(createParty(players, seed), (g) => {
        assert.equal(arrivals(g).length, g.rules.numbers.casesPerTurn);
        const news = recent(protocol(g));
        // Первый ходит каждый раз другой: между ходами человека — до двух ходов каждого бота.
        assert.ok(news.length <= 2 * players, 'в новостях — только то, что после прошлого хода');
        assert.ok(g.quarter === 1 || news[0]!.seat === ME);
      });
      const blocks = protocol(end);
      const turns = blocks.filter((b) => b.kind === 'turn');
      assert.equal(turns.length, players * end.rules.quarters);
      for (const b of turns) assert.ok(b.lines.length >= 1 && b.lines.length <= 2);
      assert.equal(blocks[blocks.length - 1]!.kind, 'final');
      assert.doesNotMatch(text(end), /undefined|NaN|дело № \d/);
    }
  }
});

test('за человека не отвечает никто: печать против проверки — его вопрос', () => {
  let all = '';
  for (let seed = 1; seed <= 40; seed++) all += text(toReport(createParty(4, seed)));
  assert.match(all, /Отказ: Вы/);
  assert.match(all, /Рискуют: \S+ [+−]\d/);
  const styles = ['paper', 'paper', 'paper'] as const;
  const g = lay(4, (t) => { t.districts[ME]!.folders = 4; });
  const asked = withDie(play(g, END), { kind: 'complaint', target: ME, safe: false }, 3, (after) => after.ask?.kind === 'auditSeal');
  assert.equal(playOn(asked, styles), asked);
  assert.equal(playToMe(asked, styles), asked);
  const answer = (use: boolean) => text(playToMe(act(asked, { kind: 'seal', use }), styles));
  assert.match(answer(true), /кляуза на отчёт \(выпало 3\): Вы — мимо/i);
  assert.match(answer(true), /Вы отбились печатью/);
  assert.match(answer(false), /кляуза на отчёт \(выпало 3\): Вы — поймали, папок −2/i);
});

test('кляуза на сейф с доплатой печатью: в протоколе это сказано, как у других бросков', () => {
  const g = lay(3, (t) => { Object.assign(t.districts[1]!, { safe: 1, doors: 1 }); });
  const asked = withDie(g, { kind: 'complaint', target: 1, safe: true }, 4);
  const answer = (use: boolean) => text(play(act(asked, { kind: 'seal', use }), END));
  assert.match(answer(true), /кляуза на сейф \(выпало 4, доплата печатью\): Крот — сейф вскрыт, папок — 1/);
  assert.match(answer(false), /кляуза на сейф \(выпало 4\): Крот — мимо/);
});

test('за чужой дверью: папка или пусто — протокол один и тот же до конца партии', () => {
  const door = (folder: boolean) => play(lay(3), END, { kind: 'door', folder }, END);
  assert.equal(text(door(true)), text(door(false)));
  assert.match(text(door(true)), /закрытая дверь/i);
  const finished = (folder: boolean) => ({ ...door(folder), turn: null, ask: null, result: { winner: 0, order: [0, 1, 2], by: 'points' as const } });
  assert.match(text(finished(true)), /в сейф легла папка/);
  assert.match(text(finished(false)), /за ней пусто/);
});
